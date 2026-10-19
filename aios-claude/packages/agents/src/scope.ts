import { randomUUID } from 'node:crypto';
import type { MemoryHit } from '@aios/memory';
import type { GatewayResult, PolicyGateway, PolicyTier } from '@aios/policies';
import {
  BrainEventSchema,
  type ApprovalCard,
  type Artifact,
  type BrainEvent,
  type Lobe,
  type MemoryHitData,
  type ModelRoute,
  type Step,
  type StepStatus,
} from './events';
import { enforceVocalBrevity } from './jarvis-persona';

export type Emit = (event: BrainEvent) => void;

export interface StepHandle {
  readonly id: string;
  update(detail: string): void;
  done(detail?: string): void;
  fail(detail: string): void;
  block(detail: string): void;
  skip(detail?: string): void;
  /** The step as last emitted — lets a later stream (an approval) resolve it. */
  snapshot(): Step;
}

export function toHitData(hit: MemoryHit): MemoryHitData {
  const { record } = hit;
  const source = record.source ? `${record.source.path}${record.source.line ? `:${record.source.line}` : ''}` : undefined;
  return {
    id: record.id,
    tier: record.tier,
    text: record.text.length > 600 ? `${record.text.slice(0, 599)}…` : record.text,
    score: hit.score,
    relevance: hit.relevance,
    ranks: hit.ranks,
    ...(record.title ? { title: record.title } : {}),
    ...(record.project ? { project: record.project } : {}),
    ...(source ? { source } : {}),
    ...(record.verified !== undefined ? { verified: record.verified } : {}),
  };
}

/**
 * One run's view of the neural bus. Every event is schema-validated before it
 * leaves the server, steps carry real timestamps, and tool calls always go
 * through the policy gateway.
 */
export class RunScope {
  emit: Emit;
  readonly spoken: string[] = [];

  constructor(
    readonly runId: string,
    emit: Emit,
    readonly signal: AbortSignal,
    private readonly gateway: PolicyGateway,
    readonly callsign: string,
  ) {
    this.emit = emit;
  }

  /** Re-points the scope at a new stream (an approval continues on its own request). */
  rebind(emit: Emit): void {
    this.emit = emit;
  }

  send(event: BrainEvent): void {
    this.emit(BrainEventSchema.parse(event));
  }

  get aborted(): boolean {
    return this.signal.aborted;
  }

  throwIfAborted(): void {
    if (this.signal.aborted) throw new RunCancelled();
  }

  pause(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new RunCancelled());
      };
      this.signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  phase(phase: 'THINKING' | 'EXECUTING' | 'IDLE'): void {
    this.send({ type: 'phase', runId: this.runId, phase });
  }

  lobe(lobe: Lobe, intensity = 1, label?: string): void {
    this.send({ type: 'lobe', runId: this.runId, lobe, intensity: Math.max(0, Math.min(1, intensity)), ...(label ? { label } : {}) });
  }

  route(from: Lobe, to: Lobe): void {
    this.send({ type: 'route', runId: this.runId, from, to });
  }

  model(route: ModelRoute): void {
    this.send({ type: 'model', runId: this.runId, route });
  }

  cost(usd: number, inputTokens: number, outputTokens: number, model: string, local: boolean): void {
    this.send({ type: 'cost', runId: this.runId, usd, inputTokens, outputTokens, model, local });
  }

  token(text: string): void {
    if (text) this.send({ type: 'token', runId: this.runId, text: text.slice(0, 4000) });
  }

  log(stepId: string, line: string, stream: 'stdout' | 'stderr' | 'info' = 'stdout'): void {
    this.send({ type: 'log', runId: this.runId, stepId, line: line.slice(0, 2000), stream });
  }

  memory(query: string, hits: MemoryHit[], embedder: string): MemoryHitData[] {
    const data = hits.map(toHitData);
    this.send({ type: 'memory', runId: this.runId, query, embedder, hits: data });
    return data;
  }

  artifact(input: Omit<Artifact, 'id' | 'runId' | 'createdAt'>): Artifact {
    const artifact: Artifact = { ...input, id: `art_${randomUUID().slice(0, 12)}`, runId: this.runId, createdAt: Date.now() };
    this.send({ type: 'artifact', artifact });
    return artifact;
  }

  approval(card: ApprovalCard): void {
    this.send({ type: 'approval', approval: card });
  }

  /** Speaks under the Vocal Brevity Law; anything beyond three sentences goes to the panel. */
  say(text: string, options: { detail?: string; priority?: 'normal' | 'interrupt' } = {}): string {
    const { spoken, overflow } = enforceVocalBrevity(text);
    const detail = [options.detail, overflow].filter(Boolean).join('\n').slice(0, 6000);
    this.spoken.push(spoken);
    this.send({ type: 'say', runId: this.runId, text: spoken, priority: options.priority ?? 'normal', ...(detail ? { detail } : {}) });
    return spoken;
  }

  step(lobe: Lobe, title: string, options: { parentId?: string | null; detail?: string; tool?: string; tier?: PolicyTier } = {}): StepHandle {
    const base: Omit<Step, 'status'> = {
      id: `stp_${randomUUID().slice(0, 10)}`,
      runId: this.runId,
      parentId: options.parentId ?? null,
      lobe,
      title: title.slice(0, 200),
      startedAt: Date.now(),
      ...(options.tool ? { tool: options.tool } : {}),
      ...(options.tier ? { tier: options.tier } : {}),
    };
    return this.handle(base, 'running', options.detail, true);
  }

  /** Continues a step created on an earlier stream (e.g. the policy gate, after approval). */
  resumeStep(step: Step): StepHandle {
    const { status, endedAt: _ended, detail, ...base } = step;
    return this.handle({ ...base, runId: this.runId }, status === 'blocked' ? 'running' : status, detail, false);
  }

  private handle(base: Omit<Step, 'status'>, initial: StepStatus, initialDetail: string | undefined, announce: boolean): StepHandle {
    let detail = initialDetail;
    let status: StepStatus = initial;
    let endedAt: number | undefined;
    let finished = false;
    const current = (): Step => ({ ...base, status, ...(endedAt !== undefined ? { endedAt } : {}), ...(detail ? { detail: detail.slice(0, 600) } : {}) });
    const emit = (next: StepStatus, nextDetail?: string) => {
      if (nextDetail !== undefined) detail = nextDetail;
      status = next;
      endedAt = next === 'running' || next === 'queued' ? undefined : Date.now();
      this.send({ type: 'step', step: current() });
    };
    if (announce) emit('running');
    const finish = (next: StepStatus, nextDetail?: string) => {
      if (finished) return;
      finished = true;
      emit(next, nextDetail);
    };
    return {
      id: base.id,
      update: (next) => {
        if (!finished) emit('running', next);
      },
      done: (next) => finish('done', next),
      fail: (next) => finish('error', next),
      block: (next) => finish('blocked', next),
      skip: (next) => finish('skipped', next),
      snapshot: current,
    };
  }

  /**
   * Calls a tool through the policy gateway inside its own trace step.
   * Pending approvals leave the step "blocked" — the caller emits the card.
   */
  async tool<R>(
    lobe: Lobe,
    title: string,
    call: { tool: string; args: unknown },
    options: { parentId?: string | null; streamLogs?: boolean } = {},
  ): Promise<{ result: GatewayResult<R>; step: StepHandle }> {
    this.throwIfAborted();
    const tier = this.gateway.list().find((t) => t.name === call.tool)?.tier;
    const step = this.step(lobe, title, { ...(options.parentId !== undefined ? { parentId: options.parentId } : {}), tool: call.tool, ...(tier ? { tier } : {}) });
    const result = await this.gateway.request<R>(
      { tool: call.tool, args: call.args, runId: this.runId },
      { signal: this.signal, ...(options.streamLogs ? { log: (line: string) => this.log(step.id, line) } : {}) },
    );
    if (result.status === 'ok') step.done(`${result.durationMs} ms`);
    else if (result.status === 'pending_approval') step.block('Awaiting your authorization');
    else if (result.status === 'denied') step.fail(result.reason);
    else step.fail(result.error);
    return { result, step };
  }
}

export class RunCancelled extends Error {
  constructor() {
    super('Run cancelled');
    this.name = 'RunCancelled';
  }
}
