import { brainBus, getJarvis, setJarvis, type AudioSource } from './store';

/**
 * The one place audio becomes numbers. Analyser taps write real FFT bytes; the
 * browser-TTS fallback (which exposes no audio) produces a word-timed envelope and
 * is labelled as such. Called from useFrame / rAF — never from React state.
 */

interface Tap {
  analyser: AnalyserNode;
  bytes: Uint8Array<ArrayBuffer>;
  source: AudioSource;
}

const taps: { mic: Tap | null; voice: Tap | null } = { mic: null, voice: null };
let voiceActiveUntil = 0;
let envelope: { start: number; end: number; pulses: number[] } | null = null;
let lastSample = -1;
let lastSource: AudioSource = 'none';

export function setTap(kind: 'mic' | 'voice', analyser: AnalyserNode | null, source?: AudioSource): void {
  taps[kind] = analyser ? { analyser, bytes: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)), source: source ?? (kind === 'mic' ? 'mic' : 'voice') } : null;
}

export function setVoiceSource(source: AudioSource): void {
  if (taps.voice) taps.voice.source = source;
}

/** Marks the voice tap as carrying sound until `until` (performance.now ms). */
export function voiceActive(until: number): void {
  voiceActiveUntil = Math.max(voiceActiveUntil, until);
}

/** Speech was cut off (barge-in, kill switch): the voice tap is silent from now on. */
export function clearVoiceActivity(): void {
  voiceActiveUntil = 0;
}

export function startEnvelope(durationMs: number): void {
  const now = performance.now();
  envelope = { start: now, end: now + durationMs, pulses: [now] };
}

/** Each spoken word boundary (from speechSynthesis) becomes a real timing pulse. */
export function envelopePulse(): void {
  if (envelope) envelope.pulses.push(performance.now());
}

export function stopEnvelope(): void {
  envelope = null;
}

export interface Bands {
  bass: number;
  treble: number;
  level: number;
}

/**
 * Bands from byte FFT data (0..255 per bin). Bass ≈ 80–350 Hz, treble ≈ 2–8 kHz,
 * with a small noise gate so room hiss does not breathe the cortex.
 */
export function computeBands(bytes: ArrayLike<number>, sampleRate: number, fftSize: number): Bands {
  const binHz = sampleRate / fftSize;
  const range = (lo: number, hi: number) => {
    const a = Math.max(1, Math.floor(lo / binHz));
    const b = Math.min(bytes.length - 1, Math.max(a, Math.ceil(hi / binHz)));
    let sum = 0;
    for (let i = a; i <= b; i += 1) sum += (bytes[i] ?? 0) / 255;
    return sum / (b - a + 1);
  };
  const gate = (v: number, floor: number) => Math.max(0, (v - floor) / (1 - floor));
  const bass = gate(range(80, 350), 0.12);
  const treble = Math.min(1, gate(range(2_000, 8_000), 0.05) * 1.7);
  const level = Math.min(1, gate(range(80, 8_000), 0.08) * 1.2);
  return { bass, treble, level };
}

/** Downsamples analyser bytes into the store's stable 64-bin buffer (in place). */
export function writeBins(bytes: ArrayLike<number>, out: Float32Array): void {
  const step = Math.max(1, Math.floor(bytes.length / 2 / out.length));
  for (let i = 0; i < out.length; i += 1) {
    let peak = 0;
    for (let j = 0; j < step; j += 1) peak = Math.max(peak, bytes[i * step + j] ?? 0);
    out[i] = peak / 255;
  }
}

function smooth(current: number, target: number, attack: number, release: number): number {
  return current + (target - current) * (target > current ? attack : release);
}

/** Samples the active source once per frame (deduplicated across callers). */
export function sampleAudio(now = performance.now()): void {
  if (now - lastSample < 4) return;
  lastSample = now;
  const bins = getJarvis().audioFrequencyData;
  let target: Bands = { bass: 0, treble: 0, level: 0 };
  let source: AudioSource = 'none';
  const voice = taps.voice && now < voiceActiveUntil ? taps.voice : null;
  // The mic tap only exists while you are talking, and talking always wins (barge-in).
  const tap = taps.mic ?? voice;
  if (tap) {
    tap.analyser.getByteFrequencyData(tap.bytes);
    target = computeBands(tap.bytes, tap.analyser.context.sampleRate, tap.analyser.fftSize);
    writeBins(tap.bytes, bins);
    source = tap.source;
  } else if (envelope && now < envelope.end) {
    const recent = envelope.pulses.reduce((acc, t) => Math.max(acc, Math.exp(-(now - t) / 140)), 0);
    const fade = Math.min(1, (now - envelope.start) / 120, (envelope.end - now) / 200);
    target = { level: (0.22 + 0.55 * recent) * fade, bass: (0.18 + 0.5 * recent) * fade, treble: 0.35 * recent * fade };
    bins.fill(0);
    source = 'envelope';
  } else {
    bins.fill(0);
  }
  const a = brainBus.audio;
  a.bass = smooth(a.bass, target.bass, 0.5, 0.12);
  a.treble = smooth(a.treble, target.treble, 0.6, 0.15);
  a.level = smooth(a.level, target.level, 0.5, 0.12);
  a.source = source;
  if (source !== lastSource) {
    lastSource = source;
    // Rare (on source change only): lets the waveform label say what it is showing.
    queueMicrotask(() => setJarvis({ audioSource: source }));
  }
}
