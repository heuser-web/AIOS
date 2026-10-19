import type { SemanticEmbedder } from '@aios/memory';
import { LlmError, type ChatRequest, type ChatResult, type LlmProvider } from './types';

interface OllamaChunk {
  message?: { content?: string };
  done?: boolean;
  error?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  model?: string;
}

/** Local inference through Ollama's streaming /api/chat. Zero API spend. */
export class OllamaProvider implements LlmProvider {
  readonly id = 'ollama' as const;
  readonly kind = 'local' as const;

  /**
   * @param thinkFor the `think` value for a model: `false` for thinking-capable models
   *   (a voice reply needs no visible reasoning — LifeSwitch's CRM runs gemma4 the same way),
   *   `'low'` for gpt-oss (which takes levels, not booleans), undefined otherwise.
   */
  constructor(private readonly host: string, private readonly thinkFor: (model: string) => boolean | 'low' | undefined = () => undefined) {}

  async chat(request: ChatRequest): Promise<ChatResult> {
    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages,
      stream: true,
      keep_alive: '20m',
      options: { temperature: request.temperature ?? 0.4, num_predict: request.maxTokens },
    };
    const think = this.thinkFor(request.model);
    if (think !== undefined) body.think = think;
    let response: Response;
    try {
      response = await fetch(`${this.host}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        ...(request.signal ? { signal: request.signal } : {}),
      });
    } catch (error) {
      if (request.signal?.aborted) throw new LlmError('Cancelled', 'cancelled');
      throw new LlmError(`Ollama is not reachable at ${this.host}`, 'unavailable');
    }
    if (!response.ok || !response.body) {
      const detail = await response.text().catch(() => '');
      throw new LlmError(`Ollama returned ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`, 'bad_response');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    let inputTokens = 0;
    let outputTokens = 0;
    let model = request.model;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let chunk: OllamaChunk;
        try {
          chunk = JSON.parse(line) as OllamaChunk;
        } catch {
          continue;
        }
        if (chunk.error) throw new LlmError(`Ollama: ${chunk.error}`, 'bad_response');
        const delta = chunk.message?.content ?? '';
        if (delta) {
          text += delta;
          request.onToken?.(delta);
        }
        if (chunk.done) {
          inputTokens = chunk.prompt_eval_count ?? inputTokens;
          outputTokens = chunk.eval_count ?? outputTokens;
          model = chunk.model ?? model;
        }
      }
    }
    return { text, model, inputTokens, outputTokens };
  }

  /** Loads a model into memory ahead of the first question (no prompt, no output). */
  async warm(model: string): Promise<boolean> {
    try {
      const response = await fetch(`${this.host}/api/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, keep_alive: '20m' }),
        signal: AbortSignal.timeout(60_000),
      });
      await response.arrayBuffer();
      return response.ok;
    } catch {
      return false;
    }
  }
}

/**
 * Task prompts and the cosine floor below which a hit is unrelated, per embedding
 * family. Floors sit between the weakest true match and the strongest off-topic
 * match measured on AIOS's curated memories (embeddinggemma 0.27 vs 0.13).
 */
const EMBED_FAMILIES: Array<{ match: RegExp; query: (q: string) => string; document: (d: string) => string; floor: number }> = [
  { match: /^embeddinggemma/, query: (q) => `task: search result | query: ${q}`, document: (d) => `title: none | text: ${d}`, floor: 0.2 },
  { match: /^qwen3-embedding/, query: (q) => `Instruct: Given a question, retrieve the stored note that answers it\nQuery: ${q}`, document: (d) => d, floor: 0.4 },
];

/** Local neural embeddings through Ollama's /api/embed, for memory retrieval by meaning. */
export class OllamaEmbedder implements SemanticEmbedder {
  readonly floor: number;
  private readonly family: { query: (q: string) => string; document: (d: string) => string };

  constructor(private readonly host: string, readonly id: string) {
    const family = EMBED_FAMILIES.find((f) => f.match.test(id));
    this.family = family ?? { query: (q) => q, document: (d) => d };
    this.floor = family?.floor ?? 0;
  }

  embedDocuments(texts: string[]): Promise<Float32Array[]> {
    return this.embed(texts.map(this.family.document), 120_000);
  }

  async embedQuery(text: string): Promise<Float32Array> {
    const [vector] = await this.embed([this.family.query(text)], 10_000);
    if (!vector) throw new LlmError('Ollama returned no embedding', 'bad_response');
    return vector;
  }

  private async embed(input: string[], timeoutMs: number): Promise<Float32Array[]> {
    let response: Response;
    try {
      response = await fetch(`${this.host}/api/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: this.id, input, keep_alive: '30m', truncate: true }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new LlmError(`Ollama is not reachable at ${this.host}`, 'unavailable');
    }
    if (!response.ok) throw new LlmError(`Ollama embed returned ${response.status}`, 'bad_response');
    const body = (await response.json()) as { embeddings?: number[][] };
    return (body.embeddings ?? []).map((values) => {
      const vector = Float32Array.from(values);
      const norm = Math.hypot(...vector) || 1;
      return vector.map((v) => v / norm);
    });
  }
}
