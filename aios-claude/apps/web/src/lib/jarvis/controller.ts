import { PushEventSchema, type ApprovalCard, type Artifact, type BrainEvent, type CommandSource, type Lobe, type PushEvent, type Step } from '@aios/agents/events';
import type { TeamKind } from '@aios/agents/team';
import type { PortfolioSnapshot } from '@aios/portfolio/schemas';
import { isApprovalUtterance, isDenialUtterance, normalizeUtterance } from '@aios/agents/intents';
import { AiosApi } from './api';
import { BOOT_TIMING } from './boot';
import { fireBeams, fireLobe, getJarvis, pushRoute, pushToast, setJarvis, updateSettings, upsertTeamMessage, type ListenPhase as JarvisListenPhase, type RunTrace } from './store';
import { RealtimeVoice, TIMING, VoiceEngine, type ListenMode } from './voice-engine';

const MAX_RUNS = 14;
const MAX_LOG_LINES = 500;
/** How long a listening notice ("didn't catch that", a blocked mic) stays up. */
const NOTICE_MS = 6_500;
const LONG_NOTICE_MS = 11_000;

function greeting(callsign: string): string {
  const hour = new Date().getHours();
  const part = hour < 5 ? 'Working late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const team = getJarvis().team;
  if (team) return `${part}, ${callsign}. ${team.name} is online — say “brief me”, or “any messages?”.`;
  return `${part}, ${callsign}. J.A.R.V.I.S. is online — say “brief me”, or run the neural diagnostic.`;
}

/** A message as J.A.R.V.I.S. reads it out when it arrives: "Jansen asks: send the pilot terms." */
function spokenPost(name: string, kind: TeamKind, text: string): string {
  const first = (text.split(/(?<=[.!?])\s+/)[0] ?? text).slice(0, 160);
  return `${name}${kind === 'ask' ? ' asks' : kind === 'decision' ? ' logged a decision' : ' says'}: ${first}`;
}

/**
 * The client half of the neural bus: sends commands, applies validated events to
 * the store (discrete state) and the brain bus (high-frequency state), and speaks.
 */
export class JarvisController {
  readonly api: AiosApi;
  readonly voice: VoiceEngine;
  private events: EventSource | null = null;
  private inflight: AbortController | null = null;
  private pendingLogs = new Map<string, string[]>();
  private logFlush: number | null = null;
  private greeted = false;
  private realtime: RealtimeVoice | null = null;
  private disposed = false;
  private statusTimer: number | null = null;
  private noticeTimer: number | null = null;
  /** When the mic button / Space went down (null when not held). */
  private pressAt: number | null = null;
  /** The last presence push: it can arrive before the board has loaded. */
  private online: string[] | null = null;

  constructor(token: string, hosted = false) {
    this.api = new AiosApi(token, hosted);
    this.voice = new VoiceEngine(
      this.api,
      {
        onInterim: (text, mode) => {
          const state = getJarvis();
          setJarvis({ liveTranscript: text, ...(mode === 'continuous' ? { voiceState: text ? 'LISTENING' : state.voiceState === 'LISTENING' ? 'IDLE' : state.voiceState } : {}) });
        },
        onFinal: (text, mode) => this.handleUtterance(text, mode),
        onListening: (listening) => setJarvis((s) => ({ voiceState: listening ? 'LISTENING' : s.voiceState === 'LISTENING' ? 'IDLE' : s.voiceState })),
        onPhase: (phase, detail) => this.setListen(phase, detail.mode, detail.engine, detail.message ?? null),
        onWake: (armed, engine, failure) => {
          setJarvis({ wake: { armed, engine } });
          if (failure) {
            updateSettings({ continuous: false });
            this.setListen('notice', null, engine, failure);
          }
        },
        onSpeaking: (speaking) => setJarvis((s) => ({ voiceState: speaking ? 'SPEAKING' : s.voiceState === 'SPEAKING' ? 'IDLE' : s.voiceState })),
        onError: (message, kind) => pushToast({ text: message, severity: kind === 'tts' ? 'info' : 'warn' }),
        onMic: (state) => setJarvis({ mic: state }),
        onLocalFailed: (message) => setJarvis((s) => ({ stt: { ...s.stt, state: 'error', error: message } })),
      },
      () => getJarvis().settings,
      () => getJarvis().ttsEngines,
      () => {
        const stt = getJarvis().stt;
        return { ok: stt.state !== 'error', reason: stt.error };
      },
    );
  }

  /** Listening status for the pill above the dock. Notices clear themselves. */
  private setListen(phase: JarvisListenPhase, mode: 'ptt' | 'tap' | null, engine: 'local' | 'browser' | null, message: string | null): void {
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.noticeTimer = null;
    const at = Date.now();
    setJarvis((s) => ({
      listen: { phase, mode, engine, message, at },
      // The brain thinks while Whisper transcribes.
      voiceState: phase === 'transcribing' ? 'THINKING' : s.voiceState === 'THINKING' && phase !== 'listening' && phase !== 'starting' ? 'IDLE' : s.voiceState,
    }));
    if (phase === 'notice') {
      this.noticeTimer = window.setTimeout(() => {
        if (getJarvis().listen.at === at) setJarvis((s) => ({ listen: { ...s.listen, phase: 'idle', message: null } }));
      }, (message?.length ?? 0) > 90 ? LONG_NOTICE_MS : NOTICE_MS);
    }
  }

  async start(): Promise<void> {
    const support = VoiceEngine.support();
    setJarvis((s) => ({
      recognition: support.recognition,
      stt: { ...s.stt, capture: support.capture },
      ttsEngines: { ...s.ttsEngines, browser: support.synthesis },
      mic: support.microphone ? 'unknown' : 'unsupported',
    }));
    this.connectEvents();
    await Promise.allSettled([this.refreshStatus(), this.refreshPortfolio(), this.refreshTeam(), this.loadTts(), this.loadStt()]);
    this.statusTimer = window.setInterval(() => void this.refreshStatus(), 20_000);
  }

  /** Asks for the local Whisper status, which also loads the model, and follows it to ready. */
  private async loadStt(): Promise<void> {
    for (let attempt = 0; attempt < 10 && !this.disposed; attempt += 1) {
      try {
        const status = await this.api.sttStatus();
        setJarvis((s) => ({ stt: { ...s.stt, state: status.state, model: status.model, error: status.error ?? null } }));
        if (status.state === 'ready' || status.state === 'error') return;
      } catch (error) {
        setJarvis((s) => ({ stt: { ...s.stt, state: 'error', error: error instanceof Error ? error.message : 'transcription route unreachable' } }));
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 1_500));
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.events?.close();
    this.inflight?.abort();
    this.realtime?.disconnect();
    this.voice.dispose();
    if (this.statusTimer) window.clearInterval(this.statusTimer);
  }

  private async loadTts(): Promise<void> {
    try {
      const info = await this.api.ttsInfo();
      setJarvis((s) => ({ ttsEngines: { ...s.ttsEngines, mac: info.engines.mac, elevenlabs: info.engines.elevenlabs }, voices: info.voices }));
    } catch {
      // browser voice remains available
    }
  }

  async refreshStatus(): Promise<void> {
    try {
      const status = await this.api.status();
      const state = getJarvis();
      // Presence that lapses (a linked Mac going quiet) arrives with status, not as a push.
      if (status.team && state.team && status.team.online.join() !== state.team.online.join()) this.online = status.team.online;
      setJarvis({
        ...(status.team && state.team ? { team: { ...state.team, online: status.team.online } } : {}),
        status,
        killSwitch: { engaged: status.killSwitch.engaged, reason: status.killSwitch.reason },
        modelRoute: state.modelRoute ?? status.router.defaultRoute,
        pendingApprovals: liveApprovals(status.approvals),
      });
    } catch {
      setJarvis({ connection: 'offline' });
    }
  }

  /** The founders' board. Without a team the Team tab disappears and Apps leads. */
  async refreshTeam(): Promise<void> {
    try {
      const loaded = await this.api.team();
      const team = loaded && this.online ? { ...loaded, online: this.online } : loaded;
      setJarvis((s) => ({ team, ...(team ? {} : s.leftTab === 'team' ? { leftTab: 'apps' } : {}) }));
    } catch {
      // keep the previous board
    }
  }

  async postTeam(text: string, kind: TeamKind, to?: string, replyTo?: string): Promise<boolean> {
    try {
      upsertTeamMessage(await this.api.teamPost(text, kind, to, replyTo));
      return true;
    } catch (error) {
      pushToast({ text: error instanceof Error ? error.message : 'Not posted', severity: 'warn' });
      return false;
    }
  }

  async setAskDone(id: string, done: boolean): Promise<void> {
    try {
      upsertTeamMessage(await this.api.teamDone(id, done));
    } catch (error) {
      pushToast({ text: error instanceof Error ? error.message : 'Could not update the ask', severity: 'warn' });
    }
  }

  /** Called while the board is on screen: everything shown counts as read. */
  async markTeamRead(): Promise<void> {
    const team = getJarvis().team;
    const last = team?.messages[team.messages.length - 1];
    if (!team || !last || last.at <= team.lastRead) return;
    try {
      const at = await this.api.teamRead(last.at);
      setJarvis((s) => (s.team ? { team: { ...s.team, lastRead: Math.max(s.team.lastRead, at) } } : {}));
    } catch {
      // A failed acknowledgment stays unread and can be retried.
    }
  }

  async signOut(): Promise<void> {
    try {
      await this.api.logout();
      this.dispose();
      window.location.assign('/login');
    } catch {
      pushToast({ text: 'Could not sign out. Check your connection and try again.', severity: 'warn' });
    }
  }

  async refreshPortfolio(force = false): Promise<void> {
    try {
      const portfolio = await this.api.portfolio(force);
      // Until the first run produces telemetry, the panel shows today's live signals.
      setJarvis((s) => ({ portfolio, ...(s.artifacts.length === 0 ? { artifacts: [overviewArtifact(portfolio)], activeArtifactId: 'art_overview' } : {}) }));
    } catch {
      // keep the previous snapshot
    }
  }

  /**
   * First user gesture: unlock audio and greet once (not when that gesture is you starting to talk).
   * While the boot sequence runs, the greeting waits for it to land.
   */
  unlockAudio(greet = true): void {
    const running = this.voice.unlock();
    if (!getJarvis().audioUnlocked) setJarvis({ audioUnlocked: true });
    if (!greet) this.greeted = true;
    if (running && getJarvis().boot.phase === 'done') this.greet();
  }

  /** The boot gesture: unlocks audio and fires the ignition sound. */
  ignite(): void {
    this.unlockAudio(true);
    this.voice.ignition(BOOT_TIMING.hitMs / 1000);
  }

  /** Speaks the greeting once — unless you already started talking. */
  greet(): void {
    if (this.greeted || !this.voice.unlock()) return;
    this.greeted = true;
    // You got there first during the boot: a command or a reply is already under way.
    const state = getJarvis();
    if (state.voiceState !== 'IDLE' || state.runtimeState !== 'IDLE') return;
    const text = greeting(getJarvis().settings.callsign);
    setJarvis({ replyText: text, replyRunId: null });
    void this.voice.speak(text);
    void this.api.warm();
  }

  // ── Talking ─────────────────────────────────────────────────────────────
  /**
   * Mic button or Space went down. Hold to talk (release sends), or tap for
   * hands-free (J.A.R.V.I.S. stops listening when you pause). Pressing while a
   * hands-free turn is listening ends it.
   */
  talkPress(): void {
    this.unlockAudio(false);
    const mode = this.voice.utteranceMode;
    if (mode === 'tap') {
      this.pressAt = null;
      this.voice.finishListening();
      return;
    }
    if (mode === 'ptt') return;
    this.pressAt = performance.now();
    void this.voice.startListening('ptt');
  }

  talkRelease(): void {
    if (this.pressAt === null) return;
    const held = performance.now() - this.pressAt;
    this.pressAt = null;
    if (held < TIMING.tapMs) this.voice.convertToTap();
    else this.voice.finishListening();
  }

  /** Keyboard activation of the mic button: start or finish a hands-free turn. */
  talkToggle(): void {
    this.unlockAudio(false);
    if (this.voice.utteranceMode) this.voice.finishListening();
    else void this.voice.startListening('tap');
  }

  cancelListening(): void {
    this.pressAt = null;
    this.voice.cancelListening();
  }

  setMicDevice(deviceId: string): void {
    updateSettings({ micDeviceId: deviceId });
    this.voice.resetMic();
  }

  // ── Commands ────────────────────────────────────────────────────────────
  async submit(text: string, source: CommandSource = 'text'): Promise<void> {
    const command = text.trim();
    if (!command) return;
    this.unlockAudio();
    const s = getJarvis();
    setJarvis({ liveTranscript: source === 'voice' ? command : '', replyText: '', voiceState: s.voiceState === 'LISTENING' ? 'IDLE' : s.voiceState });
    this.voice.chime('ack');
    const controller = new AbortController();
    this.inflight = controller;
    try {
      await this.api.command({ text: command, source, callsign: s.settings.callsign, route: s.settings.route }, (event) => this.apply(event), controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        pushToast({ text: error instanceof Error ? error.message : 'Command failed', severity: 'warn' });
        setJarvis({ runtimeState: 'IDLE' });
      }
    } finally {
      if (this.inflight === controller) this.inflight = null;
    }
  }

  async decide(card: ApprovalCard, decision: 'approve' | 'deny', source: 'voice' | 'click'): Promise<void> {
    this.unlockAudio();
    const s = getJarvis();
    setJarvis({ pendingApprovals: s.pendingApprovals.filter((a) => a.id !== card.id), focusedApprovalId: null });
    const controller = new AbortController();
    this.inflight = controller;
    try {
      await this.api.decide({ approvalId: card.id, argsHash: card.argsHash, decision, source, callsign: s.settings.callsign }, (event) => this.apply(event), controller.signal);
    } catch (error) {
      pushToast({ text: error instanceof Error ? error.message : 'Decision failed', severity: 'warn' });
    } finally {
      if (this.inflight === controller) this.inflight = null;
      void this.refreshStatus();
    }
  }

  async cancel(): Promise<void> {
    this.voice.stopSpeaking();
    await this.api.cancel().catch(() => false);
  }

  async setKillSwitch(engaged: boolean): Promise<void> {
    setJarvis({ killSwitch: { engaged, reason: engaged ? 'Engaged from the HUD' : null } });
    if (engaged) {
      this.voice.stopSpeaking();
      this.voice.chime('error');
    }
    try {
      await this.api.kill(engaged);
    } finally {
      await this.refreshStatus();
    }
  }

  /** Voice: approvals and denials resolve the focused card; everything else is a command. */
  private handleUtterance(text: string, mode: ListenMode): void {
    const { wake, text: rest } = normalizeUtterance(text);
    if (mode === 'continuous' && !wake) return; // ambient speech without "Jarvis" is ignored
    if (!rest && mode === 'continuous') {
      // Just "Jarvis": open a hands-free turn for the command itself.
      this.voice.chime('ack');
      void this.voice.startListening('tap');
      return;
    }
    const state = getJarvis();
    const focused = state.pendingApprovals.find((a) => a.id === state.focusedApprovalId) ?? state.pendingApprovals[0];
    if (focused && isApprovalUtterance(text)) {
      void this.decide(focused, 'approve', 'voice');
      return;
    }
    if (focused && isDenialUtterance(text)) {
      void this.decide(focused, 'deny', 'voice');
      return;
    }
    void this.submit(text, 'voice');
  }

  // ── Event application ───────────────────────────────────────────────────
  apply(event: BrainEvent): void {
    switch (event.type) {
      case 'run': {
        const trace: RunTrace = { runId: event.runId, command: event.command, intent: event.intent, source: event.source, startedAt: event.startedAt, steps: [], logs: {} };
        setJarvis((s) => ({ runs: [trace, ...s.runs.filter((r) => r.runId !== event.runId)].slice(0, MAX_RUNS), currentRunId: event.runId, runtimeState: 'THINKING', replyText: '', replyRunId: event.runId, leftTab: s.leftTab === 'apps' || s.leftTab === 'skills' ? 'trace' : s.leftTab }));
        fireLobe('orchestrator', 1);
        break;
      }
      case 'phase':
        setJarvis({ runtimeState: event.phase === 'IDLE' ? 'IDLE' : event.phase });
        break;
      case 'lobe':
        fireLobe(event.lobe, event.intensity);
        setJarvis((s) => ({ activeLobes: { ...s.activeLobes, [event.lobe]: Date.now() } }));
        break;
      case 'route':
        pushRoute(event.from, event.to);
        fireLobe(event.to, 0.9);
        break;
      case 'step':
        this.applyStep(event.step);
        break;
      case 'log':
        this.queueLog(event.runId, event.stepId, event.line);
        break;
      case 'memory':
        setJarvis({ memoryHits: { runId: event.runId, query: event.query, embedder: event.embedder, hits: event.hits, at: Date.now() } });
        fireBeams(event.hits.map((h) => h.id));
        fireLobe('memory', 1);
        break;
      case 'artifact':
        setJarvis((s) => ({ artifacts: [event.artifact, ...s.artifacts.filter((a) => a.id !== event.artifact.id)].slice(0, 30), activeArtifactId: event.artifact.id }));
        break;
      case 'approval':
        setJarvis((s) => ({ pendingApprovals: liveApprovals([...s.pendingApprovals, event.approval]), focusedApprovalId: event.approval.id }));
        this.voice.chime('approval');
        break;
      case 'approval_resolved':
        setJarvis((s) => ({ pendingApprovals: s.pendingApprovals.filter((a) => a.id !== event.approvalId), focusedApprovalId: s.focusedApprovalId === event.approvalId ? null : s.focusedApprovalId }));
        break;
      case 'token':
        setJarvis((s) => ({ replyText: s.replyRunId === event.runId ? s.replyText + event.text : event.text, replyRunId: event.runId }));
        break;
      case 'say':
        setJarvis({ replyText: event.text, replyRunId: event.runId });
        void this.voice.speak(event.text);
        break;
      case 'model':
        setJarvis({ modelRoute: event.route });
        break;
      case 'cost':
        setJarvis((s) => ({
          session: {
            usd: s.session.usd + event.usd,
            calls: s.session.calls + 1,
            localTokens: s.session.localTokens + (event.local ? event.inputTokens + event.outputTokens : 0),
            cloudTokens: s.session.cloudTokens + (event.local ? 0 : event.inputTokens + event.outputTokens),
          },
        }));
        break;
      case 'error':
        pushToast({ text: event.message, severity: event.recoverable ? 'warn' : 'critical' });
        break;
      case 'done':
        this.flushLogs();
        setJarvis((s) => ({
          runs: s.runs.map((r) => (r.runId === event.runId ? { ...r, endedAt: Date.now(), ok: event.ok, awaiting: event.awaiting === 'approval' } : r)),
          runtimeState: 'IDLE',
        }));
        if (event.awaiting !== 'approval') void this.refreshPortfolio();
        break;
    }
  }

  private applyStep(step: Step): void {
    setJarvis((s) => {
      const runs = s.runs.map((run) => {
        if (run.runId !== step.runId) return run;
        const index = run.steps.findIndex((existing) => existing.id === step.id);
        const steps = index >= 0 ? run.steps.map((existing, i) => (i === index ? step : existing)) : [...run.steps, step];
        return { ...run, steps };
      });
      const running: Record<Lobe, number> = { orchestrator: 0, coding: 0, research: 0, memory: 0, operations: 0 };
      const current = runs.find((r) => r.runId === step.runId);
      for (const st of current?.steps ?? []) if (st.status === 'running') running[st.lobe] += 1;
      return { runs, runningLobes: running, ...(step.status === 'running' && s.runtimeState === 'THINKING' && step.lobe !== 'orchestrator' ? { runtimeState: 'EXECUTING' as const } : {}) };
    });
    if (step.status === 'running') fireLobe(step.lobe, 0.85);
  }

  private queueLog(runId: string, stepId: string, line: string): void {
    const key = `${runId}\u0000${stepId}`;
    const list = this.pendingLogs.get(key) ?? [];
    list.push(line);
    this.pendingLogs.set(key, list);
    if (this.logFlush === null) this.logFlush = window.setTimeout(() => this.flushLogs(), 120);
  }

  /** Test output arrives line by line; it is applied to React in small batches. */
  private flushLogs(): void {
    if (this.logFlush !== null) window.clearTimeout(this.logFlush);
    this.logFlush = null;
    if (this.pendingLogs.size === 0) return;
    const batch = this.pendingLogs;
    this.pendingLogs = new Map();
    setJarvis((s) => ({
      runs: s.runs.map((run) => {
        let logs = run.logs;
        for (const [key, lines] of batch) {
          const [runId, stepId] = key.split('\u0000') as [string, string];
          if (runId !== run.runId) continue;
          logs = { ...logs, [stepId]: [...(logs[stepId] ?? []), ...lines].slice(-MAX_LOG_LINES) };
        }
        return logs === run.logs ? run : { ...run, logs };
      }),
    }));
  }

  // ── Server push ─────────────────────────────────────────────────────────
  private connectEvents(): void {
    if (this.disposed || typeof EventSource === 'undefined') return;
    this.events?.close();
    const source = new EventSource(this.api.eventsUrl());
    this.events = source;
    source.onopen = () => setJarvis({ connection: 'online' });
    source.onerror = () => setJarvis({ connection: source.readyState === EventSource.CLOSED ? 'offline' : 'connecting' });
    source.onmessage = (message) => {
      let raw: unknown;
      try {
        raw = JSON.parse(String(message.data));
      } catch {
        return;
      }
      const parsed = PushEventSchema.safeParse(raw);
      if (parsed.success) this.applyPush(parsed.data);
    };
  }

  private applyPush(event: PushEvent): void {
    switch (event.type) {
      case 'hello': {
        const previous = getJarvis().bootId;
        setJarvis({ connection: 'online', bootId: event.bootId });
        if (previous && previous !== event.bootId) {
          // The server restarted: approvals from the old process are void.
          setJarvis({ pendingApprovals: [], focusedApprovalId: null });
          pushToast({ text: 'AIOS server restarted — earlier approval cards were voided.', severity: 'info' });
        }
        void this.refreshStatus();
        break;
      }
      case 'routine':
        fireLobe(event.lobe, event.status === 'ok' ? 0.55 : 0.85);
        if (event.lobe !== 'operations') fireLobe('operations', 0.5);
        setJarvis((s) => ({ routineFeed: [event, ...s.routineFeed].slice(0, 40) }));
        if (event.routine === 'repo-watch') void this.refreshPortfolio();
        break;
      case 'interrupt': {
        if (event.lobe) fireLobe(event.lobe, 1);
        pushToast({ id: event.id, text: event.text, severity: event.severity, ...(event.lobe ? { lobe: event.lobe } : {}) });
        const settings = getJarvis().settings;
        this.voice.chime('interrupt');
        if (settings.proactiveVoice && settings.voiceOutput && !this.voice.isSpeaking && !this.voice.utteranceMode) void this.voice.speak(event.text);
        break;
      }
      case 'kill_switch':
        setJarvis({ killSwitch: { engaged: event.engaged, reason: event.reason } });
        if (event.engaged) {
          this.voice.stopSpeaking();
          setJarvis({ pendingApprovals: [], focusedApprovalId: null, runtimeState: 'IDLE' });
        }
        break;
      case 'approvals':
        setJarvis((s) => ({ pendingApprovals: liveApprovals(event.pending) }));
        break;
      case 'team': {
        upsertTeamMessage(event.message);
        const team = getJarvis().team;
        if (event.change !== 'posted' || !team || event.message.from === team.me) break;
        // A co-founder's post reaches you like any proactive interrupt: a chime, a toast, and J.A.R.V.I.S. reading it.
        const name = team.members.find((m) => m.id === event.message.from)?.name ?? event.message.from;
        const text = spokenPost(name, event.message.kind, event.message.text);
        fireLobe('operations', 1);
        pushToast({ id: event.message.id, text, severity: event.message.kind === 'ask' ? 'warn' : 'info', lobe: 'operations' });
        const settings = getJarvis().settings;
        this.voice.chime('interrupt');
        if (settings.proactiveVoice && settings.voiceOutput && !this.voice.isSpeaking && !this.voice.utteranceMode) void this.voice.speak(text);
        break;
      }
      case 'presence':
        this.online = event.online;
        setJarvis((s) => (s.team ? { team: { ...s.team, online: event.online } } : {}));
        break;
      case 'heartbeat':
        break;
    }
  }

  // ── Optional realtime voice ─────────────────────────────────────────────
  async toggleRealtime(on: boolean): Promise<void> {
    if (!on) {
      this.realtime?.disconnect();
      this.realtime = null;
      this.voice.pinMic(false);
      return;
    }
    if (!(await this.voice.enableMic()) || !this.voice.microphoneStream) {
      pushToast({ text: 'Realtime voice needs the microphone.', severity: 'warn' });
      return;
    }
    this.voice.pinMic(true);
    this.unlockAudio();
    const realtime = new RealtimeVoice(
      this.api,
      {
        onStatus: (status, detail) => pushToast({ text: `Realtime voice: ${status}${detail ? ` — ${detail}` : ''}`, severity: status === 'error' ? 'warn' : 'info' }),
        onTranscript: (text) => setJarvis({ liveTranscript: text }),
        onCommand: async (text) => {
          let said = '';
          const s = getJarvis();
          await this.api.command({ text, source: 'voice', callsign: s.settings.callsign, route: s.settings.route }, (event) => {
            if (event.type === 'say') said = said ? `${said} ${event.text}` : event.text;
            if (event.type !== 'say') this.apply(event);
            else setJarvis({ replyText: event.text, replyRunId: event.runId });
          });
          return said || 'Done.';
        },
      },
      () => this.voice.audioContext,
    );
    realtime.restoreTap = () => this.voice.restoreVoiceTap();
    this.realtime = realtime;
    await realtime.connect(this.voice.microphoneStream);
  }
}

function overviewArtifact(portfolio: PortfolioSnapshot): Artifact {
  const rows = [
    ...portfolio.deadlines.filter((d) => d.daysLeft >= 0).map((d) => `Deadline\t${d.label.replace(/\s*\(.*\)/, '')} · ${d.projectName}\t${d.daysLeft} days\t${d.date}${d.approximate ? ' (approx.)' : ''}`),
    ...portfolio.services.map((s) => `Service\t${s.name}\t${s.ok ? 'up' : s.alertOnDown ? 'DOWN' : 'idle'}\t${s.ok ? `${s.latencyMs} ms${s.detail ? ` · ${s.detail}` : ''}` : (s.detail ?? '')}`),
    ...portfolio.projects.slice(0, 3).map((p) => `Focus\t#${p.activity.rank} ${p.name}\t${p.git ? `${p.git.dirty} uncommitted` : 'no git'}\t${p.activity.claudeSessions} Claude sessions`),
  ];
  return {
    id: 'art_overview',
    runId: 'overview',
    kind: 'table',
    title: 'Today — live from your planning files, services and repos',
    body: ['Signal\tItem\tStatus\tDetail', ...rows].join('\n'),
    createdAt: portfolio.generatedAt,
  };
}

/** De-duplicated, unexpired approval cards in creation order. */
function liveApprovals(cards: ApprovalCard[]): ApprovalCard[] {
  const now = Date.now();
  const byId = new Map<string, ApprovalCard>();
  for (const card of cards) if (card.expiresAt > now) byId.set(card.id, card);
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
}
