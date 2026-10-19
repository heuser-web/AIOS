import type { JarvisState } from './store';

/**
 * The cold-boot sequence. One gesture both unlocks audio and ignites the HUD,
 * so the browser's autoplay gate becomes the ignition key. All times are ms
 * after that gesture; the brain, the sound and the overlay read the same clock.
 */
export const BOOT_TIMING = {
  /** The reticle collapses, then the hit: flash, shockwave, sub-bass. */
  hitMs: 1250,
  /** From the hit, particles stream in and the cortex assembles. */
  assembleMs: 2400,
  /** The HUD chrome starts materialising. */
  chromeMs: 2250,
  /** J.A.R.V.I.S. speaks. */
  greetMs: 3400,
  /** Overlay gone, everything interactive. Never earlier than hit + assemble. */
  doneMs: 4300,
} as const;

export type BootPhase = 'gate' | 'ignite' | 'done';

export interface BootState {
  phase: BootPhase;
  /** performance.now() of the igniting gesture. */
  at: number;
}

/** 0 → 1 cortex assembly. Gate = nothing yet; done (or skipped) = fully formed. */
export function bootProgress(boot: BootState, now: number): number {
  if (boot.phase === 'gate') return 0;
  if (boot.phase === 'done') return 1;
  return Math.min(1, Math.max(0, (now - boot.at - BOOT_TIMING.hitMs) / BOOT_TIMING.assembleMs));
}

/** Whether to play the sequence at all: reduced motion, the setting, or `?boot=skip` go straight to the HUD. */
export function shouldBoot(settings: { bootSequence: boolean; reducedMotion: boolean }, search: string): boolean {
  if (!settings.bootSequence || settings.reducedMotion) return false;
  return new URLSearchParams(search).get('boot') !== 'skip';
}

export type CheckState = 'pending' | 'ok' | 'warn' | 'fail';

export interface BootCheck {
  id: string;
  label: string;
  state: CheckState;
  value: string;
}

type CheckSource = Pick<JarvisState, 'connection' | 'status' | 'portfolio' | 'ttsEngines' | 'voices' | 'settings' | 'stt' | 'webgl' | 'recognition'>;

type Result = Pick<BootCheck, 'state' | 'value'>;
const pending = (value: string): Result => ({ state: 'pending', value });
const ok = (value: string): Result => ({ state: 'ok', value });
const warn = (value: string): Result => ({ state: 'warn', value });
const fail = (value: string): Result => ({ state: 'fail', value });

/**
 * The power-on self-test, read from the subsystems as they actually come up.
 * A line stays pending until its check resolves; nothing here is decorative.
 */
export function bootChecks(s: CheckSource): BootCheck[] {
  const status = s.status;
  const records = status ? Object.values(status.memory.counts).reduce((a, b) => a + b, 0) : 0;
  const lead = s.portfolio?.projects.reduce<(typeof s.portfolio.projects)[number] | null>((best, p) => (!best || p.activity.rank < best.activity.rank ? p : best), null) ?? null;
  const gated = status?.tools.filter((t) => t.tier === 'APPROVAL_REQUIRED').length ?? 0;
  const approvals = status?.approvals.length ?? 0;
  return [
    {
      id: 'bus',
      label: 'NEURAL BUS',
      ...(s.connection === 'online' ? ok('EVENT STREAM LINKED') : s.connection === 'offline' ? fail('SERVER UNREACHABLE') : pending('HANDSHAKE')),
    },
    {
      id: 'router',
      label: 'MODEL ROUTER',
      ...(status ? (status.router.defaultRoute.kind === 'deterministic' ? warn : ok)(`${status.router.defaultRoute.kind} · ${status.router.defaultRoute.model}`.toUpperCase()) : pending('RESOLVING')),
    },
    {
      id: 'memory',
      label: 'MEMORY CORTEX',
      ...(status ? ok(`${Object.keys(status.memory.counts).length} TIERS · ${records} RECORDS`) : pending('INDEXING')),
    },
    {
      id: 'portfolio',
      label: 'PORTFOLIO SCAN',
      ...(s.portfolio ? ok(`${s.portfolio.projects.length} PROJECTS${lead ? ` · ${lead.name.toUpperCase()} #1` : ''}`) : pending('RANKING')),
    },
    {
      id: 'voice',
      label: 'VOICE SYNTH',
      ...(s.ttsEngines.elevenlabs ? ok('ELEVENLABS · STREAMING') : s.ttsEngines.mac || s.voices.length ? ok(`${s.settings.voiceName.toUpperCase()} · MACOS`) : pending('PROBING')),
    },
    {
      id: 'stt',
      label: 'SPEECH INPUT',
      ...(s.stt.state === 'ready'
        ? s.stt.capture
          ? ok(`${(s.stt.model ?? 'whisper').split('/').pop()?.toUpperCase()} · ON-DEVICE`)
          : warn(s.recognition ? 'BROWSER RECOGNIZER' : 'NO RAW CAPTURE')
        : s.stt.state === 'error'
          ? warn(s.recognition ? 'BROWSER RECOGNIZER' : 'UNAVAILABLE')
          : pending('LOADING WHISPER')),
    },
    {
      id: 'renderer',
      label: 'RENDERER',
      ...(s.webgl === 'ok' ? ok(s.settings.lowPower ? 'WEBGL2 · LOW POWER' : 'WEBGL2 · BLOOM') : s.webgl === 'fallback' ? warn('2D FALLBACK') : pending('PROBING GPU')),
    },
    {
      id: 'policy',
      label: 'POLICY GATE',
      ...(!status
        ? pending('ARMING')
        : status.killSwitch.engaged
          ? fail('KILL SWITCH ENGAGED')
          : approvals
            ? warn(`${approvals} AWAITING AUTHORIZATION`)
            : ok(`ARMED · ${gated} TOOLS GATED`)),
    },
  ];
}

/** A primitive selector for the checks: Zustand v5 re-renders forever on a fresh array, never on an equal string. */
export function bootChecksKey(s: CheckSource): string {
  return bootChecks(s)
    .map((c) => `${c.state}:${c.value}`)
    .join('|');
}
