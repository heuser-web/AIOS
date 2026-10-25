import { create } from 'zustand';
import { LOBES, type ApprovalCard, type Artifact, type Lobe, type MemoryHitData, type ModelRoute, type RoutePreference, type Step, type SystemState } from '@aios/agents/events';
import type { SystemStatus } from '@aios/agents/status';
import { unreadFor, type TeamMessage, type TeamState } from '@aios/agents/team';
import type { MemoryTier } from '@aios/memory/types';
import type { PortfolioSnapshot } from '@aios/portfolio/schemas';
import { shouldBoot, type BootState } from './boot';

export type VoiceState = 'IDLE' | 'LISTENING' | 'THINKING' | 'SPEAKING';
export type RuntimeState = 'IDLE' | 'THINKING' | 'EXECUTING';
/** What is actually driving the audio uniforms — shown on the waveform so it never lies. */
export type AudioSource = 'none' | 'mic' | 'voice' | 'envelope' | 'realtime' | 'chime' | 'ignition';
export type LeftTab = 'team' | 'trace' | 'apps' | 'routines' | 'memory' | 'skills';
export type TtsEngine = 'auto' | 'mac' | 'browser' | 'elevenlabs';
/** Speech recognition: local Whisper on this Mac, or the browser's recognizer (Apple in Safari, Google in Chrome). */
export type SttChoice = 'auto' | 'local' | 'browser';
export type ListenEngine = 'local' | 'browser';
export type ListenPhase = 'idle' | 'starting' | 'listening' | 'transcribing' | 'notice';

export interface ListenStatus {
  phase: ListenPhase;
  /** ptt = held (release to send); tap = hands-free (stops when you pause). */
  mode: 'ptt' | 'tap' | null;
  engine: ListenEngine | null;
  message: string | null;
  at: number;
}

export interface RunTrace {
  runId: string;
  command: string;
  intent: string;
  source: string;
  startedAt: number;
  endedAt?: number;
  ok?: boolean;
  awaiting?: boolean;
  steps: Step[];
  logs: Record<string, string[]>;
}

export interface Toast {
  id: string;
  text: string;
  severity: 'info' | 'warn' | 'critical';
  at: number;
  lobe?: Lobe;
}

export interface RoutineBeat {
  routine: string;
  title: string;
  status: 'ok' | 'warn' | 'error' | 'skipped';
  summary: string;
  durationMs: number;
  at: number;
  lobe: Lobe;
}

export interface Settings {
  callsign: string;
  voiceOutput: boolean;
  voiceName: string;
  rate: number;
  engine: TtsEngine;
  sttEngine: SttChoice;
  /** Empty = the system default input. */
  micDeviceId: string;
  continuous: boolean;
  proactiveVoice: boolean;
  route: RoutePreference;
  reducedMotion: boolean;
  lowPower: boolean;
  /** Play the cold-boot ignition on load (skipped under reduced motion). */
  bootSequence: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  callsign: 'Boss',
  voiceOutput: true,
  voiceName: 'Daniel',
  rate: 185,
  engine: 'auto',
  sttEngine: 'auto',
  micDeviceId: '',
  continuous: false,
  proactiveVoice: true,
  route: 'auto',
  reducedMotion: false,
  lowPower: false,
  bootSequence: true,
};

const zeroLobes = (): Record<Lobe, number> => Object.fromEntries(LOBES.map((l) => [l, 0])) as Record<Lobe, number>;

export interface JarvisState {
  voiceState: VoiceState;
  runtimeState: RuntimeState;
  liveTranscript: string;
  replyText: string;
  replyRunId: string | null;
  activeLobes: Record<Lobe, number>;
  runningLobes: Record<Lobe, number>;
  selectedLobe: Lobe | null;
  hoveredLobe: Lobe | null;
  selectedMemory: { id: string; tier: MemoryTier } | null;
  /** The project the HUD is oriented around (digits 1–8 toggle it); scopes the playbook and highlights its rows. */
  focusedProjectId: string | null;
  runs: RunTrace[];
  currentRunId: string | null;
  memoryHits: { runId: string; query: string; embedder: string; hits: MemoryHitData[]; at: number } | null;
  artifacts: Artifact[];
  activeArtifactId: string | null;
  pendingApprovals: ApprovalCard[];
  focusedApprovalId: string | null;
  modelRoute: ModelRoute | null;
  session: { usd: number; localTokens: number; cloudTokens: number; calls: number };
  status: SystemStatus | null;
  portfolio: PortfolioSnapshot | null;
  toasts: Toast[];
  routineFeed: RoutineBeat[];
  killSwitch: { engaged: boolean; reason: string | null };
  connection: 'connecting' | 'online' | 'offline';
  bootId: string | null;
  mic: 'unknown' | 'granted' | 'denied' | 'unsupported';
  recognition: boolean;
  /** Local Whisper: `capture` = this browser can record raw PCM; `state` = the server model. */
  stt: { capture: boolean; state: 'unknown' | 'idle' | 'loading' | 'ready' | 'error'; model: string | null; error: string | null };
  listen: ListenStatus;
  wake: { armed: boolean; engine: ListenEngine | null };
  ttsEngines: { mac: boolean; elevenlabs: boolean; browser: boolean };
  voices: Array<{ name: string; locale: string }>;
  audioSource: AudioSource;
  audioUnlocked: boolean;
  mode: 'hud' | 'workbench';
  leftTab: LeftTab;
  /** The founders' board (null on a single-owner AIOS). */
  team: TeamState | null;
  /** Served by the hosted HQ: no checkout, sign-in, browser speech. */
  hosted: boolean;
  paletteOpen: boolean;
  settingsOpen: boolean;
  shortcutsOpen: boolean;
  webgl: 'checking' | 'ok' | 'fallback';
  /** Starts at the gate so the server render never flashes the HUD before the sequence. */
  boot: BootState;
  settings: Settings;
  /**
   * Live FFT bins (0..1). A stable buffer the audio engine mutates in place every
   * frame — it never goes through set(), so audio can never cause a React render.
   */
  audioFrequencyData: Float32Array;
}

export const useJarvisStore = create<JarvisState>(() => ({
  voiceState: 'IDLE',
  runtimeState: 'IDLE',
  liveTranscript: '',
  replyText: '',
  replyRunId: null,
  activeLobes: zeroLobes(),
  runningLobes: zeroLobes(),
  selectedLobe: null,
  hoveredLobe: null,
  selectedMemory: null,
  focusedProjectId: null,
  runs: [],
  currentRunId: null,
  memoryHits: null,
  artifacts: [],
  activeArtifactId: null,
  pendingApprovals: [],
  focusedApprovalId: null,
  modelRoute: null,
  session: { usd: 0, localTokens: 0, cloudTokens: 0, calls: 0 },
  status: null,
  portfolio: null,
  toasts: [],
  routineFeed: [],
  killSwitch: { engaged: false, reason: null },
  connection: 'connecting',
  bootId: null,
  mic: 'unknown',
  recognition: false,
  stt: { capture: false, state: 'unknown', model: null, error: null },
  listen: { phase: 'idle', mode: null, engine: null, message: null, at: 0 },
  wake: { armed: false, engine: null },
  ttsEngines: { mac: false, elevenlabs: false, browser: false },
  voices: [],
  audioSource: 'none',
  audioUnlocked: false,
  mode: 'hud',
  leftTab: 'team',
  team: null,
  hosted: false,
  paletteOpen: false,
  settingsOpen: false,
  shortcutsOpen: false,
  webgl: 'checking',
  boot: { phase: 'gate', at: 0 },
  settings: DEFAULT_SETTINGS,
  audioFrequencyData: new Float32Array(64),
}));

/** Stable fallback for selectors: Zustand v5 re-renders forever if a selector returns a fresh [] each call. */
export const EMPTY: never[] = [];

export const setJarvis = useJarvisStore.setState;
export const getJarvis = useJarvisStore.getState;

/** Approval lock overrides everything visually; listening and speaking show through it. */
export function deriveSystemState(state: Pick<JarvisState, 'pendingApprovals' | 'voiceState' | 'runtimeState'>): SystemState {
  if (state.voiceState === 'LISTENING') return 'LISTENING';
  if (state.voiceState === 'SPEAKING') return 'SPEAKING';
  if (state.pendingApprovals.length > 0) return 'APPROVAL_LOCK';
  if (state.runtimeState === 'EXECUTING') return 'EXECUTING';
  if (state.runtimeState === 'THINKING' || state.voiceState === 'THINKING') return 'THINKING';
  return 'IDLE';
}

export const useSystemState = () => useJarvisStore(deriveSystemState);
export const useApprovalLock = () => useJarvisStore((s) => s.pendingApprovals.length > 0);

/** True when some recognizer can run here: local Whisper (raw capture + model not failed) or the browser's. */
export function canListen(state: Pick<JarvisState, 'stt' | 'recognition'>): boolean {
  return (state.stt.capture && state.stt.state !== 'error') || state.recognition;
}

/**
 * High-frequency neural bus. Written by events and the audio engine, read inside
 * useFrame. Plain mutable data: touching it never schedules a React render.
 */
export const brainBus = {
  fire: Object.fromEntries(LOBES.map((l) => [l, -1e9])) as Record<Lobe, number>,
  intensity: Object.fromEntries(LOBES.map((l) => [l, 0])) as Record<Lobe, number>,
  routes: [] as Array<{ from: Lobe; to: Lobe; at: number }>,
  beams: { at: -1e9, ids: [] as string[] },
  audio: { bass: 0, treble: 0, level: 0, source: 'none' as AudioSource },
  /** Exposed for verification: how many frames the brain has rendered. */
  frames: 0,
};

export function fireLobe(lobe: Lobe, intensity = 1): void {
  brainBus.fire[lobe] = performance.now();
  brainBus.intensity[lobe] = Math.max(0.2, Math.min(1, intensity));
}

export function pushRoute(from: Lobe, to: Lobe): void {
  if (from === to) return;
  brainBus.routes.push({ from, to, at: performance.now() });
  if (brainBus.routes.length > 32) brainBus.routes.splice(0, brainBus.routes.length - 32);
}

export function fireBeams(ids: string[]): void {
  brainBus.beams = { at: performance.now(), ids: ids.slice(0, 12) };
}

let settingsScope = 'aios';
const preferenceKey = (kind: string) => `${settingsScope}.${kind}`;

export function updateSettings(patch: Partial<Settings>): void {
  setJarvis((s) => ({ settings: { ...s.settings, ...patch } }));
  try {
    localStorage.setItem(preferenceKey('settings'), JSON.stringify({ ...getJarvis().settings }));
  } catch {
    // private windows and blocked storage keep the defaults
  }
}

export function loadSettings(defaultCallsign: string, memberId?: string): void {
  settingsScope = memberId ? `aios.member.${memberId}` : 'aios';
  let saved: Partial<Settings> = {};
  try {
    saved = JSON.parse(localStorage.getItem(preferenceKey('settings')) ?? '{}') as Partial<Settings>;
  } catch {
    saved = {};
  }
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const mode = (() => {
    try {
      return localStorage.getItem(preferenceKey('mode')) === 'workbench' ? 'workbench' : 'hud';
    } catch {
      return 'hud';
    }
  })() as 'hud' | 'workbench';
  const settings: Settings = { ...DEFAULT_SETTINGS, callsign: defaultCallsign, reducedMotion: Boolean(reduced), ...saved, ...(saved.callsign ? {} : { callsign: defaultCallsign }) };
  const focusedProjectId = (() => {
    try {
      return localStorage.getItem(preferenceKey('focus'));
    } catch {
      return null;
    }
  })();
  setJarvis({
    mode,
    settings,
    focusedProjectId,
    ...(shouldBoot(settings, window.location.search) ? {} : { boot: { phase: 'done', at: 0 } }),
  });
}

export function setMode(mode: 'hud' | 'workbench'): void {
  setJarvis({ mode });
  try {
    localStorage.setItem(preferenceKey('mode'), mode);
  } catch {
    // ignore
  }
}

export function setFocusedProject(id: string | null): void {
  setJarvis({ focusedProjectId: id });
  try {
    if (id) localStorage.setItem(preferenceKey('focus'), id);
    else localStorage.removeItem(preferenceKey('focus'));
  } catch {
    // ignore
  }
}

/** Messages my co-founder left that I have not opened yet. */
export function unreadTeam(state: Pick<JarvisState, 'team'>): TeamMessage[] {
  const team = state.team;
  return team?.me ? unreadFor(team.messages, team.me, team.lastRead) : [];
}

/** Adds or replaces one message on the board (posted, done or reopened). */
export function upsertTeamMessage(message: TeamMessage): void {
  setJarvis((s) => {
    if (!s.team) return {};
    const messages = s.team.messages.some((m) => m.id === message.id)
      ? s.team.messages.map((m) => (m.id === message.id ? message : m))
      : [...s.team.messages, message].sort((a, b) => a.at - b.at);
    return { team: { ...s.team, messages } };
  });
}

export function pushToast(toast: Omit<Toast, 'id' | 'at'> & { id?: string }): void {
  const entry: Toast = { id: toast.id ?? `t_${Math.random().toString(36).slice(2, 9)}`, at: Date.now(), text: toast.text, severity: toast.severity, ...(toast.lobe ? { lobe: toast.lobe } : {}) };
  setJarvis((s) => ({ toasts: [...s.toasts.filter((t) => t.id !== entry.id), entry].slice(-4) }));
}

export function dismissToast(id: string): void {
  setJarvis((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}
