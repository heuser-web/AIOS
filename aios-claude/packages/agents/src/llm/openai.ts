import { LlmError, type ChatRequest, type ChatResult, type LlmProvider } from './types';

interface OpenAiChunk {
  choices?: Array<{ delta?: { content?: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
  model?: string;
}

/** OpenAI Chat Completions over streaming HTTP (opt-in cloud route). */
export class OpenAiProvider implements LlmProvider {
  readonly id = 'openai' as const;
  readonly kind = 'cloud' as const;

  constructor(private readonly apiKey: string, private readonly baseUrl = 'https://api.openai.com/v1') {}

  async chat(request: ChatRequest): Promise<ChatResult> {
    const reasoning = /^o\d|^gpt-5/.test(request.model);
    const body = {
      model: request.model,
      messages: request.messages.map((m) => ({ role: reasoning && m.role === 'system' ? 'developer' : m.role, content: m.content })),
      stream: true,
      stream_options: { include_usage: true },
      // Reasoning models spend hidden reasoning from the same allowance: a 300-token cap can return
      // an empty answer, so give them room (billing is for tokens used, not the cap).
      max_completion_tokens: reasoning ? Math.max(request.maxTokens, 4_000) : request.maxTokens,
      ...(reasoning ? { reasoning_effort: 'low' } : { temperature: request.temperature ?? 0.4 }),
    };
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify(body),
        ...(request.signal ? { signal: request.signal } : {}),
      });
    } catch {
      if (request.signal?.aborted) throw new LlmError('Cancelled', 'cancelled');
      throw new LlmError('OpenAI is not reachable.', 'unavailable');
    }
    if (!response.ok || !response.body) {
      throw new LlmError(`OpenAI returned ${response.status}`, response.status === 401 ? 'unavailable' : 'bad_response');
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
        const data = line.startsWith('data:') ? line.slice(5).trim() : '';
        if (!data || data === '[DONE]') continue;
        let chunk: OpenAiChunk;
        try {
          chunk = JSON.parse(data) as OpenAiChunk;
        } catch {
          continue;
        }
        const delta = chunk.choices?.[0]?.delta?.content ?? '';
        if (delta) {
          text += delta;
          request.onToken?.(delta);
        }
        if (chunk.usage) {
          inputTokens = chunk.usage.prompt_tokens ?? inputTokens;
          outputTokens = chunk.usage.completion_tokens ?? outputTokens;
        }
        model = chunk.model ?? model;
      }
    }
    return { text, model, inputTokens, outputTokens };
  }
}
