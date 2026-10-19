import { toSpeech } from '@aios/agents/persona';
import { correctTranscript } from '@aios/agents/speech';
import { ApiError, type AiosApi } from './api';
import { clearVoiceActivity, envelopePulse, setTap, setVoiceSource, startEnvelope, stopEnvelope, voiceActive } from './audio';
import { encodeWav, resampleTo16k, WHISPER_RATE } from './pcm';
import { MicRecorder } from './recorder';
import { brainBus, type ListenEngine, type ListenPhase, type Settings } from './store';

/**
 * J.A.R.V.I.S. voice engine — adapters behind one interface:
 *
 *   Speech in   1. Local Whisper: raw PCM from an AudioWorklet, a voice-activity detector,
 *                  then /api/jarvis/transcribe on this Mac. Same in Safari and Chrome;
 *                  no audio leaves the machine.
 *               2. Browser SpeechRecognition fallback (Apple in Safari, Google in Chrome).
 *               Tap the mic = hands-free (stops when you pause). Hold = push-to-talk.
 *               Wake word = continuous, acts only on phrases that start with "Jarvis".
 *   Speech out  1. Server synthesis (macOS `say`, or ElevenLabs when keyed) → real audio
 *                  through an AnalyserNode, so the brain moves with a true FFT.
 *               2. Browser speechSynthesis fallback → word-boundary-timed envelope,
 *                  labelled "ENVELOPE" because no audio stream is exposed.
 *   Realtime    Optional OpenAI Realtime over WebRTC (see RealtimeVoice below).
 */

export type ListenMode = 'ptt' | 'tap' | 'continuous';
export type UtteranceMode = 'ptt' | 'tap';

export const TIMING = {
  /** A press shorter than this is a tap (hands-free); longer is hold-to-talk. */
  tapMs: 350,
  /** Hands-free mode stops after this much silence. */
  endSilenceMs: 900,
  wakeSilenceMs: 700,
  /** Hands-free mode gives up if nothing is said. */
  noSpeechMs: 7_000,
  maxTapMs: 20_000,
  /** The transcription route accepts 45 s. */
  maxHoldMs: 44_000,
  /** Live captions: re-transcribe this often while you talk. */
  interimMs: 1_100,
  /** The mic (and macOS's orange dot) closes this long after the last utterance. */
  micIdleMs: 20_000,
  wakeSegmentMs: 15_000,
} as const;

export interface VoiceHooks {
  onInterim: (text: string, mode: ListenMode) => void;
  onFinal: (text: string, mode: ListenMode) => void;
  onListening: (listening: boolean, mode: UtteranceMode | null) => void;
  onPhase: (phase: ListenPhase, detail: { mode: UtteranceMode | null; engine: ListenEngine | null; message?: string }) => void;
  /** Wake-word listener armed or not; `failure` explains why it had to turn off. */
  onWake: (armed: boolean, engine: ListenEngine | null, failure?: string) => void;
  onSpeaking: (speaking: boolean) => void;
  onError: (message: string, kind: 'mic' | 'recognition' | 'tts') => void;
  onMic: (state: 'granted' | 'denied' | 'unsupported') => void;
  /** The server could not run Whisper; Auto switches to the browser recognizer. */
  onLocalFailed: (message: string) => void;
}

interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: RecognitionAlternative;
}
interface RecognitionEvent {
  readonly resultIndex: number;
  readonly results: { readonly length: number; [index: number]: RecognitionResult };
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function isSafari(): boolean {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  return /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\//.test(ua);
}

const NOT_HEARD = "I didn't catch that. Tap the mic and speak, or hold Space while you talk.";
const NO_SIGNAL = 'The microphone is silent. Pick another input in Settings ▸ Speech recognition, or check System Settings ▸ Sound ▸ Input.';

export function micErrorMessage(name: string): string {
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone blocked. Allow it for this page (the mic icon in the address bar, or Safari ▸ Settings for This Website ▸ Microphone), and check System Settings ▸ Privacy & Security ▸ Microphone for your browser.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No microphone found. Connect one, or choose another input in Settings ▸ Speech recognition.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The microphone is busy or blocked by macOS. Close other apps using it and try again.';
    default:
      return "Couldn't open the microphone. Typing still works.";
  }
}

export function recognitionErrorMessage(error: string, safari = isSafari()): string {
  switch (error) {
    case 'not-allowed':
      return safari
        ? 'Safari blocked speech recognition. Allow the microphone (Safari ▸ Settings for This Website), or switch to Local Whisper in Settings ▸ Speech recognition.'
        : 'Microphone blocked for speech recognition. Allow it from the address bar, or switch to Local Whisper in Settings ▸ Speech recognition.';
    case 'service-not-allowed':
      return safari
        ? "Safari's recognizer needs Dictation (System Settings ▸ Keyboard ▸ Dictation). Local Whisper needs neither: choose it in Settings ▸ Speech recognition."
        : "This browser's speech service is turned off. Choose Local Whisper in Settings ▸ Speech recognition.";
    case 'network':
      return "The browser's speech service is unreachable (Chrome sends audio to Google). Local Whisper works offline: choose it in Settings ▸ Speech recognition.";
    case 'audio-capture':
      return 'No microphone was found. Check System Settings ▸ Sound ▸ Input.';
    case 'language-not-supported':
      return "The browser's recognizer doesn't support this language. Local Whisper (English) is in Settings ▸ Speech recognition.";
    default:
      return `Speech recognition error: ${error}.`;
  }
}

/** Prefers the configured voice, then British English voices (Daniel first). */
export function pickBritishVoice(voices: readonly SpeechSynthesisVoice[], preferred: string): SpeechSynthesisVoice | undefined {
  return (
    voices.find((v) => v.name === preferred) ??
    voices.find((v) => /daniel/i.test(v.name) && v.lang.startsWith('en')) ??
    voices.find((v) => v.lang === 'en-GB' && /male|daniel|arthur|oliver|george/i.test(v.name)) ??
    voices.find((v) => v.lang === 'en-GB') ??
    voices.find((v) => v.lang.startsWith('en'))
  );
}

function estimateSpeechMs(text: string, rate: number): number {
  const words = text.split(/\s+/).length;
  return Math.max(900, (words / Math.max(120, rate)) * 60_000 + 400);
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

interface Queued {
  text: string;
  prepared: Promise<AudioBuffer | null>;
  epoch: number;
  resolve: () => void;
}

/** One thing you say: from press (or tap) to transcript. */
interface Utterance {
  mode: UtteranceMode;
  engine: ListenEngine;
  session: number;
  recorder: MicRecorder | null;
  /** The mic is open and capturing (not still waiting on permission). */
  live: boolean;
  startedAt: number;
}

export class VoiceEngine {
  private ctx: AudioContext | null = null;
  private voiceGain: GainNode | null = null;
  private voiceAnalyser: AnalyserNode | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private micIdle: number | null = null;
  private micPinned = false;
  // Utterances (tap / hold).
  private utterance: Utterance | null = null;
  private session = 0;
  private ticker: number | null = null;
  private interimBusy = false;
  private interimAbort: AbortController | null = null;
  private lastInterim = 0;
  private localBroken = false;
  // Wake word (continuous).
  private continuousWanted = false;
  private wake: { engine: ListenEngine; recorder: MicRecorder | null; id: number } | null = null;
  private wakeId = 0;
  private wakeTimer: number | null = null;
  // Browser recognizer.
  private recognition: Recognition | null = null;
  private recognizing = false;
  /** What the running recognizer is serving, so a late `onend` can never end the wrong utterance. */
  private browserServing: { kind: 'utterance'; session: number } | { kind: 'wake'; id: number } | null = null;
  private browserHeard = false;
  private browserError = false;
  private browserQuiet: number | null = null;
  private finalText = '';
  private interimText = '';
  // Speech out.
  private speaking = false;
  private queue: Queued[] = [];
  private draining = false;
  private current: AudioBufferSourceNode | null = null;
  private epoch = 0;
  private disposed = false;

  constructor(
    private readonly api: AiosApi,
    private readonly hooks: VoiceHooks,
    private readonly settings: () => Settings,
    private readonly engines: () => { mac: boolean; elevenlabs: boolean },
    /** Whether the server's Whisper model is usable, and if not, why. */
    private readonly localStt: () => { ok: boolean; reason: string | null },
  ) {}

  static support(): { recognition: boolean; synthesis: boolean; microphone: boolean; webAudio: boolean; capture: boolean } {
    if (typeof window === 'undefined') return { recognition: false, synthesis: false, microphone: false, webAudio: false, capture: false };
    const microphone = Boolean(navigator.mediaDevices?.getUserMedia);
    return {
      recognition: Boolean(recognitionCtor()),
      synthesis: 'speechSynthesis' in window,
      microphone,
      webAudio: 'AudioContext' in window,
      capture: microphone && typeof AudioWorkletNode !== 'undefined' && window.isSecureContext,
    };
  }

  /** Audio inputs for the Settings picker (labels appear once the mic has been allowed). */
  static async inputDevices(): Promise<Array<{ deviceId: string; label: string }>> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    return devices
      .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
  }

  get audioContext(): AudioContext | null {
    return this.ctx;
  }

  /** Gives the voice analyser tap back to synthesized speech (after Realtime closes). */
  restoreVoiceTap(): void {
    if (this.voiceAnalyser) setTap('voice', this.voiceAnalyser, 'voice');
  }

  get isSpeaking(): boolean {
    return this.speaking;
  }

  /** The utterance in progress, if you are talking to J.A.R.V.I.S. right now. */
  get utteranceMode(): UtteranceMode | null {
    return this.utterance?.mode ?? null;
  }

  /** 0..1 input level for the listening meter. */
  get inputLevel(): number {
    const recorder = this.utterance?.recorder ?? this.wake?.recorder;
    return recorder ? recorder.level : brainBus.audio.level;
  }

  /** Must run inside a user gesture once: browsers keep audio suspended until then. */
  unlock(): boolean {
    const ctx = this.ensureContext();
    return ctx ? ctx.state === 'running' : false;
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      const ctx = new Ctor({ latencyHint: 'interactive' });
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.55;
      const gain = ctx.createGain();
      gain.gain.value = 1;
      gain.connect(analyser);
      analyser.connect(ctx.destination);
      this.ctx = ctx;
      this.voiceGain = gain;
      this.voiceAnalyser = analyser;
      setTap('voice', analyser, 'voice');
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    return this.ctx;
  }

  // ── Microphone ──────────────────────────────────────────────────────────
  /** Opens the mic once and reuses it; `quiet` skips the on-screen explanation on failure. */
  async enableMic(quiet = false): Promise<boolean> {
    this.cancelMicIdle();
    if (this.micStream?.getAudioTracks().some((t) => t.readyState === 'live')) return true;
    this.releaseMic();
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.hooks.onMic('unsupported');
      if (!quiet) this.notice(window.isSecureContext ? 'This browser cannot open the microphone. Typing still works.' : 'The microphone needs a secure page: open http://127.0.0.1:3330 rather than a network address.');
      return false;
    }
    const base: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
    const deviceId = this.settings().micDeviceId;
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { ...base, deviceId: { exact: deviceId } } : base });
      } catch (error) {
        const name = error instanceof DOMException ? error.name : '';
        // The chosen input was unplugged: fall back to the system default.
        if (!deviceId || (name !== 'OverconstrainedError' && name !== 'NotFoundError')) throw error;
        stream = await navigator.mediaDevices.getUserMedia({ audio: base });
      }
      const ctx = this.ensureContext();
      if (!ctx || this.disposed) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.6;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser); // analysis only — never to the speakers
      this.micStream = stream;
      this.micSource = source;
      this.micAnalyser = analyser;
      this.hooks.onMic('granted');
      return true;
    } catch (error) {
      const name = error instanceof DOMException || error instanceof Error ? error.name : '';
      this.hooks.onMic(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unsupported');
      if (!quiet) this.notice(micErrorMessage(name));
      return false;
    }
  }

  get microphoneStream(): MediaStream | null {
    return this.micStream;
  }

  /** Realtime voice borrows the stream; it must stay open until Realtime closes. */
  pinMic(on: boolean): void {
    this.micPinned = on;
    if (!on) this.scheduleMicIdle();
  }

  /** A different input was chosen: reopen on next use (now, if the wake word is listening). */
  resetMic(): void {
    if (this.utterance) return;
    const wake = Boolean(this.wake);
    this.pauseWake();
    this.releaseMic();
    if (wake) this.resumeWakeSoon();
  }

  private releaseMic(): void {
    this.cancelMicIdle();
    this.micTap(false);
    try {
      this.micSource?.disconnect();
    } catch {
      // already disconnected
    }
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.micSource = null;
    this.micAnalyser = null;
  }

  private scheduleMicIdle(): void {
    this.cancelMicIdle();
    this.micIdle = window.setTimeout(() => {
      if (!this.utterance && !this.wake && !this.micPinned) this.releaseMic();
    }, TIMING.micIdleMs);
  }

  private cancelMicIdle(): void {
    if (this.micIdle !== null) window.clearTimeout(this.micIdle);
    this.micIdle = null;
  }

  private micTap(on: boolean): void {
    setTap('mic', on && this.micAnalyser ? this.micAnalyser : null, 'mic');
  }

  // ── Listening: which recognizer ─────────────────────────────────────────
  private localReady(): boolean {
    return !this.localBroken && VoiceEngine.support().capture && this.localStt().ok;
  }

  /** Local Whisper unless the browser recognizer was chosen, or Whisper can't run here. */
  pickEngine(): ListenEngine | null {
    const choice = this.settings().sttEngine;
    const local = this.localReady();
    const browser = Boolean(recognitionCtor());
    if (choice === 'local') return local ? 'local' : null;
    if (choice === 'browser') return browser ? 'browser' : null;
    return local ? 'local' : browser ? 'browser' : null;
  }

  private noEngineMessage(): string {
    const choice = this.settings().sttEngine;
    if (choice === 'browser') return 'This browser has no speech recognizer. Choose Local Whisper in Settings ▸ Speech recognition, or type.';
    const reason = this.localBroken ? 'audio capture failed in this browser' : !VoiceEngine.support().capture ? "this browser can't record raw audio" : (this.localStt().reason ?? 'the local model is unavailable');
    return choice === 'local' ? `Local Whisper is unavailable (${reason}). Choose Auto in Settings ▸ Speech recognition, or type.` : `No speech recognizer is available (${reason}). Type your command instead.`;
  }

  private phase(phase: ListenPhase, message?: string, u: Utterance | null = this.utterance): void {
    this.hooks.onPhase(phase, { mode: u?.mode ?? null, engine: u?.engine ?? null, ...(message ? { message } : {}) });
  }

  private notice(message: string, u: Utterance | null = this.utterance): void {
    this.phase('notice', message, u);
  }

  // ── Listening: utterances ───────────────────────────────────────────────
  /**
   * Starts an utterance: 'ptt' until released, 'tap' until you pause. Speaking
   * interrupts J.A.R.V.I.S. (barge-in). The wake-word listener pauses meanwhile.
   */
  async startListening(mode: UtteranceMode): Promise<void> {
    if (this.disposed || this.utterance) return;
    this.ensureContext(); // still inside the gesture: lets audio start
    this.stopSpeaking();
    const engine = this.pickEngine();
    if (!engine) {
      this.notice(this.noEngineMessage(), null);
      return;
    }
    this.cancelMicIdle();
    const session = ++this.session;
    this.utterance = { mode, engine, session, recorder: null, live: false, startedAt: performance.now() };
    this.finalText = '';
    this.interimText = '';
    this.hooks.onInterim('', mode);
    this.hooks.onListening(true, mode);
    this.phase('starting');
    if (engine === 'browser') this.startBrowserUtterance(session); // synchronous: Safari wants the gesture
    else await this.startLocalUtterance(session);
  }

  /** A short press means hands-free: keep listening and stop on the first pause. */
  convertToTap(): void {
    const u = this.utterance;
    if (!u || u.mode !== 'ptt') return;
    u.mode = 'tap';
    u.startedAt = performance.now();
    this.hooks.onListening(true, 'tap');
    this.phase(u.live ? 'listening' : 'starting');
  }

  /** Ends the utterance now and transcribes it: release, a second tap, or the pause detector. */
  finishListening(): void {
    const u = this.utterance;
    if (!u) return;
    if (u.engine === 'browser') {
      this.stopBrowser(); // onend delivers the transcript
      return;
    }
    const recorder = u.recorder;
    if (!recorder) {
      // Still opening the mic (the permission prompt, say): keep going, stop on the first pause.
      this.convertToTap();
      return;
    }
    const samples = recorder.stop();
    const heard = recorder.heardSpeech;
    const silent = recorder.peak < 0.004;
    this.endUtterance();
    if (!heard) {
      this.hooks.onInterim('', u.mode);
      this.notice(silent ? NO_SIGNAL : NOT_HEARD, u);
      return;
    }
    void this.transcribeFinal(samples, recorder.sampleRate, u);
  }

  /** Esc: drop the utterance without sending it. */
  cancelListening(): void {
    const u = this.utterance;
    if (!u) return;
    if (u.engine === 'browser' && this.browserServing?.kind === 'utterance') {
      this.browserServing = null;
      try {
        this.recognition?.abort();
      } catch {
        // ignore
      }
    }
    this.endUtterance();
    this.hooks.onInterim('', u.mode);
    this.phase('idle', undefined, u);
  }

  private isCurrent(session: number): boolean {
    return !this.disposed && this.utterance?.session === session;
  }

  private async startLocalUtterance(session: number): Promise<void> {
    this.pauseWake();
    const ok = await this.enableMic();
    if (!this.isCurrent(session)) return;
    const ctx = this.ctx;
    if (!ok || !this.micStream || !ctx) {
      this.endUtterance(); // enableMic already said why
      return;
    }
    if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
    const recorder = new MicRecorder(ctx, this.micStream, TIMING.endSilenceMs);
    try {
      await recorder.start();
    } catch {
      recorder.stop();
      this.localBroken = true;
      if (!this.isCurrent(session)) return;
      const u = this.utterance as Utterance;
      if (recognitionCtor() && this.settings().sttEngine === 'auto') {
        u.engine = 'browser';
        this.startBrowserUtterance(session);
        return;
      }
      this.endUtterance();
      this.notice("This browser can't capture audio for local Whisper. Type your command, or try Chrome or Safari.", u);
      return;
    }
    if (!this.isCurrent(session)) {
      recorder.stop();
      return;
    }
    const u = this.utterance as Utterance;
    u.recorder = recorder;
    recorder.onSpeechEnd = () => {
      if (this.utterance?.session === session && this.utterance.mode === 'tap') this.finishListening();
    };
    this.micTap(true);
    this.markLive(u, session);
  }

  private tick(session: number): void {
    const u = this.utterance;
    if (!u || u.session !== session || !u.live) return;
    const elapsed = performance.now() - u.startedAt;
    const heard = u.recorder ? u.recorder.heardSpeech : this.browserHeard;
    if (u.mode === 'tap' && !heard && elapsed > TIMING.noSpeechMs) {
      this.finishListening();
      return;
    }
    if (elapsed > (u.mode === 'tap' ? TIMING.maxTapMs : TIMING.maxHoldMs)) {
      this.finishListening();
      return;
    }
    const recorder = u.recorder;
    if (recorder && heard && recorder.silenceMs < 250 && !this.interimBusy && performance.now() - this.lastInterim > TIMING.interimMs) void this.interim(session, recorder);
  }

  /** Live captions while you talk; best-effort, the final pass is authoritative. */
  private async interim(session: number, recorder: MicRecorder): Promise<void> {
    this.interimBusy = true;
    this.lastInterim = performance.now();
    const abort = new AbortController();
    this.interimAbort = abort;
    try {
      const { text } = await this.api.transcribe(encodeWav(resampleTo16k(recorder.snapshot(), recorder.sampleRate), WHISPER_RATE), abort.signal);
      const u = this.utterance;
      if (u && u.session === session && text) this.hooks.onInterim(text, u.mode);
    } catch {
      // the final transcription reports errors
    } finally {
      this.interimBusy = false;
      if (this.interimAbort === abort) this.interimAbort = null;
    }
  }

  private async transcribeFinal(samples: Float32Array, rate: number, u: Utterance): Promise<void> {
    this.phase('transcribing', undefined, u);
    try {
      const { text } = await this.api.transcribe(encodeWav(resampleTo16k(samples, rate), WHISPER_RATE));
      if (this.session !== u.session) return; // a newer utterance superseded this one
      const clean = text.trim();
      if (!clean) {
        this.hooks.onInterim('', u.mode);
        this.notice(NOT_HEARD, u);
        return;
      }
      this.phase('idle', undefined, u);
      this.hooks.onFinal(clean, u.mode);
    } catch (error) {
      if (this.session !== u.session) return;
      const message = error instanceof Error ? error.message : 'Transcription failed.';
      const unavailable = error instanceof ApiError && (error.status === 503 || error.status === 404);
      if (unavailable) this.hooks.onLocalFailed(message);
      this.hooks.onInterim('', u.mode);
      const fallback = unavailable && recognitionCtor() && this.settings().sttEngine === 'auto';
      this.notice(fallback ? `${message} Switched to the browser recognizer: press the mic again.` : message, u);
    }
  }

  /** Closes the utterance's capture; the transcript (if any) is delivered by the caller. */
  private endUtterance(): void {
    if (this.ticker !== null) window.clearInterval(this.ticker);
    this.ticker = null;
    if (this.browserQuiet !== null) window.clearTimeout(this.browserQuiet);
    this.browserQuiet = null;
    this.interimAbort?.abort();
    this.utterance?.recorder?.stop();
    this.utterance = null;
    this.micTap(false);
    this.hooks.onListening(false, null);
    this.scheduleMicIdle();
    this.resumeWakeSoon();
  }

  // ── Listening: browser recognizer ───────────────────────────────────────
  private getRecognition(): Recognition | null {
    if (this.recognition) return this.recognition;
    const Ctor = recognitionCtor();
    if (!Ctor) return null;
    const rec = new Ctor();
    rec.lang = navigator.language || 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (!result) continue;
        const transcript = result[0]?.transcript ?? '';
        if (!result.isFinal) interim += transcript;
        else if (this.browserServing?.kind === 'wake') {
          this.hooks.onInterim('', 'continuous');
          if (transcript.trim()) this.hooks.onFinal(correctTranscript(transcript), 'continuous');
        } else this.finalText += ` ${transcript}`;
      }
      this.interimText = interim;
      if (this.browserServing?.kind === 'wake') {
        this.hooks.onInterim(interim.trim(), 'continuous');
        return;
      }
      const u = this.utterance;
      if (!u || this.browserServing?.kind !== 'utterance' || this.browserServing.session !== u.session) return;
      this.browserHeard = true;
      this.hooks.onInterim(`${this.finalText} ${interim}`.replace(/\s+/g, ' ').trim(), u.mode);
      // Hands-free: a short quiet spell after the last words ends the turn.
      if (u.mode === 'tap') {
        if (this.browserQuiet !== null) window.clearTimeout(this.browserQuiet);
        this.browserQuiet = window.setTimeout(() => this.stopBrowser(), this.finalText.trim() && !interim ? 700 : 1_300);
      }
    };
    rec.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      this.browserError = true;
      if (event.error === 'not-allowed') this.hooks.onMic('denied');
      const message = recognitionErrorMessage(event.error);
      if (this.browserServing?.kind === 'wake' && ['not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture'].includes(event.error)) {
        this.continuousWanted = false;
        this.wake = null;
        this.hooks.onWake(false, null, message);
        return;
      }
      this.hooks.onPhase('notice', { mode: this.utterance?.mode ?? null, engine: 'browser', message });
    };
    rec.onend = () => {
      this.recognizing = false;
      const serving = this.browserServing;
      this.browserServing = null;
      const u = this.utterance;
      if (serving?.kind === 'utterance' && u?.session === serving.session) {
        const text = correctTranscript((this.finalText.trim() || this.interimText.trim()).replace(/\s+/g, ' '));
        this.finalText = '';
        this.interimText = '';
        this.endUtterance();
        if (text) {
          this.phase('idle', undefined, u);
          this.hooks.onFinal(text, u.mode);
        } else if (!this.browserError) {
          this.hooks.onInterim('', u.mode);
          this.notice(NOT_HEARD, u);
        }
        return;
      }
      if (serving?.kind === 'wake' && this.wake?.id === serving.id) {
        this.wake = null;
        this.hooks.onWake(false, null);
      }
      // An utterance that began while the recognizer was still closing starts now.
      if (u?.engine === 'browser' && !u.live) this.beginBrowserCapture(u.session);
      else this.resumeWakeSoon(250);
    };
    this.recognition = rec;
    return rec;
  }

  private startBrowserUtterance(session: number): void {
    const rec = this.getRecognition();
    const u = this.utterance;
    if (!rec || !u) {
      this.endUtterance();
      this.notice('Speech recognition is not available in this browser. Type your command instead.', u);
      return;
    }
    // Visuals only: the recognizer opens its own microphone.
    void this.enableMic(true).then((ok) => ok && this.isCurrent(session) && this.micTap(true));
    this.browserHeard = false;
    this.browserError = false;
    this.finalText = '';
    this.interimText = '';
    if (this.recognizing && this.browserServing?.kind === 'wake') {
      // The wake-word recognizer is already running: this utterance takes it over.
      this.wake = null;
      if (this.wakeTimer !== null) window.clearInterval(this.wakeTimer);
      this.wakeTimer = null;
      this.hooks.onWake(false, null);
      this.browserServing = { kind: 'utterance', session };
      this.markLive(u, session);
      return;
    }
    this.pauseWake();
    if (this.recognizing) return; // the last run is still closing; its onend starts this one
    this.beginBrowserCapture(session);
  }

  private beginBrowserCapture(session: number): void {
    const rec = this.getRecognition();
    const u = this.utterance;
    if (!rec || !u || u.session !== session) return;
    rec.continuous = true;
    this.browserServing = { kind: 'utterance', session };
    try {
      rec.start();
    } catch {
      // already running
    }
    this.recognizing = true;
    this.markLive(u, session);
  }

  private markLive(u: Utterance, session: number): void {
    u.live = true;
    u.startedAt = performance.now();
    this.phase('listening');
    if (this.ticker === null) this.ticker = window.setInterval(() => this.tick(session), 200);
  }

  private stopBrowser(): void {
    try {
      this.recognition?.stop();
    } catch {
      this.recognizing = false;
    }
  }

  // ── Listening: wake word ────────────────────────────────────────────────
  /** Continuous listening acts only on utterances that begin with "Jarvis". */
  setContinuous(on: boolean): void {
    this.continuousWanted = on;
    if (on) {
      this.ensureContext();
      this.startWake();
    } else {
      this.pauseWake();
      this.scheduleMicIdle();
    }
  }

  private startWake(): void {
    if (this.disposed || !this.continuousWanted || this.wake || this.utterance || this.speaking) return;
    const engine = this.pickEngine();
    if (!engine) {
      this.continuousWanted = false;
      this.hooks.onWake(false, null, this.noEngineMessage());
      return;
    }
    const id = ++this.wakeId;
    if (engine === 'browser') {
      const rec = this.getRecognition();
      if (!rec || this.recognizing) return; // the previous session is still closing; its onend restarts us
      this.wake = { engine, recorder: null, id };
      this.browserServing = { kind: 'wake', id };
      rec.continuous = true;
      try {
        rec.start();
      } catch {
        // already running
      }
      this.recognizing = true;
      void this.enableMic(true).then((ok) => ok && this.wake?.id === id && this.micTap(true));
      this.hooks.onWake(true, 'browser');
      return;
    }
    this.wake = { engine, recorder: null, id };
    void this.startLocalWake(id);
  }

  private async startLocalWake(id: number): Promise<void> {
    const live = () => !this.disposed && this.continuousWanted && this.wake?.id === id;
    const ok = await this.enableMic(true);
    if (!live()) return;
    const ctx = this.ctx;
    if (!ok || !this.micStream || !ctx) {
      this.wake = null;
      this.continuousWanted = false;
      this.hooks.onWake(false, null, 'The wake word needs the microphone. Allow it for this page, then switch the wake word on again.');
      return;
    }
    if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
    const recorder = new MicRecorder(ctx, this.micStream, TIMING.wakeSilenceMs);
    try {
      await recorder.start();
    } catch {
      recorder.stop();
      if (!live()) return;
      this.localBroken = true;
      this.wake = null;
      this.startWake(); // falls through to the browser recognizer, or explains
      return;
    }
    if (!live() || !this.wake) {
      recorder.stop();
      return;
    }
    this.wake.recorder = recorder;
    recorder.onSpeechEnd = () => this.wakeSegment(id);
    this.micTap(true);
    this.hooks.onWake(true, 'local');
    this.wakeTimer = window.setInterval(() => {
      const r = this.wake?.id === id ? this.wake.recorder : null;
      if (!r) return;
      if (!r.heardSpeech && r.seconds > 6) r.keepTail(1); // idle: keep a one-second pre-roll only
      else if (r.heardSpeech && r.seconds * 1000 > TIMING.wakeSegmentMs) this.wakeSegment(id); // run-on speech
    }, 1_000);
  }

  private wakeSegment(id: number): void {
    const recorder = this.wake?.id === id ? this.wake.recorder : null;
    if (!recorder) return;
    const samples = recorder.snapshot();
    const rate = recorder.sampleRate;
    recorder.reset();
    if (samples.length < rate * 0.4) return;
    this.api
      .transcribe(encodeWav(resampleTo16k(samples, rate), WHISPER_RATE))
      .then(({ text }) => {
        if (text && this.continuousWanted && !this.utterance) this.hooks.onFinal(text, 'continuous');
      })
      .catch((error: unknown) => {
        if (error instanceof ApiError && (error.status === 503 || error.status === 404)) {
          this.hooks.onLocalFailed(error.message);
          this.pauseWake();
          this.resumeWakeSoon();
        }
      });
  }

  /** Stops the wake-word listener but remembers that it is wanted. */
  private pauseWake(): void {
    const wake = this.wake;
    if (!wake) return;
    this.wake = null;
    if (this.wakeTimer !== null) window.clearInterval(this.wakeTimer);
    this.wakeTimer = null;
    wake.recorder?.stop();
    if (wake.engine === 'browser' && this.browserServing?.kind === 'wake') {
      this.browserServing = null;
      try {
        this.recognition?.abort();
      } catch {
        // ignore
      }
    }
    if (!this.utterance) this.micTap(false);
    this.hooks.onWake(false, null);
  }

  private resumeWakeSoon(delay = 350): void {
    if (this.continuousWanted && !this.disposed) window.setTimeout(() => this.startWake(), delay);
  }

  // ── Speech synthesis ────────────────────────────────────────────────────
  /** Queues a reply. Server audio is fetched immediately so consecutive lines play back to back. */
  speak(text: string): Promise<void> {
    const clean = text.trim();
    if (!clean || !this.settings().voiceOutput || this.disposed) return Promise.resolve();
    const epoch = this.epoch;
    const prepared = this.prepare(clean);
    return new Promise((resolve) => {
      this.queue.push({ text: clean, prepared, epoch, resolve });
      void this.drain();
    });
  }

  private prepare(text: string): Promise<AudioBuffer | null> {
    const s = this.settings();
    const available = this.engines();
    const server = s.engine === 'browser' ? false : s.engine === 'mac' ? available.mac : s.engine === 'elevenlabs' ? available.elevenlabs : available.mac || available.elevenlabs;
    const ctx = server ? this.ensureContext() : null;
    if (!ctx) return Promise.resolve(null);
    const engine = s.engine === 'elevenlabs' ? 'elevenlabs' : s.engine === 'mac' ? 'mac' : 'auto';
    return this.api
      .tts(text, { voice: s.voiceName, rate: s.rate, engine })
      .then(({ audio }) => ctx.decodeAudioData(audio))
      .catch(() => {
        this.hooks.onError('Server speech failed — using the browser voice.', 'tts');
        return null;
      });
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    while (this.queue.length) {
      const item = this.queue.shift() as Queued;
      // Never talk over you: replies that arrive while you are speaking wait for you to finish.
      while (this.utterance && item.epoch === this.epoch && !this.disposed) await sleep(120);
      if (item.epoch !== this.epoch) {
        item.resolve();
        continue;
      }
      this.setSpeaking(true);
      const buffer = await item.prepared;
      if (item.epoch === this.epoch) {
        if (buffer) await this.playBuffer(buffer);
        else await this.speakBrowser(item.text);
      }
      item.resolve();
    }
    this.draining = false;
    this.setSpeaking(false);
  }

  private playBuffer(buffer: AudioBuffer): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx || !this.voiceGain) return Promise.resolve();
    return new Promise((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(this.voiceGain as GainNode);
      this.current = source;
      setVoiceSource('voice');
      voiceActive(performance.now() + buffer.duration * 1000 + 120);
      source.onended = () => {
        if (this.current === source) this.current = null;
        resolve();
      };
      source.start();
    });
  }

  private speakBrowser(text: string): Promise<void> {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return Promise.resolve();
    const s = this.settings();
    return new Promise((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        stopEnvelope();
        resolve();
      };
      const utterance = new SpeechSynthesisUtterance(toSpeech(text));
      const voice = pickBritishVoice(window.speechSynthesis.getVoices(), s.voiceName);
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang ?? 'en-GB';
      utterance.rate = Math.min(1.4, Math.max(0.7, s.rate / 185));
      utterance.pitch = 0.92;
      const expected = estimateSpeechMs(text, s.rate);
      utterance.onstart = () => startEnvelope(expected);
      utterance.onboundary = () => envelopePulse();
      utterance.onend = done;
      utterance.onerror = done;
      window.speechSynthesis.speak(utterance);
      window.setTimeout(done, expected + 4_000);
    });
  }

  stopSpeaking(): void {
    this.epoch += 1;
    for (const item of this.queue) item.resolve();
    this.queue = [];
    try {
      this.current?.stop();
    } catch {
      // already stopped
    }
    this.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    stopEnvelope();
    clearVoiceActivity();
    this.setSpeaking(false);
  }

  private setSpeaking(on: boolean): void {
    if (this.speaking === on) return;
    this.speaking = on;
    this.hooks.onSpeaking(on);
    // Half-duplex: the wake-word listener pauses while J.A.R.V.I.S. talks, so it never hears itself.
    if (on) this.pauseWake();
    else this.resumeWakeSoon();
  }

  /** Short tones. They pass through the same analyser, labelled as a chime. */
  chime(kind: 'approval' | 'interrupt' | 'ack' | 'error'): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.voiceGain) return;
    const tones: Record<typeof kind, Array<[number, number]>> = {
      approval: [[740, 0], [554, 0.17], [740, 0.34]],
      interrupt: [[988, 0], [1319, 0.09], [1760, 0.18]],
      ack: [[1175, 0]],
      error: [[247, 0], [196, 0.15]],
    };
    for (const [frequency, delay] of tones[kind]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      const t = ctx.currentTime + delay;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      osc.connect(gain).connect(this.voiceGain);
      osc.start(t);
      osc.stop(t + 0.36);
    }
    setVoiceSource('chime');
    voiceActive(performance.now() + 650);
  }

  /**
   * The boot ignition, synthesized: a turbine spool that climbs for `hitAt`
   * seconds, then a sub-bass drop, a burst of filtered noise and a bright
   * harmonic shimmer. It runs through the voice analyser, so the cortex and
   * bloom answer the hit from a real FFT.
   */
  ignition(hitAt: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.voiceGain) return;
    const t0 = ctx.currentTime + 0.02;
    const hit = t0 + hitAt;
    const out = ctx.createGain();
    out.gain.value = 0.9;
    out.connect(this.voiceGain);
    const envelope = (gain: GainNode, at: number, peak: number, attack: number, decay: number) => {
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(peak, at + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    };

    // Spool: two detuned saws behind a resonant low-pass that opens as they climb.
    const spoolFilter = ctx.createBiquadFilter();
    spoolFilter.type = 'lowpass';
    spoolFilter.Q.value = 9;
    spoolFilter.frequency.setValueAtTime(140, t0);
    spoolFilter.frequency.exponentialRampToValueAtTime(3200, hit);
    const spool = ctx.createGain();
    spool.gain.setValueAtTime(0.0001, t0);
    spool.gain.exponentialRampToValueAtTime(0.06, hit - 0.08);
    spool.gain.exponentialRampToValueAtTime(0.0001, hit + 0.05);
    spoolFilter.connect(spool).connect(out);
    for (const detune of [-12, 12]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.detune.value = detune;
      osc.frequency.setValueAtTime(48, t0);
      osc.frequency.exponentialRampToValueAtTime(420, hit);
      osc.connect(spoolFilter);
      osc.start(t0);
      osc.stop(hit + 0.1);
    }

    // Hit: a sub that drops from 96 Hz to 30 Hz.
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(96, hit);
    sub.frequency.exponentialRampToValueAtTime(30, hit + 1.1);
    const subGain = ctx.createGain();
    envelope(subGain, hit, 0.6, 0.012, 1.7);
    sub.connect(subGain).connect(out);
    sub.start(hit);
    sub.stop(hit + 1.8);

    // Crack: band-passed noise, gone in half a second.
    const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.6), ctx.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    const crack = ctx.createBufferSource();
    crack.buffer = noise;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.setValueAtTime(2600, hit);
    band.frequency.exponentialRampToValueAtTime(500, hit + 0.5);
    band.Q.value = 0.8;
    const crackGain = ctx.createGain();
    envelope(crackGain, hit, 0.22, 0.004, 0.5);
    crack.connect(band).connect(crackGain).connect(out);
    crack.start(hit);

    // Shimmer: an open fifth stack that rings out as the cortex assembles.
    for (const [frequency, peak] of [[440, 0.035], [659.25, 0.03], [880, 0.03], [1318.5, 0.02], [1760, 0.014]] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      const gain = ctx.createGain();
      envelope(gain, hit + 0.04, peak, 0.08, 2.6);
      osc.connect(gain).connect(out);
      osc.start(hit + 0.04);
      osc.stop(hit + 2.8);
    }

    setVoiceSource('ignition');
    voiceActive(performance.now() + (hitAt + 2.9) * 1000);
  }

  dispose(): void {
    this.continuousWanted = false;
    this.pauseWake();
    if (this.utterance) this.endUtterance();
    this.disposed = true;
    this.stopSpeaking();
    try {
      this.recognition?.abort();
    } catch {
      // ignore
    }
    this.releaseMic();
    setTap('mic', null);
    setTap('voice', null);
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}

interface RealtimeHooks {
  onStatus: (status: 'connecting' | 'live' | 'closed' | 'error', detail?: string) => void;
  onTranscript: (text: string) => void;
  /** Runs a command through AIOS and returns what J.A.R.V.I.S. should say. */
  onCommand: (text: string) => Promise<string>;
}

/**
 * Optional full-duplex voice: OpenAI Realtime over WebRTC with an ephemeral key.
 * The model gets a single tool (aios_command), so actions still pass through the
 * AIOS grammar, policy gateway and approval cards. Disabled unless OPENAI_API_KEY
 * is set on the server; not verified without a key.
 */
export class RealtimeVoice {
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private element: HTMLAudioElement | null = null;

  constructor(private readonly api: AiosApi, private readonly hooks: RealtimeHooks, private readonly ctx: () => AudioContext | null) {}

  async connect(mic: MediaStream): Promise<void> {
    this.hooks.onStatus('connecting');
    try {
      const { clientSecret, model } = await this.api.realtimeSession();
      const pc = new RTCPeerConnection();
      this.pc = pc;
      const element = new Audio();
      element.autoplay = true;
      this.element = element;
      pc.ontrack = (event) => {
        const stream = event.streams[0];
        if (!stream) return;
        element.srcObject = stream;
        const ctx = this.ctx();
        if (ctx) {
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          ctx.createMediaStreamSource(stream).connect(analyser);
          setTap('voice', analyser, 'realtime');
          voiceActive(Number.POSITIVE_INFINITY);
        }
      };
      for (const track of mic.getAudioTracks()) pc.addTrack(track, mic);
      const channel = pc.createDataChannel('oai-events');
      this.channel = channel;
      channel.onmessage = (message) => void this.handle(message.data);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const answer = await fetch(`https://api.openai.com/v1/realtime/calls?model=${encodeURIComponent(model)}`, {
        method: 'POST',
        body: offer.sdp ?? '',
        headers: { authorization: `Bearer ${clientSecret}`, 'content-type': 'application/sdp' },
      });
      if (!answer.ok) throw new Error(`SDP exchange failed (${answer.status})`);
      await pc.setRemoteDescription({ type: 'answer', sdp: await answer.text() });
      this.hooks.onStatus('live');
    } catch (error) {
      this.disconnect();
      this.hooks.onStatus('error', error instanceof Error ? error.message : 'Realtime failed');
    }
  }

  private async handle(raw: unknown): Promise<void> {
    if (typeof raw !== 'string') return;
    let event: { type?: string; name?: string; call_id?: string; arguments?: string; transcript?: string };
    try {
      event = JSON.parse(raw) as typeof event;
    } catch {
      return;
    }
    if (event.type === 'conversation.item.input_audio_transcription.completed' && event.transcript) this.hooks.onTranscript(event.transcript);
    if (event.type === 'response.function_call_arguments.done' && event.name === 'aios_command' && event.call_id) {
      let text = '';
      try {
        text = String((JSON.parse(event.arguments ?? '{}') as { text?: unknown }).text ?? '');
      } catch {
        text = '';
      }
      const say = text ? await this.hooks.onCommand(text) : 'I did not catch a command.';
      this.channel?.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: event.call_id, output: JSON.stringify({ say }) } }));
      this.channel?.send(JSON.stringify({ type: 'response.create' }));
    }
  }

  disconnect(): void {
    this.channel?.close();
    this.pc?.close();
    if (this.element) this.element.srcObject = null;
    this.pc = null;
    this.channel = null;
    this.element = null;
    voiceActive(0);
    this.restoreTap();
    this.hooks.onStatus('closed');
  }

  /** Set by the owner so the normal TTS analyser takes the voice tap back. */
  restoreTap: () => void = () => setTap('voice', null);
}
