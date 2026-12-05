import Anthropic from '@anthropic-ai/sdk';
import { LlmError, type ChatRequest, type ChatResult, type LlmProvider, type ToolCallRecord, type ToolLoopRequest, type ToolLoopResult } from './types';

/**
 * Claude through the official SDK. Opus 5.5 cannot disable thinking, so voice
 * replies run at low effort; refusals fall back server-side (`fallbacks: "default"`).
 */
export class AnthropicProvider implements LlmProvider {
  readonly id = 'anthropic' as const;
  readonly kind = 'cloud' as const;
  private readonly client: Anthropic;

  /** `client` is injectable so the tool loop can be tested without a key or network. */
  constructor(apiKey: string, client?: Anthropic) {
    this.client = client ?? new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 });
  }

  private split(request: ChatRequest): { system: string; messages: Anthropic.Beta.BetaMessageParam[] } {
    const system = request.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const messages: Anthropic.Beta.BetaMessageParam[] = request.messages
      .filter((m): m is { role: 'user' | 'assistant'; content: string } => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.content }));
    return { system, messages };
  }

  private fallback(model: string) {
    // Haiku has no server-side fallback; sending the parameter there is pointless.
    return /haiku/.test(model) ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const };
  }

  async chat(request: ChatRequest): Promise<ChatResult> {
    const { system, messages } = this.split(request);
    try {
      const stream = this.client.beta.messages.stream(
        {
          model: request.model,
          max_tokens: request.maxTokens,
          ...(system ? { system } : {}),
          messages,
          output_config: { effort: 'low' },
          ...this.fallback(request.model),
        },
        request.signal ? { signal: request.signal } : undefined,
      );
      stream.on('text', (delta) => request.onToken?.(delta));
      const message = await stream.finalMessage();
      if (message.stop_reason === 'refusal') {
        throw new LlmError('The model declined this request.', 'refusal');
      }
      const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
      return { text, model: message.model, inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens };
    } catch (error) {
      throw toLlmError(error);
    }
  }

  /**
   * A manual tool loop (every call goes through AIOS's policy gateway and audit log, which the
   * SDK's tool runner would bypass). Each round streams, appends the assistant turn unchanged
   * (thinking blocks included) and answers every tool_use in one user message; the last round
   * runs with tool_choice "none" so the loop always ends in words.
   */
  async chatWithTools(request: ToolLoopRequest): Promise<ToolLoopResult> {
    const { system, messages } = this.split(request);
    const tools: Anthropic.Beta.BetaToolUnion[] = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters as Anthropic.Beta.BetaTool.InputSchema,
      // Inputs stream as generated; AIOS validates every input against its schema before running it.
      eager_input_streaming: true,
    }));
    const toolCalls: ToolCallRecord[] = [];
    let inputTokens = 0;
    let outputTokens = 0;
    let model = request.model;
    let text = '';
    let rounds = 0;
    let maxTokens = request.maxTokens;
    let parseRetries = 0;
    for (let round = 0; round < request.maxRounds; round += 1) {
      const estimate = Math.ceil((system.length + JSON.stringify(messages).length + JSON.stringify(tools).length) / 3.5);
      const gate = request.beforeRound?.(round, estimate) ?? 'ok';
      if (gate === 'stop') break;
      const last = gate === 'final' || round === request.maxRounds - 1;
      let message: Anthropic.Beta.BetaMessage;
      try {
        const stream = this.client.beta.messages.stream(
          {
            model: request.model,
            max_tokens: maxTokens,
            ...(system ? { system } : {}),
            messages,
            tools,
            tool_choice: last ? { type: 'none' } : { type: 'auto' },
            output_config: { effort: request.effort ?? 'low' },
            // The system prompt and tools are the same every round: cache the growing prefix.
            cache_control: { type: 'ephemeral' },
            ...this.fallback(request.model),
          },
          request.signal ? { signal: request.signal } : undefined,
        );
        stream.on('text', (delta) => request.onToken?.(delta));
        message = await stream.finalMessage();
        parseRetries = 0;
      } catch (error) {
        // A tool input that could not be parsed at all (or a dropped stream) is retried; API errors are not.
        if (!(error instanceof Anthropic.APIError) && !(error instanceof LlmError) && !request.signal?.aborted && parseRetries < 2) {
          parseRetries += 1;
          round -= 1;
          continue;
        }
        throw toLlmError(error);
      }
      rounds += 1;
      inputTokens += message.usage.input_tokens;
      outputTokens += message.usage.output_tokens;
      model = message.model;
      request.afterRound?.({ inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens });
      // A refusal can cut a tool_use off mid-input: never run that turn's tools.
      if (message.stop_reason === 'refusal') throw new LlmError('The model declined this request.', 'refusal');
      text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
      const uses = message.content.filter((block): block is Anthropic.Beta.BetaToolUseBlock => block.type === 'tool_use');
      if (message.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: message.content });
        continue;
      }
      if (!uses.length || last) break;
      if (message.stop_reason === 'max_tokens') {
        // A tool input cut off at max_tokens can parse as a valid partial object: re-run the round with room.
        if (maxTokens >= 16_000) break;
        maxTokens = Math.min(16_000, maxTokens * 2);
        round -= 1;
        continue;
      }
      messages.push({ role: 'assistant', content: message.content });
      const results = await Promise.all(
        uses.map(async (use): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          const started = Date.now();
          const result = await request.runTool(use.name, use.input).catch((error: unknown) => ({ content: error instanceof Error ? error.message : 'tool failed', isError: true }));
          toolCalls.push({ name: use.name, input: use.input, ok: !result.isError, ms: Date.now() - started });
          return { type: 'tool_result', tool_use_id: use.id, content: result.content, ...(result.isError ? { is_error: true } : {}) };
        }),
      );
      // Every result in one user message, so parallel calls stay parallel.
      messages.push({ role: 'user', content: results });
      text = '';
    }
    return { text, model, inputTokens, outputTokens, rounds, toolCalls };
  }
}

function toLlmError(error: unknown): LlmError {
  if (error instanceof LlmError) return error;
  if (error instanceof Anthropic.APIUserAbortError) return new LlmError('Cancelled', 'cancelled');
  if (error instanceof Anthropic.AuthenticationError) return new LlmError('Anthropic rejected the API key.', 'unavailable');
  if (error instanceof Anthropic.RateLimitError) return new LlmError('Anthropic rate limit reached.', 'unavailable');
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new LlmError('Anthropic timed out.', 'timeout');
  if (error instanceof Anthropic.APIError) return new LlmError(`Anthropic error ${error.status ?? ''}`.trim(), 'bad_response');
  return new LlmError('Anthropic is not reachable.', 'unavailable');
}
