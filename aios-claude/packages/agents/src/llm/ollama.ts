import type { SemanticEmbedder } from '@aios/memory';
import { LlmError, type ChatRequest, type ChatResult, type LlmProvider, type ToolCallRecord, type ToolLoopRequest, type ToolLoopResult } from './types';

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

interface OllamaToolCall {
  function?: { name?: string; arguments?: unknown };
}

interface OllamaChunk {
  message?: { content?: string; tool_calls?: OllamaToolCall[] };
  done?: boolean;
  error?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  model?: string;
}

type OllamaMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: OllamaToolCall[] }
  | { role: 'tool'; content: string; tool_name: string };

/** Local inference through Ollama's streaming /api/chat. Zero API spend. */
export class OllamaProvider implements LlmProvider {
  readonly id = 'ollama' as const;
  readonly kind = 'local' as const;

  /**
   * @param thinkFor the `think` value for a model: `false` for thinking-capable models
   *   (a voice reply needs no visible reasoning — AutoInherit's CRM runs gemma4 the same way),
   *   `'low'` for gpt-oss (which takes levels, not booleans), undefined otherwise.
   */
  constructor(private readonly host: string, private readonly thinkFor: (model: string) => boolean | 'low' | undefined = () => undefined) {}

  async chat(request: ChatRequest): Promise<ChatResult> {
    const result = await this.round(request, request.messages, null);
    return { text: result.text, model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens };
  }

  /**
   * Ollama's native tool calling (models whose capabilities include "tools", e.g. Gemma 4).
   * The last round is sent without tools, so the loop always ends in words.
   */
  async chatWithTools(request: ToolLoopRequest): Promise<ToolLoopResult> {
    const messages: OllamaMessage[] = request.messages.map((m) => ({ role: m.role, content: m.content }));
    const tools = request.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    const toolCalls: ToolCallRecord[] = [];
    let inputTokens = 0;
    let outputTokens = 0;
    let model = request.model;
    let text = '';
    let rounds = 0;
    for (let round = 0; round < request.maxRounds; round += 1) {
      const gate = request.beforeRound?.(round, 0) ?? 'ok';
      if (gate === 'stop') break;
      const last = gate === 'final' || round === request.maxRounds - 1;
      const result = await this.round(request, messages, last ? null : tools);
      rounds += 1;
      inputTokens += result.inputTokens;
      outputTokens += result.outputTokens;
      model = result.model;
      request.afterRound?.({ inputTokens: result.inputTokens, outputTokens: result.outputTokens });
      text = result.text;
      const calls = result.toolCalls.filter((c) => typeof c.function?.name === 'string');
      if (!calls.length || last) break;
      messages.push({ role: 'assistant', content: result.text, tool_calls: calls });
      for (const call of calls) {
        const name = call.function?.name as string;
        const input = typeof call.function?.arguments === 'string' ? safeJson(call.function.arguments) : call.function?.arguments ?? {};
        const started = Date.now();
        const outcome = await request.runTool(name, input).catch((error: unknown) => ({ content: error instanceof Error ? error.message : 'tool failed', isError: true }));
        toolCalls.push({ name, input, ok: !outcome.isError, ms: Date.now() - started });
        messages.push({ role: 'tool', content: outcome.isError ? `ERROR: ${outcome.content}` : outcome.content, tool_name: name });
      }
      text = '';
    }
    return { text, model, inputTokens, outputTokens, rounds, toolCalls };
  }

  /** One streamed /api/chat call; tool calls (if the model makes any) are collected from the chunks. */
  private async round(
    request: ChatRequest,
    messages: readonly OllamaMessage[],
    tools: ReadonlyArray<Record<string, unknown>> | null,
  ): Promise<ChatResult & { toolCalls: OllamaToolCall[] }> {
    const body: Record<string, unknown> = {
      model: request.model,
      messages,
      stream: true,
      keep_alive: '20m',
      options: { temperature: request.temperature ?? 0.4, num_predict: request.maxTokens },
    };
    if (tools?.length) body.tools = tools;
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
    const toolCalls: OllamaToolCall[] = [];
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
        if (chunk.message?.tool_calls?.length) toolCalls.push(...chunk.message.tool_calls);
        if (chunk.done) {
          inputTokens = chunk.prompt_eval_count ?? inputTokens;
          outputTokens = chunk.eval_count ?? outputTokens;
          model = chunk.model ?? model;
        }
      }
    }
    return { text, model, inputTokens, outputTokens, toolCalls };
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
