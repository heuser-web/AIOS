import Anthropic from '@anthropic-ai/sdk';
import { LlmError, type ChatRequest, type ChatResult, type LlmProvider } from './types';

/**
 * Claude through the official SDK. Opus 5.5 cannot disable thinking, so voice
 * replies run at low effort; refusals fall back server-side (`fallbacks: "default"`).
 */
export class AnthropicProvider implements LlmProvider {
  readonly id = 'anthropic' as const;
  readonly kind = 'cloud' as const;
  private readonly client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 });
  }

  async chat(request: ChatRequest): Promise<ChatResult> {
    const system = request.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const messages: Anthropic.Beta.BetaMessageParam[] = request.messages
      .filter((m): m is { role: 'user' | 'assistant'; content: string } => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.content }));
    // Haiku has no server-side fallback; sending the parameter there is pointless.
    const fallback = /haiku/.test(request.model) ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const };
    try {
      const stream = this.client.beta.messages.stream(
        {
          model: request.model,
          max_tokens: request.maxTokens,
          ...(system ? { system } : {}),
          messages,
          output_config: { effort: 'low' },
          ...fallback,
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
      if (error instanceof LlmError) throw error;
      if (error instanceof Anthropic.APIUserAbortError) throw new LlmError('Cancelled', 'cancelled');
      if (error instanceof Anthropic.AuthenticationError) throw new LlmError('Anthropic rejected the API key.', 'unavailable');
      if (error instanceof Anthropic.RateLimitError) throw new LlmError('Anthropic rate limit reached.', 'unavailable');
      if (error instanceof Anthropic.APIConnectionTimeoutError) throw new LlmError('Anthropic timed out.', 'timeout');
      if (error instanceof Anthropic.APIError) throw new LlmError(`Anthropic error ${error.status ?? ''}`.trim(), 'bad_response');
      throw new LlmError('Anthropic is not reachable.', 'unavailable');
    }
  }
}
