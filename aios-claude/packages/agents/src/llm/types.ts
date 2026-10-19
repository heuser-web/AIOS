export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  maxTokens: number;
  temperature?: number;
  signal?: AbortSignal;
  onToken?: (delta: string) => void;
}

export interface ChatResult {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface LlmProvider {
  readonly id: 'ollama' | 'anthropic' | 'openai';
  readonly kind: 'local' | 'cloud';
  chat(request: ChatRequest): Promise<ChatResult>;
}

export class LlmError extends Error {
  constructor(message: string, readonly reason: 'unavailable' | 'refusal' | 'budget' | 'timeout' | 'bad_response' | 'cancelled') {
    super(message);
    this.name = 'LlmError';
  }
}

/** US$ per million tokens. Claude list prices from the Claude API reference (cached 2026-10-06). */
export const CLAUDE_PRICING: Record<string, { input: number; output: number }> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-fable-5-1': { input: 10, output: 50 },
};

export function priceUsd(pricing: { input: number; output: number }, inputTokens: number, outputTokens: number): number {
  return (inputTokens * pricing.input + outputTokens * pricing.output) / 1_000_000;
}

/** Rough token estimate (≈4 chars/token) used only to size budget reservations. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}
