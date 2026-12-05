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

/** A read-only tool the model may call: JSON Schema parameters, run by AIOS through the policy gateway. */
export interface ToolSpec {
  name: string;
  /** Says when to call it, not only what it does. */
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCallRecord {
  name: string;
  input: unknown;
  ok: boolean;
  ms: number;
}

/** What the router decides before each model round: go on, make this the last round (no tools), or stop. */
export type RoundGate = 'ok' | 'final' | 'stop';

export interface ToolLoopRequest extends ChatRequest {
  tools: ToolSpec[];
  /** Runs one tool call; errors come back as { isError: true } so the model can recover. */
  runTool: (name: string, input: unknown) => Promise<{ content: string; isError?: boolean }>;
  /** Model rounds at most, the final one without tools. */
  maxRounds: number;
  /** Called before each round with the estimated input tokens (budget reservations live here). */
  beforeRound?: (round: number, estimatedInputTokens: number) => RoundGate;
  /** Called after each round with what it really used (settles the reservation). */
  afterRound?: (usage: { inputTokens: number; outputTokens: number }) => void;
  /** Cloud reasoning depth (Claude effort). */
  effort?: 'low' | 'medium' | 'high';
}

export interface ToolLoopResult extends ChatResult {
  rounds: number;
  toolCalls: ToolCallRecord[];
}

export interface LlmProvider {
  readonly id: 'ollama' | 'anthropic' | 'openai';
  readonly kind: 'local' | 'cloud';
  chat(request: ChatRequest): Promise<ChatResult>;
  /** A model-driven tool loop; providers without tool calling leave this out and answer from context alone. */
  chatWithTools?(request: ToolLoopRequest): Promise<ToolLoopResult>;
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
