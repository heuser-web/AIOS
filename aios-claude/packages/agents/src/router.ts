import { listOllamaModels, type OllamaModel } from '@aios/portfolio';
import type { BudgetSnapshot, SessionBudget } from '@aios/policies';
import type { ModelRoute, RoutePreference } from './events';
import { AnthropicProvider } from './llm/anthropic';
import { OllamaProvider } from './llm/ollama';
import { OpenAiProvider } from './llm/openai';
import { CLAUDE_PRICING, LlmError, estimateTokens, priceUsd, type ChatMessage, type LlmProvider, type RoundGate, type ToolCallRecord, type ToolSpec } from './llm/types';

/** The read-only tools a model may call during one answer, and how AIOS runs them. */
export interface ModelToolset {
  specs: ToolSpec[];
  /** `cloud` tells the tool to leave out names that must not leave the Mac (firm names, meeting titles). */
  run: (name: string, input: unknown, context: { cloud: boolean }) => Promise<{ content: string; isError?: boolean }>;
}

export interface ToolCompletionResult extends CompletionResult {
  rounds: number;
  toolCalls: ToolCallRecord[];
}

/** voice: short spoken replies · code: diff review · reason: open questions worth a bigger model. */
export type TaskKind = 'voice' | 'code' | 'reason';

/** Any environment map (process.env, or a partial one in tests). */
export type EnvLike = Readonly<Record<string, string | undefined>>;

/**
 * Gemma 4 26B-A4B (MoE, ~4B active; the MLX build) first for everything. Measured on a
 * 36 GB M5 Max with AIOS's own prompts: 41/42 grounded answers plus 18/18 on harder
 * reasoning and code, ~75 ms to first token. `gemma4-aios` is the same weights with a 16K
 * window (models/gemma4-aios.Modelfile): ~20 GB resident instead of 27 GB. One model for
 * voice and code also avoids a 5–7 s reload each time two 18–22 GB models trade places.
 */
const CHAT_PREFERENCE = ['gemma4-aios', 'gemma4:26b-mlx', 'gemma4:26b', 'gemma4:12b', 'gemma4', 'gpt-oss:20b', 'qwen3:14b', 'qwen2.5:14b', 'llama3.1:8b', 'qwen2.5:7b'];
const CODE_PREFERENCE = ['gemma4-aios', 'gemma4:26b-mlx', 'gemma4:26b', 'qwen3-coder:latest', 'qwen3-coder', 'qwen3-coder-32k:latest', 'qwen2.5-coder:14b', 'qwen2.5-coder'];

interface CloudChoice {
  provider: 'anthropic' | 'openai';
  model: string;
  pricing: { input: number; output: number } | null;
  key: string;
}

export interface RouterStatus {
  local: { available: boolean; host: string; models: string[]; chatModel: string | null; codeModel: string | null };
  cloud: { configured: boolean; provider: string | null; model: string | null; note: string };
  defaultRoute: ModelRoute;
  lastRoute: ModelRoute | null;
  usage: { usd: number; calls: number; cloudInputTokens: number; cloudOutputTokens: number; localInputTokens: number; localOutputTokens: number };
  budget: BudgetSnapshot;
}

export interface CompletionOptions {
  preference?: RoutePreference;
  signal?: AbortSignal;
  onToken?: (delta: string) => void;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface CompletionResult {
  text: string;
  route: ModelRoute;
  usd: number;
  inputTokens: number;
  outputTokens: number;
  local: boolean;
}

export function modelDisplayName(model: string): string {
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(model);
  if (claude) return `CLAUDE ${(claude[1] ?? '').toUpperCase()} ${claude[2]}${claude[3] ? `.${claude[3]}` : ''}`;
  return model.replace(/:latest$/, '').toUpperCase();
}

const DETERMINISTIC = (reason: string): ModelRoute => ({ kind: 'deterministic', provider: 'aios', model: 'templates', label: 'DETERMINISTIC · NO MODEL', reason });

/**
 * Chooses where each request runs: local Ollama first (zero spend), cloud only when
 * the owner opted in and the session budget allows, deterministic templates always.
 */
export class ModelRouter {
  private models: OllamaModel[] | null = null;
  private modelsAt = 0;
  private lastRouteValue: ModelRoute | null = null;
  private readonly usage = { usd: 0, calls: 0, cloudInputTokens: 0, cloudOutputTokens: 0, localInputTokens: 0, localOutputTokens: 0 };
  private readonly ollama: OllamaProvider;
  private cloudProvider: LlmProvider | null = null;
  private warmed = new Set<string>();

  constructor(private readonly options: { ollamaHost: string; env: EnvLike; budget: SessionBudget; /** Tests: a cloud provider to use instead of the SDK client. */ cloudProvider?: LlmProvider }) {
    this.ollama = new OllamaProvider(options.ollamaHost, (model) => this.thinkValue(model));
  }

  get lastRoute(): ModelRoute | null {
    return this.lastRouteValue;
  }

  async localModels(force = false): Promise<OllamaModel[] | null> {
    if (!force && Date.now() - this.modelsAt < 20_000) return this.models;
    this.models = await listOllamaModels(this.options.ollamaHost);
    this.modelsAt = Date.now();
    return this.models;
  }

  private thinkValue(model: string): boolean | 'low' | undefined {
    if (model.startsWith('gpt-oss')) return 'low';
    const entry = this.models?.find((m) => m.name === model);
    return entry?.capabilities.includes('thinking') ? false : undefined;
  }

  private pickLocal(task: TaskKind, models: OllamaModel[]): string | null {
    const names = new Set(models.map((m) => m.name));
    const env = this.options.env;
    const override = task === 'code' ? env.AIOS_LOCAL_CODE_MODEL : env.AIOS_LOCAL_CHAT_MODEL;
    if (override && (names.has(override) || names.has(`${override}:latest`))) return names.has(override) ? override : `${override}:latest`;
    const order = task === 'code' ? [...CODE_PREFERENCE, ...CHAT_PREFERENCE] : CHAT_PREFERENCE;
    for (const candidate of order) {
      if (names.has(candidate)) return candidate;
      const prefixed = models.find((m) => m.name.startsWith(`${candidate}:`));
      if (prefixed) return prefixed.name;
    }
    const general = models.find((m) => m.capabilities.includes('completion') && !/embed/.test(m.name));
    return general?.name ?? null;
  }

  private cloud(): CloudChoice | null {
    const env = this.options.env;
    const provider = (env.AIOS_CLOUD_PROVIDER ?? '').trim().toLowerCase();
    if (provider === 'anthropic' && env.ANTHROPIC_API_KEY) {
      const model = (env.AIOS_ANTHROPIC_MODEL ?? '').trim() || 'claude-opus-5-5';
      return { provider: 'anthropic', model, pricing: CLAUDE_PRICING[model] ?? null, key: env.ANTHROPIC_API_KEY };
    }
    if (provider === 'openai' && env.OPENAI_API_KEY) {
      const model = (env.AIOS_OPENAI_MODEL ?? '').trim() || 'o3-mini';
      const input = Number(env.AIOS_OPENAI_INPUT_PER_MTOK);
      const output = Number(env.AIOS_OPENAI_OUTPUT_PER_MTOK);
      const pricing = Number.isFinite(input) && Number.isFinite(output) && input > 0 && output > 0 ? { input, output } : null;
      return { provider: 'openai', model, pricing, key: env.OPENAI_API_KEY };
    }
    return null;
  }

  private cloudInstance(choice: CloudChoice): LlmProvider {
    if (this.options.cloudProvider) return this.options.cloudProvider;
    if (!this.cloudProvider || this.cloudProvider.id !== choice.provider) {
      this.cloudProvider = choice.provider === 'anthropic' ? new AnthropicProvider(choice.key) : new OpenAiProvider(choice.key);
    }
    return this.cloudProvider;
  }

  async resolve(task: TaskKind, preference: RoutePreference = 'auto') {
    const models = preference === 'deterministic' ? null : await this.localModels();
    const localModel = models ? this.pickLocal(task, models) : null;
    const cloud = this.cloud();
    const cloudUsable = cloud && cloud.pricing ? cloud : null;
    const localRoute = localModel
      ? { route: { kind: 'local', provider: 'ollama', model: localModel, label: `LOCAL · OLLAMA ${modelDisplayName(localModel)}`, reason: '' } as ModelRoute, provider: this.ollama as LlmProvider, model: localModel, pricing: null }
      : null;
    const cloudRoute = cloudUsable
      ? { route: { kind: 'cloud', provider: cloudUsable.provider, model: cloudUsable.model, label: `CLOUD · ${modelDisplayName(cloudUsable.model)}`, reason: '' } as ModelRoute, provider: this.cloudInstance(cloudUsable), model: cloudUsable.model, pricing: cloudUsable.pricing }
      : null;
    const none = (reason: string) => ({ route: DETERMINISTIC(reason), provider: null, model: null, pricing: null });
    const withReason = <T extends { route: ModelRoute }>(choice: T, reason: string): T => ({ ...choice, route: { ...choice.route, reason } });

    if (preference === 'deterministic') return none('Pinned to deterministic templates');
    if (preference === 'local') return localRoute ? withReason(localRoute, 'Pinned to local inference') : none('Local pinned, but Ollama is offline');
    if (preference === 'cloud') {
      if (cloudRoute) return withReason(cloudRoute, 'Pinned to cloud');
      return localRoute ? withReason(localRoute, 'Cloud pinned but not configured — using local') : none('Cloud pinned but not configured');
    }
    if (task === 'reason' && cloudRoute) return withReason(cloudRoute, 'Open question — opted-in cloud model');
    if (localRoute) return withReason(localRoute, task === 'code' ? 'Code review on the local coder model' : 'Local first: zero API spend');
    if (cloudRoute) return withReason(cloudRoute, 'Ollama offline — opted-in cloud model');
    return none(cloud && !cloud.pricing ? 'Cloud key found but no pricing set, so spend cannot be capped' : 'No model online — templates only');
  }

  /** Runs a completion on the routed model. Returns null when only templates are available. */
  async complete(task: TaskKind, messages: ChatMessage[], options: CompletionOptions = {}): Promise<CompletionResult | null> {
    let resolved = await this.resolve(task, options.preference ?? 'auto');
    if (!resolved.provider || !resolved.model) {
      this.lastRouteValue = resolved.route;
      return null;
    }
    const cloud = resolved.route.kind === 'cloud';
    const maxTokens = options.maxTokens ?? (cloud ? 2_000 : task === 'code' ? 420 : 220);
    let settle: ((usd: number) => void) | null = null;
    if (cloud && resolved.pricing) {
      const estimate = priceUsd(resolved.pricing, estimateTokens(messages.map((m) => m.content).join('\n')), maxTokens);
      settle = this.options.budget.reserve(estimate);
      if (!settle) {
        const fallback = await this.resolve(task, 'local');
        if (!fallback.provider) {
          this.lastRouteValue = DETERMINISTIC('Session cloud budget reached');
          return null;
        }
        resolved = { ...fallback, route: { ...fallback.route, reason: 'Session cloud budget reached — using local' } };
      }
    }
    const timeout = AbortSignal.timeout(options.timeoutMs ?? (cloud ? 60_000 : 45_000));
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    try {
      const result = await (resolved.provider as LlmProvider).chat({
        model: resolved.model as string,
        messages,
        maxTokens,
        signal,
        ...(options.onToken ? { onToken: options.onToken } : {}),
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      });
      const isCloud = resolved.route.kind === 'cloud';
      const usd = isCloud && resolved.pricing ? priceUsd(resolved.pricing, result.inputTokens, result.outputTokens) : 0;
      settle?.(usd);
      this.usage.calls += 1;
      this.usage.usd += usd;
      if (isCloud) {
        this.usage.cloudInputTokens += result.inputTokens;
        this.usage.cloudOutputTokens += result.outputTokens;
      } else {
        this.usage.localInputTokens += result.inputTokens;
        this.usage.localOutputTokens += result.outputTokens;
      }
      this.lastRouteValue = resolved.route;
      return { text: result.text, route: resolved.route, usd, inputTokens: result.inputTokens, outputTokens: result.outputTokens, local: !isCloud };
    } catch (error) {
      settle?.(0);
      if (options.signal?.aborted) throw new LlmError('Cancelled', 'cancelled');
      const reason = error instanceof LlmError ? error.message : 'model call failed';
      this.lastRouteValue = DETERMINISTIC(`${resolved.route.label} failed (${reason}) — templates used`);
      return null;
    }
  }

  /**
   * An answer the model may research first: it calls read-only tools (through `toolset`, which
   * goes through the policy gateway) for up to `maxRounds` rounds, the last without tools.
   * Cloud rounds are reserved against the session budget one at a time; when the budget cannot
   * cover another round the current one becomes the last. A provider or local model without
   * tool calling answers from the context alone.
   */
  async completeWithTools(
    task: TaskKind,
    messages: ChatMessage[],
    toolset: ModelToolset,
    options: CompletionOptions & { maxRounds?: number; effort?: 'low' | 'medium' | 'high' } = {},
  ): Promise<ToolCompletionResult | null> {
    let resolved = await this.resolve(task, options.preference ?? 'auto');
    if (!resolved.provider || !resolved.model) {
      this.lastRouteValue = resolved.route;
      return null;
    }
    const toolsFor = (route: typeof resolved) => {
      if (!route.provider?.chatWithTools || !toolset.specs.length) return false;
      if (route.route.kind === 'cloud') return true;
      // Local models need Ollama's "tools" capability (Gemma 4 has it).
      return Boolean(this.models?.find((m) => m.name === route.model)?.capabilities.includes('tools'));
    };
    let cloud = resolved.route.kind === 'cloud';
    let maxTokens = cloud ? Math.max(options.maxTokens ?? 0, 4_000) : options.maxTokens ?? 400;
    // The first cloud round must fit the budget, or the whole answer runs locally.
    if (cloud && resolved.pricing) {
      const estimate = priceUsd(resolved.pricing, estimateTokens(messages.map((m) => m.content).join('\n')) + 2_500, maxTokens);
      if (this.options.budget.snapshot().remainingUsd < estimate) {
        const fallback = await this.resolve(task, 'local');
        if (!fallback.provider) {
          this.lastRouteValue = DETERMINISTIC('Session cloud budget reached');
          return null;
        }
        resolved = { ...fallback, route: { ...fallback.route, reason: 'Session cloud budget reached — using local' } };
        cloud = false;
        maxTokens = options.maxTokens ?? 400;
      }
    }
    if (!toolsFor(resolved)) {
      const plain = await this.complete(task, messages, { ...options, preference: cloud ? 'cloud' : resolved.route.kind === 'local' ? 'local' : options.preference ?? 'auto' });
      return plain ? { ...plain, rounds: 1, toolCalls: [] } : null;
    }
    const pricing = resolved.pricing;
    let settle: ((usd: number) => void) | null = null;
    let usd = 0;
    const beforeRound = (_round: number, estimatedInput: number): RoundGate => {
      if (!cloud || !pricing) return 'ok';
      const estimate = priceUsd(pricing, estimatedInput, maxTokens);
      settle = this.options.budget.reserve(estimate);
      if (!settle) return 'stop';
      // If one more round of the same size would not fit, this one is the last.
      return this.options.budget.snapshot().remainingUsd < estimate * 1.2 ? 'final' : 'ok';
    };
    const afterRound = (usage: { inputTokens: number; outputTokens: number }) => {
      const spent = cloud && pricing ? priceUsd(pricing, usage.inputTokens, usage.outputTokens) : 0;
      usd += spent;
      settle?.(spent);
      settle = null;
    };
    const timeout = AbortSignal.timeout(options.timeoutMs ?? (cloud ? 120_000 : 90_000));
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    try {
      const result = await (resolved.provider.chatWithTools as NonNullable<LlmProvider['chatWithTools']>).call(resolved.provider, {
        model: resolved.model,
        messages,
        maxTokens,
        signal,
        tools: toolset.specs,
        runTool: (name, input) => toolset.run(name, input, { cloud }),
        maxRounds: Math.max(1, options.maxRounds ?? (cloud ? 5 : 4)),
        beforeRound,
        afterRound,
        ...(options.effort ? { effort: options.effort } : {}),
        ...(options.onToken ? { onToken: options.onToken } : {}),
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      });
      this.usage.calls += result.rounds;
      this.usage.usd += usd;
      if (cloud) {
        this.usage.cloudInputTokens += result.inputTokens;
        this.usage.cloudOutputTokens += result.outputTokens;
      } else {
        this.usage.localInputTokens += result.inputTokens;
        this.usage.localOutputTokens += result.outputTokens;
      }
      const route: ModelRoute = { ...resolved.route, reason: `${resolved.route.reason || 'Routed'} · ${result.toolCalls.length} lookup${result.toolCalls.length === 1 ? '' : 's'}` };
      this.lastRouteValue = route;
      return { text: result.text, route, usd, inputTokens: result.inputTokens, outputTokens: result.outputTokens, local: !cloud, rounds: result.rounds, toolCalls: result.toolCalls };
    } catch (error) {
      (settle as ((usd: number) => void) | null)?.(0);
      if (options.signal?.aborted) throw new LlmError('Cancelled', 'cancelled');
      const reason = error instanceof LlmError ? error.message : 'model call failed';
      this.lastRouteValue = DETERMINISTIC(`${resolved.route.label} failed (${reason}) — templates used`);
      return null;
    }
  }

  /** Preloads the local voice model so the first spoken answer is fast. */
  async warmLocal(): Promise<string | null> {
    const models = await this.localModels();
    const model = models ? this.pickLocal('voice', models) : null;
    if (!model || this.warmed.has(model)) return model;
    this.warmed.add(model);
    void this.ollama.warm(model);
    return model;
  }

  async status(): Promise<RouterStatus> {
    const models = await this.localModels();
    const chatModel = models ? this.pickLocal('voice', models) : null;
    const codeModel = models ? this.pickLocal('code', models) : null;
    const cloud = this.cloud();
    const defaultRoute = (await this.resolve('voice')).route;
    return {
      local: { available: Boolean(models), host: this.options.ollamaHost, models: models?.map((m) => m.name) ?? [], chatModel, codeModel },
      cloud: {
        configured: Boolean(cloud?.pricing),
        provider: cloud?.provider ?? null,
        model: cloud?.model ?? null,
        note: cloud ? (cloud.pricing ? 'Opt-in cloud route, capped by the session budget' : 'Key found, but pricing is unknown — set AIOS_OPENAI_*_PER_MTOK') : 'Not configured — set AIOS_CLOUD_PROVIDER to opt in',
      },
      defaultRoute,
      lastRoute: this.lastRouteValue,
      usage: { ...this.usage, usd: Math.round(this.usage.usd * 1e6) / 1e6 },
      budget: this.options.budget.snapshot(),
    };
  }
}
