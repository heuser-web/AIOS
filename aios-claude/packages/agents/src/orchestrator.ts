import { randomUUID } from 'node:crypto';
import { localStamp } from '@aios/portfolio';
import type { ApprovalCard, CommandRequest, DecisionRequest, RoutePreference } from './events';
import { TOOL_NUDGE, TOOL_RULES, modelToolset } from './agent-tools';
import { answerContext, focusLabel, trackAdvice } from './answer-context';
import { activeVentures, personaFor, projectName, soleVenture, type AgentDeps, type Resume, type RunEnv } from './context';
import { runDiagnostic } from './demo';
import { dossiersMentioned } from './dossiers';
import { CHECKOUT_INTENTS, COMMAND_EXAMPLES, parseIntent, spokenMembers, type Intent, type IntentKind } from './intents';
import { buildSystemPrompt } from './jarvis-persona';
import { RunCancelled, RunScope, type Emit } from './scope';
import { brief, deadlines, focus, projectStatus, services } from './workers/briefing';
import { applyPatch, commitPlan, envDrift, reviewChanges } from './workers/coding';
import { codeActivity } from './workers/code';
import { investing, sales } from './workers/feeds';
import { actorTag, forget, learn, pruneMemory, recall, remember } from './workers/memory';
import { closeCommitment, listCommitments, promise } from './workers/commitments';
import { refreshDossier } from './workers/dossier';
import { addToCalendar, calendar, digestNow, trends } from './workers/insights';
import { runTests } from './workers/operations';
import { research } from './workers/research';
import { counsel, playbook } from './workers/counsel';
import { teamAsks, teamPost, teamRead } from './workers/team';

interface PendingDecision {
  card: ApprovalCard;
  resume: Resume;
  runId: string;
  callsign: string;
  route: RoutePreference;
  createdAt: number;
  reminded: boolean;
}

interface ActiveRun {
  runId: string;
  intent: IntentKind;
  startedAt: number;
  controller: AbortController;
}

const CONTROL: ReadonlySet<IntentKind> = new Set(['approve', 'deny', 'cancel', 'kill']);
/** Commands that would silently fall back to the active venture when they name an archived one. */
const PARKED_CHECK: ReadonlySet<IntentKind> = new Set(['brief', 'project_status', 'deadlines', 'review_changes', 'env_drift', 'run_tests', 'commit_plan', 'apply_patch', 'code_activity', 'research', 'playbook', 'focus', 'investing']);
const UNJOURNALED: ReadonlySet<IntentKind> = new Set([
  'help', 'cancel', 'kill', 'approve', 'deny', 'ask', 'memory_search', 'investing', 'sales', 'playbook', 'team_read', 'team_asks', 'code_activity',
  // Kept in their own stores (commitments, ledger) or about memory itself: an episode would only echo them.
  'promise', 'commitments', 'commitment_close', 'trends', 'calendar', 'digest', 'off_record', 'prune_memory',
]);
/** How long "off the record" lasts without "back on the record". */
const OFF_RECORD_MS = 2 * 60 * 60_000;


function newRunId(): string {
  return `run_${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
}

/**
 * The Central Orchestrator. Parses every voice or text command through one
 * grammar, plans, routes work to the coding / research / memory / operations
 * workers, and parks approval-gated work until the owner decides.
 */
export class Orchestrator {
  private active: ActiveRun | null = null;
  private readonly pending = new Map<string, PendingDecision>();
  private lastProject: string | null = null;
  /** Until when this speaker is off the record (nothing journaled, learned or tracked). */
  private offRecordUntil = 0;

  get offRecord(): boolean {
    return Date.now() < this.offRecordUntil;
  }

  constructor(private readonly deps: AgentDeps) {
    deps.gateway.killSwitch.subscribe((state) => {
      if (!state.engaged) return;
      this.active?.controller.abort(new Error('Kill switch engaged'));
      deps.gateway.revokeAll('kill switch engaged');
      this.pending.clear();
    });
  }

  activeRun(): { runId: string; intent: IntentKind; startedAt: number } | null {
    return this.active ? { runId: this.active.runId, intent: this.active.intent, startedAt: this.active.startedAt } : null;
  }

  pendingApprovals(): ApprovalCard[] {
    const live = new Set(this.deps.gateway.pending().map((card) => card.id));
    for (const [id, entry] of this.pending) if (!live.has(id) || entry.card.expiresAt < Date.now()) this.pending.delete(id);
    return [...this.pending.values()].map((entry) => entry.card);
  }

  /** Approvals waiting longer than `ms` that have not been reminded yet (marks them reminded). */
  takeStaleApprovals(ms: number): Array<{ card: ApprovalCard; label: string }> {
    const now = Date.now();
    const stale: Array<{ card: ApprovalCard; label: string }> = [];
    this.pendingApprovals();
    for (const entry of this.pending.values()) {
      if (!entry.reminded && now - entry.createdAt >= ms) {
        entry.reminded = true;
        stale.push({ card: entry.card, label: entry.resume.label });
      }
    }
    return stale;
  }

  cancel(runId?: string): boolean {
    if (!this.active || (runId && this.active.runId !== runId)) return false;
    this.active.controller.abort(new RunCancelled());
    return true;
  }

  async run(request: CommandRequest, emit: Emit, signal: AbortSignal): Promise<void> {
    const { gateway, config, portfolio } = this.deps;
    const callsign = request.callsign ?? (this.deps.actor ? this.deps.profiles?.get(this.deps.actor.id)?.callsign ?? this.deps.actor.callsign : config.callsign);
    const route = request.route ?? 'auto';
    const intent = parseIntent(request.text, { findProject: (text) => portfolio.findProject(text)?.id, members: spokenMembers(config.team?.members ?? []) });

    if (intent.kind === 'approve' || intent.kind === 'deny' || (intent.kind === 'cancel' && !this.active && this.pendingApprovals().length > 0)) {
      const waiting = this.pendingApprovals();
      if (waiting.length === 1) {
        const card = waiting[0] as ApprovalCard;
        const decision = intent.kind === 'approve' ? 'approve' : 'deny';
        return this.decide({ approvalId: card.id, argsHash: card.argsHash, decision, source: request.source === 'voice' ? 'voice' : 'text', callsign }, emit, signal);
      }
      return this.quick(request, intent, emit, callsign, waiting.length === 0
        ? `Nothing is waiting for your authorization, ${callsign}.`
        : `${waiting.length} actions are waiting, ${callsign}; press the card you mean.`);
    }
    if (intent.kind === 'cancel') {
      const stopped = this.cancel();
      return this.quick(request, intent, emit, callsign, stopped ? `Stopping, ${callsign}.` : `Nothing is running, ${callsign}.`);
    }
    if (intent.kind === 'kill') {
      if (intent.engage) gateway.killSwitch.engage('Voice command');
      else gateway.killSwitch.release();
      return this.quick(request, intent, emit, callsign, intent.engage
        ? `Kill switch engaged, ${callsign}. Everything is stopped and nothing new runs until you release it.`
        : `Kill switch released. Back to work, ${callsign}.`);
    }
    if (gateway.killSwitch.engaged) {
      return this.quick(request, intent, emit, callsign, `The kill switch is engaged, ${callsign}. Release it with Command-Shift-K before I run anything.`);
    }
    if (this.active && !CONTROL.has(intent.kind)) {
      return this.quick(request, intent, emit, callsign, `One moment, ${callsign} — I'm mid-task. Say “cancel” if you'd like me to stop.`);
    }
    if (intent.kind === 'off_record') {
      this.offRecordUntil = intent.engage ? Date.now() + OFF_RECORD_MS : 0;
      return this.quick(request, intent, emit, callsign, intent.engage
        ? `Off the record for two hours, ${callsign}: nothing you say is kept or learned until you say “back on the record”.`
        : `Back on the record, ${callsign}.`);
    }

    // A parked venture gets a straight answer, not a AutoInherit brief in disguise.
    const parked = PARKED_CHECK.has(intent.kind) ? portfolio.findArchived(request.text) : undefined;
    if (parked && !portfolio.findProject(request.text)) {
      const focus = projectName(this.deps, soleVenture(this.deps)) || 'the active venture';
      return this.quick(request, intent, emit, callsign, `${parked.name} is parked, ${callsign}: this AIOS runs ${focus} only until you un-archive it in aios.config.json.`);
    }

    if (this.deps.hosted && CHECKOUT_INTENTS.has(intent.kind)) {
      const team = config.team;
      const mac = team?.members.find((m) => m.id === team.local)?.name ?? config.owner;
      return this.quick(request, intent, emit, callsign, `That one runs on ${mac}'s Mac, where the ${projectName(this.deps, soleVenture(this.deps)) || 'project'} checkout lives, ${callsign}. Here I can tell you what shipped on GitHub: ask “what shipped this week?”.`);
    }

    const runId = newRunId();
    const controller = new AbortController();
    const forward = () => controller.abort(new RunCancelled());
    signal.addEventListener('abort', forward, { once: true });
    const startedAt = Date.now();
    this.active = { runId, intent: intent.kind, startedAt, controller };
    const scope = new RunScope(runId, emit, controller.signal, gateway, callsign);
    let awaiting = false;
    const env: RunEnv = {
      ...this.deps,
      scope,
      callsign,
      route,
      offRecord: () => this.offRecord,
      awaitDecision: (card, resume) => {
        awaiting = true;
        this.pending.set(card.id, { card, resume, runId, callsign, route, createdAt: Date.now(), reminded: false });
      },
    };
    scope.send({ type: 'run', runId, command: request.text, intent: intent.kind, source: request.source, startedAt });
    let ok = true;
    try {
      await this.dispatch(env, intent, request.source === 'voice' ? 'voice' : 'text');
    } catch (error) {
      ok = false;
      if (error instanceof RunCancelled || controller.signal.aborted) {
        scope.say(gateway.killSwitch.engaged ? `Halted by the kill switch, ${callsign}.` : `Stopped, ${callsign}.`);
      } else {
        const message = error instanceof Error ? error.message : String(error);
        scope.send({ type: 'error', runId, message: message.slice(0, 900), recoverable: true });
        scope.say(`Something went sideways, ${callsign}: ${message.slice(0, 120)}.`);
      }
    } finally {
      signal.removeEventListener('abort', forward);
      if (this.active?.runId === runId) this.active = null;
    }
    scope.send({ type: 'done', runId, ok, durationMs: Date.now() - startedAt, ...(awaiting ? { awaiting: 'approval' as const } : {}) });
    const target = 'project' in intent ? intent.project : undefined;
    this.journal(request.text, intent.kind, scope.spoken, runId, target);
  }

  /** Resolves an approval card and continues its run on this stream. */
  async decide(request: DecisionRequest, emit: Emit, signal: AbortSignal): Promise<void> {
    const { gateway, config } = this.deps;
    const entry = this.pending.get(request.approvalId);
    const runId = entry?.runId ?? newRunId();
    const callsign = request.callsign ?? entry?.callsign ?? config.callsign;
    const controller = new AbortController();
    const forward = () => controller.abort(new RunCancelled());
    signal.addEventListener('abort', forward, { once: true });
    const scope = new RunScope(runId, emit, controller.signal, gateway, callsign);
    const startedAt = Date.now();

    if (!entry || entry.card.argsHash !== request.argsHash) {
      // Let the gateway adjudicate so unknown, replayed, expired and mismatched decisions are audited.
      const verdict = await gateway.decide(request.approvalId, request.decision, request.argsHash);
      const reason = verdict.status === 'denied' ? verdict.reason : 'That authorization is no longer valid.';
      scope.send({ type: 'approval_resolved', runId, approvalId: request.approvalId, decision: 'expired' });
      scope.say(`${reason} Nothing ran, ${callsign}.`);
      scope.send({ type: 'done', runId, ok: false, durationMs: Date.now() - startedAt });
      signal.removeEventListener('abort', forward);
      return;
    }
    this.pending.delete(request.approvalId);
    const env: RunEnv = {
      ...this.deps,
      scope,
      callsign,
      route: entry.route,
      offRecord: () => this.offRecord,
      awaitDecision: (card, resume) => {
        this.pending.set(card.id, { card, resume, runId, callsign, route: entry.route, createdAt: Date.now(), reminded: false });
      },
    };
    if (!this.active) this.active = { runId, intent: 'approve', startedAt, controller };
    let ok = true;
    try {
      if (request.decision === 'deny') {
        await gateway.decide(request.approvalId, 'deny', request.argsHash);
        scope.send({ type: 'approval_resolved', runId, approvalId: request.approvalId, decision: 'denied' });
        await entry.resume.onDeny(env);
      } else {
        scope.send({ type: 'approval_resolved', runId, approvalId: request.approvalId, decision: 'approved' });
        await entry.resume.onApprove(env, { id: request.approvalId, argsHash: request.argsHash });
      }
    } catch (error) {
      ok = false;
      if (error instanceof RunCancelled || controller.signal.aborted) scope.say(`Stopped, ${callsign}.`);
      else {
        const message = error instanceof Error ? error.message : String(error);
        scope.send({ type: 'error', runId, message: message.slice(0, 900), recoverable: true });
        scope.say(`That failed, ${callsign}: ${message.slice(0, 120)}.`);
      }
    } finally {
      signal.removeEventListener('abort', forward);
      if (this.active?.runId === runId && this.active.controller === controller) this.active = null;
    }
    scope.phase('IDLE');
    scope.send({ type: 'done', runId, ok, durationMs: Date.now() - startedAt });
    this.journal(`${request.decision === 'approve' ? 'Authorized' : 'Denied'} ${entry.resume.label}`, 'decision', scope.spoken, runId, entry.card.project);
  }

  /** A one-line reply that needs no plan (control words, refusals while busy). */
  private quick(request: CommandRequest, intent: Intent, emit: Emit, callsign: string, text: string): void {
    const runId = newRunId();
    const scope = new RunScope(runId, emit, new AbortController().signal, this.deps.gateway, callsign);
    const startedAt = Date.now();
    scope.send({ type: 'run', runId, command: request.text, intent: intent.kind, source: request.source, startedAt });
    scope.say(text);
    scope.send({ type: 'done', runId, ok: true, durationMs: Date.now() - startedAt });
  }

  private async resolveProject(env: RunEnv, explicit: string | undefined, need: 'git' | 'env' | 'tests' | 'patch'): Promise<string> {
    const { portfolio, outbox } = this.deps;
    const fits = (id: string) => {
      const p = portfolio.project(id);
      if (!p) return false;
      if (need === 'env') return Boolean(p.env);
      if (need === 'tests') return Boolean(p.tests);
      if (need === 'patch') return Boolean(outbox.latest(id));
      return true;
    };
    if (explicit) return explicit;
    if (this.lastProject && fits(this.lastProject)) return this.lastProject;
    const snapshot = await portfolio.snapshot();
    const ranked = snapshot.projects.map((p) => p.id).filter((id) => fits(id) && (need !== 'git' || snapshot.projects.find((p) => p.id === id)?.git));
    const chosen = ranked[0] ?? portfolio.projects[0]?.id ?? 'unknown';
    env.scope.step('orchestrator', `No project named — using ${projectName(env, chosen)}`, { detail: 'Most recent project in this conversation, else your most active one' }).done();
    return chosen;
  }

  private async dispatch(env: RunEnv, intent: Intent, via: 'voice' | 'text'): Promise<void> {
    // The project in focus carries over: "status on GoMojo" then "review the changes".
    const track = (id: string) => {
      this.lastProject = id;
      return id;
    };
    switch (intent.kind) {
      case 'diagnostic':
        return runDiagnostic(env);
      case 'brief':
        return brief(env);
      case 'focus':
        return focus(env);
      case 'project_status':
        return projectStatus(env, track(intent.project));
      case 'deadlines':
        return deadlines(env, intent.project);
      case 'services':
        return services(env);
      case 'investing':
        return investing(env);
      case 'sales':
        return sales(env);
      case 'memory_search':
        return recall(env, intent.query);
      case 'remember':
        return remember(env, intent.note, intent.project);
      case 'forget':
        return forget(env, intent.query);
      case 'research':
        return research(env, intent.query, intent.project);
      case 'review_changes':
        return reviewChanges(env, track(await this.resolveProject(env, intent.project, 'git')));
      case 'env_drift':
        return envDrift(env, track(await this.resolveProject(env, intent.project, 'env')));
      case 'run_tests':
        return runTests(env, track(await this.resolveProject(env, intent.project, 'tests')));
      case 'commit_plan':
        return commitPlan(env, track(await this.resolveProject(env, intent.project, 'git')));
      case 'apply_patch':
        return applyPatch(env, track(await this.resolveProject(env, intent.project, 'patch')));
      case 'help':
        return help(env);
      case 'playbook':
        return playbook(env, intent.project);
      case 'counsel':
        return counsel(env, intent.question, intent.project ? track(intent.project) : this.lastProject ?? undefined);
      case 'team_post':
        return teamPost(env, intent.text, intent.teamKind, intent.to, via);
      case 'team_read':
        return teamRead(env, intent.from);
      case 'team_asks':
        return teamAsks(env, intent.of);
      case 'code_activity':
        return codeActivity(env, intent.project ? track(intent.project) : this.lastProject ?? undefined);
      case 'promise':
        return promise(env, intent.text, intent.due, via);
      case 'commitments':
        return listCommitments(env);
      case 'commitment_close': {
        // "I've finished the calendar redesign" that matches nothing open is just news: answer it.
        const closed = await closeCommitment(env, intent.query, intent.status, Boolean(intent.statement));
        if (!closed && intent.statement) return ask(env, intent.statement, this.lastProject ?? undefined);
        return;
      }
      case 'trends':
        return trends(env, intent.project ? track(intent.project) : undefined);
      case 'calendar':
        return calendar(env);
      case 'calendar_add':
        return addToCalendar(env, { title: intent.title, date: intent.date, start: intent.start, end: intent.end, calendar: intent.calendar });
      case 'digest':
        return digestNow(env);
      case 'refresh_dossier':
        return refreshDossier(env, intent.project ? track(intent.project) : this.lastProject ?? undefined);
      case 'prune_memory':
        return pruneMemory(env);
      case 'ask':
        return ask(env, intent.question, this.lastProject ?? undefined);
      case 'off_record':
        return;
      case 'approve':
      case 'deny':
      case 'cancel':
      case 'kill':
        return;
    }
  }

  /** Working memory for the conversation, episodic memory for what AIOS did. */
  private journal(command: string, kind: IntentKind | 'decision', spoken: string[], runId: string, project?: string): void {
    const { memory } = this.deps;
    if (this.offRecord) return;
    const reply = spoken.join(' ').trim();
    // A forget turn repeats what was forgotten, so it is not kept even as conversation.
    if (!reply || kind === 'forget') return;
    const now = Date.now();
    // Each founder's conversation is their own: tagged, and trimmed per speaker.
    const actor = this.deps.actor;
    const speaker = actor?.name ?? 'Owner';
    const tags = ['conversation', kind, ...(actor ? [actorTag(actor.id)] : [])];
    memory.upsert({ id: `wrk_${runId}_${now.toString(36)}`, tier: 'working', text: `${speaker}: ${command}\nJ.A.R.V.I.S.: ${reply}`.slice(0, 2000), tags, createdAt: now });
    const mine = memory.list({ tier: 'working' }).filter((r) => (actor ? r.tags.includes(actorTag(actor.id)) : !r.tags.some((t) => t.startsWith('actor:'))));
    for (const stale of mine.slice(24)) memory.remove(stale.id);
    if (kind !== 'decision' && UNJOURNALED.has(kind)) {
      this.deps.persistMemory();
      return;
    }
    const target = project ?? this.lastProject ?? undefined;
    const stamp = localStamp(new Date(now));
    memory.upsert({
      id: `epi_${runId}_${now.toString(36)}`,
      tier: 'episodic',
      title: `${kind.replace(/_/g, ' ')}${target ? ` · ${projectName(this.deps, target)}` : ''}`,
      text: `${stamp} — ${actor ? `${actor.name}: ` : ''}${command}: ${reply}`.slice(0, 2000),
      tags: [kind, ...(actor ? [actorTag(actor.id)] : [])],
      createdAt: now,
      ...(target ? { project: target } : {}),
    });
    this.deps.persistMemory();
  }
}

async function help(env: RunEnv): Promise<void> {
  const { scope, callsign } = env;
  scope.lobe('orchestrator', 0.8, 'Capabilities');
  const examples = env.hosted ? COMMAND_EXAMPLES.filter((c) => !CHECKOUT_INTENTS.has(c.kind)) : COMMAND_EXAMPLES;
  scope.artifact({ kind: 'checklist', title: 'What you can say', body: examples.map((c) => `“${c.say}” — ${c.hint}`).join('\n') });
  const team = env.config.team;
  const mate = team?.members.find((m) => m.id !== env.actor?.id)?.name;
  const code = env.hosted ? 'tell you what shipped on GitHub' : 'review, plan commits and run tests once you authorize them';
  scope.say(team
    ? `I brief you on ${projectName(env, team.venture)}: sales against the kill criterion, leads and dates; I carry messages and asks${mate ? ` to ${mate}` : ''}, remember what either of you tells me, research your documents, and ${code}, ${callsign}. Everything is in the command palette: Command-K.`
    : `I can brief you, report on sales, run the neural diagnostic, review or plan commits for any project, audit env templates, research your documents, and run tests once you authorize them, ${callsign}. Everything I understand is in the command palette — Command-K.`);
}

async function ask(env: RunEnv, question: string, lastProject?: string): Promise<void> {
  const { scope, callsign, router, portfolio } = env;
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Open question');
  const plan = scope.step('orchestrator', 'Plan: open question', { detail: 'Live state → dossiers → recall → model with lookups' });
  // The ventures the question names get their full dossier; the one in conversation (or the team's one venture) gets it too.
  const active = activeVentures(env);
  const focus = dossiersMentioned(question, (t) => portfolio.findProject(t)?.id, active);
  const sole = soleVenture(env);
  if (!focus.length && (lastProject ?? sole)) focus.push((lastProject ?? sole) as string);
  const { context } = await answerContext(env, question, { focus, dossierChars: focus.length ? 7_000 : 4_000, planId: plan.id, turns: 6 });
  plan.done(focus.length ? `Focus: ${focusLabel(env, focus)}` : 'Compact dossiers');
  const task = question.split(/\s+/).length > 14 || /\b(?:why|how|plan|strategy|compare|should|recommend|explain|summari[sz]e|draft|write|trend|doing|behind|track|pace|week|month)\b/i.test(question) ? 'reason' : 'voice';
  const step = scope.step('orchestrator', 'Compose answer', { detail: task === 'reason' ? 'Reasoning route · may look things up' : 'Voice route · may look things up' });
  const completion = await router.completeWithTools(
    task,
    [
      { role: 'system', content: `${buildSystemPrompt({ ...personaFor(env), tools: true })}\n\n${TOOL_RULES}` },
      { role: 'user', content: `CONTEXT:\n${context}\n\nOWNER: ${question}\n\n${TOOL_NUDGE}` },
    ],
    modelToolset(env),
    { preference: env.route, signal: scope.signal, onToken: (t) => scope.token(t), maxTokens: task === 'reason' ? 700 : 360, maxRounds: task === 'reason' ? 4 : 3, effort: task === 'reason' ? 'medium' : 'low' },
  );
  if (!completion) {
    step.skip(router.lastRoute?.reason ?? 'No model online');
    scope.say(`I don't have a language model online for open questions, ${callsign} — start Ollama or set a cloud key. Meanwhile I can brief you, research your documents, or run the diagnostic.`);
    return;
  }
  step.done(`${completion.route.label}${completion.toolCalls.length ? ` · ${completion.toolCalls.length} lookup${completion.toolCalls.length === 1 ? '' : 's'}` : ''}`);
  scope.model(completion.route);
  scope.cost(completion.usd, completion.inputTokens, completion.outputTokens, completion.route.model, completion.local);
  scope.say(completion.text || `I'm afraid I drew a blank, ${callsign}.`);
  if (completion.text) trackAdvice(env, completion.text, 'ask');
  if (env.route !== 'deterministic') await learn(env, question);
}
