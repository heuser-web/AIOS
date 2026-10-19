/**
 * Microphone capture for local transcription: raw PCM from an AudioWorklet and
 * energy-based voice-activity detection (VAD) with an adaptive noise floor. Audio
 * goes nowhere except, as WAV, to the AIOS server on this Mac.
 */

import { meterLevel } from './pcm';

const loaded = new WeakSet<BaseAudioContext>();

export interface VadState {
  /** Speech has been confirmed in this segment. */
  heard: boolean;
  /** Voiced time so far (decays until speech is confirmed, so clicks don't add up). */
  speechMs: number;
  /** Silence since the last real voiced stretch. */
  silenceMs: number;
  /** Length of the current voiced stretch; a click is shorter than a syllable. */
  runMs: number;
  floor: number;
  threshold: number;
  peak: number;
  elapsedMs: number;
}

export const VAD = {
  minSpeechMs: 160,
  syllableMs: 60,
  floorRiseMs: 4_000,
  minThreshold: 0.009,
  maxThreshold: 0.06,
} as const;

export function freshVad(previous?: VadState): VadState {
  return { heard: false, speechMs: 0, silenceMs: 0, runMs: 0, floor: previous?.floor ?? 0.01, threshold: previous?.threshold ?? 0.012, peak: 0, elapsedMs: 0 };
}

/** Pure VAD step (exported for tests): feed one block's RMS and duration. */
export function vadStep(state: VadState, rms: number, blockMs: number, endSilenceMs = 900): { state: VadState; ended: boolean } {
  // Minimum-statistics noise floor: drops straight to quieter blocks, rises slowly. A voice
  // that starts the instant the mic opens is never learned as "room noise", because the
  // gaps between words pull the floor back down.
  const rise = 1 - Math.exp(-blockMs / VAD.floorRiseMs);
  const floor = rms < state.floor ? rms : state.floor + (rms - state.floor) * rise;
  const threshold = Math.min(VAD.maxThreshold, Math.max(VAD.minThreshold, floor * 3 + 0.004));
  const next: VadState = { ...state, floor, threshold, peak: Math.max(state.peak, rms), elapsedMs: state.elapsedMs + blockMs };
  if (rms > threshold) {
    next.runMs = state.runMs + blockMs;
    next.speechMs = state.speechMs + blockMs;
    if (next.speechMs >= VAD.minSpeechMs) next.heard = true;
    next.silenceMs = next.runMs >= VAD.syllableMs ? 0 : state.heard ? state.silenceMs + blockMs : 0;
  } else {
    next.runMs = 0;
    if (state.heard) next.silenceMs = state.silenceMs + blockMs;
    else next.speechMs = Math.max(0, state.speechMs - blockMs / 2);
  }
  return { state: next, ended: next.heard && next.silenceMs >= endSilenceMs };
}

export class MicRecorder {
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  private total = 0;
  private vad = freshVad();
  private ended = false;
  private lastRms = 0;
  readonly sampleRate: number;
  /** Fires once per segment: speech was heard, then `endSilenceMs` of silence followed. */
  onSpeechEnd: (() => void) | null = null;

  constructor(private readonly context: AudioContext, private readonly stream: MediaStream, private readonly endSilenceMs = 900) {
    this.sampleRate = context.sampleRate;
  }

  static async prepare(context: AudioContext): Promise<void> {
    if (loaded.has(context)) return;
    await context.audioWorklet.addModule('/pcm-capture-worklet.js');
    loaded.add(context);
  }

  get heardSpeech(): boolean {
    return this.vad.heard;
  }

  get peak(): number {
    return this.vad.peak;
  }

  /** Trailing silence so far; live captions skip the moment you stop talking. */
  get silenceMs(): number {
    return this.vad.silenceMs;
  }

  get seconds(): number {
    return this.total / this.sampleRate;
  }

  /** Current input level, 0..1, for the listening meter. */
  get level(): number {
    return meterLevel(this.lastRms);
  }

  async start(): Promise<void> {
    await MicRecorder.prepare(this.context);
    const source = this.context.createMediaStreamSource(this.stream);
    const node = new AudioWorkletNode(this.context, 'pcm-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
    // Every engine processes a node that reaches the destination; this path is muted.
    const sink = this.context.createGain();
    sink.gain.value = 0;
    node.port.onmessage = (event: MessageEvent<Float32Array>) => this.push(event.data);
    source.connect(node);
    node.connect(sink).connect(this.context.destination);
    this.source = source;
    this.node = node;
    this.sink = sink;
  }

  private push(block: Float32Array): void {
    this.chunks.push(block);
    this.total += block.length;
    let sum = 0;
    for (let i = 0; i < block.length; i += 1) sum += (block[i] as number) ** 2;
    const rms = Math.sqrt(sum / Math.max(1, block.length));
    this.lastRms = rms;
    const step = vadStep(this.vad, rms, (block.length / this.sampleRate) * 1000, this.endSilenceMs);
    this.vad = step.state;
    if (step.ended && !this.ended) {
      this.ended = true;
      this.onSpeechEnd?.();
    }
  }

  /** Everything captured in this segment (a copy). */
  snapshot(): Float32Array {
    const out = new Float32Array(this.total);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }

  /** Starts a new segment (wake-word mode) without touching the audio graph; keeps the noise floor. */
  reset(): void {
    this.chunks = [];
    this.total = 0;
    this.vad = freshVad(this.vad);
    this.ended = false;
  }

  /** Drops all but the last `seconds` of audio: wake-word mode keeps a short pre-roll while idle. */
  keepTail(seconds: number): void {
    const keep = Math.floor(seconds * this.sampleRate);
    while (this.chunks.length > 1 && this.total - (this.chunks[0] as Float32Array).length >= keep) {
      this.total -= (this.chunks.shift() as Float32Array).length;
    }
  }

  /** Disconnects and returns the segment. Safe to call twice (the second call returns nothing). */
  stop(): Float32Array {
    if (!this.node) return new Float32Array(0);
    const samples = this.snapshot();
    try {
      if (this.node) this.node.port.onmessage = null;
      this.source?.disconnect();
      this.node?.disconnect();
      this.sink?.disconnect();
    } catch {
      // already disconnected
    }
    this.source = null;
    this.node = null;
    this.sink = null;
    this.onSpeechEnd = null;
    this.lastRms = 0;
    return samples;
  }
}
