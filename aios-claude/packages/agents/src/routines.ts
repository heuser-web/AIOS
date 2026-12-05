import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { KillSwitch } from '@aios/policies';
import type { Lobe, PushEvent } from './events';

export interface RoutineInterrupt {
  /** Dedupe key: the same key is announced once. */
  key: string;
  text: string;
  severity: 'info' | 'warn' | 'critical';
  lobe?: Lobe;
  /** The same news without firm names, people or meeting titles, for third-party push channels. */
  publicText?: string;
  /** How it travels to a phone: a digest always goes out; an interrupt only when no HUD is open. */
  push?: { kind: 'digest' | 'interrupt'; title?: string; text?: string; publicText?: string };
}

export interface SchedulerOptions {
  /** Called once per newly announced interrupt, with how many HUDs are listening (push notifications live here). */
  deliver?: (item: RoutineInterrupt, listeners: number) => void;
}

export interface RoutineOutcome {
  status: 'ok' | 'warn' | 'error';
  summary: string;
  interrupts?: RoutineInterrupt[];
}

export interface RoutineDefinition {
  id: string;
  title: string;
  description: string;
  lobe: Lobe;
  intervalMs: number;
  initialDelayMs: number;
  run: () => Promise<RoutineOutcome>;
}

export interface RoutineInfo {
  id: string;
  title: string;
  description: string;
  lobe: Lobe;
  intervalMs: number;
  enabled: boolean;
  running: boolean;
  runs: number;
  lastRunAt: number | null;
  lastStatus: 'ok' | 'warn' | 'error' | 'skipped' | null;
  lastSummary: string | null;
  lastDurationMs: number | null;
  nextRunAt: number | null;
}

type Listener = (event: PushEvent) => void;

/**
 * In-process routine scheduler (the brainstem). By default it runs only while at least one HUD
 * is connected; started headless (AIOS_ALWAYS_ON=1) it runs for as long as the server does and
 * hands its interrupts to the push channels. It pauses under the kill switch and turns notable
 * results into proactive interrupts. It is a local scheduler — not Inngest — and says so.
 */
export class RoutineScheduler {
  private readonly listeners = new Set<Listener>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly info = new Map<string, RoutineInfo>();
  private readonly announced: string[] = [];
  private stopTimer: NodeJS.Timeout | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private started = false;
  private keepAlive = false;

  constructor(
    private readonly definitions: RoutineDefinition[],
    private readonly killSwitch: KillSwitch,
    private readonly announcedFile: string | null = null,
    private readonly options: SchedulerOptions = {},
  ) {
    for (const def of definitions) {
      this.info.set(def.id, {
        id: def.id, title: def.title, description: def.description, lobe: def.lobe, intervalMs: def.intervalMs,
        enabled: true, running: false, runs: 0, lastRunAt: null, lastStatus: null, lastSummary: null, lastDurationMs: null, nextRunAt: null,
      });
    }
    if (announcedFile && existsSync(announcedFile)) {
      try {
        const keys = JSON.parse(readFileSync(announcedFile, 'utf8')) as unknown;
        if (Array.isArray(keys)) this.announced.push(...keys.filter((k): k is string => typeof k === 'string').slice(-300));
      } catch {
        // start fresh
      }
    }
    killSwitch.subscribe((state) => this.broadcast({ type: 'kill_switch', engaged: state.engaged, reason: state.reason, at: Date.now() }));
  }

  get subscribers(): number {
    return this.listeners.size;
  }

  /** True when routines run with no HUD open. */
  get headless(): boolean {
    return this.keepAlive;
  }

  /** Runs the routines for as long as the process lives, HUD or not. */
  startHeadless(): void {
    this.keepAlive = true;
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    if (!this.started) this.start();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    if (!this.started) this.start();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && !this.stopTimer && !this.keepAlive) {
        // Grace period so a page reload doesn't restart every routine.
        this.stopTimer = setTimeout(() => this.stop(), 30_000);
        this.stopTimer.unref?.();
      }
    };
  }

  broadcast(event: PushEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // a broken stream must not stop the others
      }
    }
  }

  interrupt(text: string, severity: RoutineInterrupt['severity'] = 'info', lobe?: Lobe): void {
    this.broadcast({ type: 'interrupt', id: `int_${randomUUID().slice(0, 10)}`, text, severity, at: Date.now(), ...(lobe ? { lobe } : {}) });
  }

  list(): RoutineInfo[] {
    return [...this.info.values()].map((i) => ({ ...i }));
  }

  setEnabled(id: string, enabled: boolean): RoutineInfo | null {
    const entry = this.info.get(id);
    const def = this.definitions.find((d) => d.id === id);
    if (!entry || !def) return null;
    entry.enabled = enabled;
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
    entry.nextRunAt = null;
    if (enabled && this.started) this.schedule(def, 1_000);
    return { ...entry };
  }

  async runNow(id: string): Promise<RoutineInfo | null> {
    const def = this.definitions.find((d) => d.id === id);
    if (!def) return null;
    await this.execute(def);
    return { ...(this.info.get(id) as RoutineInfo) };
  }

  private start(): void {
    this.started = true;
    for (const def of this.definitions) if (this.info.get(def.id)?.enabled) this.schedule(def, def.initialDelayMs);
    this.heartbeat = setInterval(() => this.broadcast({ type: 'heartbeat', at: Date.now() }), 20_000);
    this.heartbeat.unref?.();
  }

  /** Stops every timer (tests and shutdown). */
  dispose(): void {
    this.keepAlive = false;
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = null;
    this.stop();
  }

  private stop(): void {
    this.started = false;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    for (const entry of this.info.values()) entry.nextRunAt = null;
  }

  private schedule(def: RoutineDefinition, delay: number): void {
    const entry = this.info.get(def.id);
    if (!entry?.enabled || !this.started) return;
    entry.nextRunAt = Date.now() + delay;
    const timer = setTimeout(() => {
      void this.execute(def).finally(() => this.schedule(def, def.intervalMs));
    }, delay);
    timer.unref?.();
    this.timers.set(def.id, timer);
  }

  private async execute(def: RoutineDefinition): Promise<void> {
    const entry = this.info.get(def.id);
    if (!entry || entry.running) return;
    const at = Date.now();
    if (this.killSwitch.engaged) {
      entry.lastStatus = 'skipped';
      entry.lastSummary = 'Paused by the kill switch';
      entry.lastRunAt = at;
      this.broadcast({ type: 'routine', routine: def.id, title: def.title, status: 'skipped', summary: entry.lastSummary, durationMs: 0, at, lobe: def.lobe });
      return;
    }
    entry.running = true;
    let outcome: RoutineOutcome;
    try {
      outcome = await def.run();
    } catch (error) {
      outcome = { status: 'error', summary: error instanceof Error ? error.message.slice(0, 200) : 'routine failed' };
    } finally {
      entry.running = false;
    }
    const durationMs = Date.now() - at;
    entry.runs += 1;
    entry.lastRunAt = at;
    entry.lastStatus = outcome.status;
    entry.lastSummary = outcome.summary;
    entry.lastDurationMs = durationMs;
    this.broadcast({ type: 'routine', routine: def.id, title: def.title, status: outcome.status, summary: outcome.summary.slice(0, 300), durationMs, at, lobe: def.lobe });
    for (const item of outcome.interrupts ?? []) {
      if (this.announced.includes(item.key)) continue;
      this.announced.push(item.key);
      if (this.announced.length > 300) this.announced.splice(0, this.announced.length - 300);
      this.persistAnnounced();
      this.interrupt(item.text, item.severity, item.lobe);
      try {
        this.options.deliver?.(item, this.listeners.size);
      } catch {
        // a failed push never stops the brainstem
      }
    }
  }

  private persistAnnounced(): void {
    if (!this.announcedFile) return;
    try {
      const temp = `${this.announcedFile}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(this.announced), 'utf8');
      renameSync(temp, this.announcedFile);
    } catch {
      // non-fatal
    }
  }
}
