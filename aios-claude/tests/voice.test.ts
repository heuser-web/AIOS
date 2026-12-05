import { describe, expect, it } from 'vitest';
import { parseIntent } from '@aios/agents/intents';
import { correctTranscript } from '@aios/agents/speech';
import { encodeWav, meterLevel, parseWav, resampleTo16k, WHISPER_RATE } from '@/lib/jarvis/pcm';
import { freshVad, vadStep, type VadState } from '@/lib/jarvis/recorder';
import { micErrorMessage, recognitionErrorMessage } from '@/lib/jarvis/voice-engine';

const projects: Record<string, string> = { autoinherit: 'autoinherit', 'auto inherit': 'autoinherit', gomojo: 'gomojo', 'go mojo': 'gomojo', roblox: 'roblox', 'investor council': 'goinvesting' };
const findProject = (text: string) => Object.entries(projects).find(([name]) => text.toLowerCase().includes(name))?.[1];

describe('speech vocabulary corrections', () => {
  // Every left-hand side is something local Whisper actually produced from the spoken command.
  it.each([
    ['Jarvis, breathe me.', 'Jarvis, brief me.', { kind: 'brief' }],
    ['Javis, brief me.', 'Jarvis, brief me.', { kind: 'brief' }],
    ['Check ENV Drifting Auto Inherit.', 'Check env drift in AutoInherit.', { kind: 'env_drift', project: 'autoinherit' }],
    ['Check ENV Drith in Auto Inherit.', 'Check env drift in AutoInherit.', { kind: 'env_drift', project: 'autoinherit' }],
    ['How should I commit the roadblocks kit?', 'How should I commit the Roblox kit?', { kind: 'commit_plan', project: 'roblox' }],
    ['Status on Gomorrah.', 'Status on GoMojo.', { kind: 'project_status', project: 'gomojo' }],
    ['Run the neuro diagnostic.', 'Run the neural diagnostic.', { kind: 'diagnostic' }],
    ['Is the investor counsel up?', 'Is the Investor Council up?', { kind: 'services' }],
  ])('%s → %s', (heard, corrected, intent) => {
    const text = correctTranscript(heard);
    expect(text).toBe(corrected);
    expect(parseIntent(text, { findProject })).toEqual(intent);
  });

  it('canonicalizes configured project names and aliases', () => {
    const list = [{ name: 'GoInvesting', aliases: ['go investing'] }, { name: 'IS101' }];
    expect(correctTranscript('status on go investing', list)).toBe('status on GoInvesting');
    expect(correctTranscript('open i.s. 101 notes', list)).toBe('open IS101 notes');
  });

  it('leaves ordinary sentences alone and collapses a bare wake word', () => {
    expect(correctTranscript('Run the AutoInherit tests')).toBe('Run the AutoInherit tests');
    expect(correctTranscript('What should I focus on today?')).toBe('What should I focus on today?');
    expect(correctTranscript('Jarvis.')).toBe('Jarvis');
  });
});

describe('PCM helpers', () => {
  const tone = (hz: number, rate: number, seconds: number, amp = 0.5) => Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));
  const rms = (s: Float32Array) => Math.sqrt(s.reduce((sum, v) => sum + v * v, 0) / s.length);
  const crossings = (s: Float32Array) => s.reduce((n, v, i) => (i > 0 && (s[i - 1] as number) < 0 && v >= 0 ? n + 1 : n), 0);

  it('round-trips 16-bit WAV', () => {
    const input = tone(440, WHISPER_RATE, 0.25);
    const decoded = parseWav(new Uint8Array(encodeWav(input, WHISPER_RATE)));
    expect(decoded.sampleRate).toBe(WHISPER_RATE);
    expect(decoded.samples.length).toBe(input.length);
    for (let i = 0; i < input.length; i += 97) expect(decoded.samples[i]).toBeCloseTo(input[i] as number, 3);
  });

  it('mixes float32 stereo down to mono', () => {
    const frames = 4;
    const bytes = new Uint8Array(44 + frames * 8);
    const view = new DataView(bytes.buffer);
    const tag = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    tag(0, 'RIFF');
    view.setUint32(4, 36 + frames * 8, true);
    tag(8, 'WAVE');
    tag(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 3, true);
    view.setUint16(22, 2, true);
    view.setUint32(24, 48_000, true);
    view.setUint32(28, 48_000 * 8, true);
    view.setUint16(32, 8, true);
    view.setUint16(34, 32, true);
    tag(36, 'data');
    view.setUint32(40, frames * 8, true);
    for (let i = 0; i < frames; i += 1) {
      view.setFloat32(44 + i * 8, 0.5, true);
      view.setFloat32(48 + i * 8, -0.25, true);
    }
    const decoded = parseWav(bytes);
    expect(decoded.channels).toBe(2);
    expect([...decoded.samples]).toEqual([0.125, 0.125, 0.125, 0.125]);
  });

  it('rejects files that are not WAV', () => {
    expect(() => parseWav(new TextEncoder().encode('definitely not audio, just some text padding it out'))).toThrow(/Not a WAV/);
  });

  it.each([48_000, 44_100, 22_050, 8_000])('resamples %i Hz to 16 kHz, keeping pitch and level', (rate) => {
    const input = tone(440, rate, 1);
    const out = resampleTo16k(input, rate);
    expect(Math.abs(out.length - WHISPER_RATE)).toBeLessThanOrEqual(1);
    expect(crossings(out)).toBeGreaterThanOrEqual(438);
    expect(crossings(out)).toBeLessThanOrEqual(442);
    expect(rms(out)).toBeGreaterThan(rms(input) * 0.9);
  });

  it('maps RMS onto a -60…-12 dBFS meter', () => {
    expect(meterLevel(0)).toBe(0);
    expect(meterLevel(0.001)).toBeCloseTo(0, 5);
    expect(meterLevel(0.5)).toBe(1);
    expect(meterLevel(0.01)).toBeCloseTo(0.417, 2);
  });
});

describe('voice activity detection', () => {
  const BLOCK_MS = (1024 / 48_000) * 1000;
  /** Feeds a sequence of [rms, ms] spans; returns when the end-of-speech fired (ms) and the final state. */
  const run = (spans: Array<[number, number]>, endSilenceMs = 900) => {
    let state: VadState = freshVad();
    let t = 0;
    let endedAt: number | null = null;
    for (const [level, ms] of spans) {
      for (let elapsed = 0; elapsed < ms; elapsed += BLOCK_MS) {
        const step = vadStep(state, level, BLOCK_MS, endSilenceMs);
        state = step.state;
        t += BLOCK_MS;
        if (step.ended && endedAt === null) endedAt = t;
      }
    }
    return { endedAt, state };
  };
  // Speech is syllables with brief dips between them, as a real voice is.
  const speech = (ms: number, level = 0.08, dip = 0.006): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    for (let t = 0; t < ms; t += 240) out.push([level, 180], [dip, 60]);
    return out;
  };

  it('ignores a quiet room', () => {
    const { endedAt, state } = run([[0.002, 5_000]]);
    expect(state.heard).toBe(false);
    expect(endedAt).toBeNull();
  });

  it('ends ~0.9 s after you stop talking', () => {
    const { endedAt, state } = run([[0.002, 500], ...speech(1_200), [0.002, 2_000]]);
    expect(state.heard).toBe(true);
    expect(endedAt).not.toBeNull();
    const speechEnd = 500 + Math.ceil(1_200 / 240) * 240;
    expect(endedAt as number).toBeGreaterThan(speechEnd + 800);
    expect(endedAt as number).toBeLessThan(speechEnd + 1_100);
  });

  it('hears a voice that starts the instant the mic opens', () => {
    const { endedAt, state } = run([...speech(1_500), [0.002, 1_500]]);
    expect(state.heard).toBe(true);
    expect(endedAt).not.toBeNull();
  });

  it('keeps listening through a sentence spoken quietly over a fan', () => {
    const { endedAt, state } = run([[0.015, 600], ...speech(3_000, 0.06, 0.016), [0.015, 1_500]]);
    expect(state.heard).toBe(true);
    expect(endedAt as number).toBeGreaterThan(600 + 3_000);
  });

  it('does not mistake keyboard clicks for speech', () => {
    const clicks: Array<[number, number]> = [];
    for (let i = 0; i < 12; i += 1) clicks.push([0.2, BLOCK_MS], [0.002, 300]);
    expect(run([[0.002, 300], ...clicks]).state.heard).toBe(false);
  });

  it('does not let a click in the trailing silence postpone the end', () => {
    const base = run([[0.002, 300], ...speech(960), [0.002, 2_000]]).endedAt as number;
    const clicked = run([[0.002, 300], ...speech(960), [0.002, 400], [0.25, BLOCK_MS], [0.002, 2_000]]).endedAt as number;
    expect(Math.abs(clicked - base)).toBeLessThan(BLOCK_MS * 2);
  });
});

describe('listening error messages say what to fix', () => {
  it('Safari without Dictation points to the setting and to local Whisper', () => {
    expect(recognitionErrorMessage('service-not-allowed', true)).toMatch(/Dictation/);
    expect(recognitionErrorMessage('service-not-allowed', true)).toMatch(/Local Whisper/);
    expect(recognitionErrorMessage('service-not-allowed', false)).toMatch(/Local Whisper/);
  });

  it('a blocked microphone names both the browser and the macOS permission', () => {
    expect(micErrorMessage('NotAllowedError')).toMatch(/address bar|Settings for This Website/);
    expect(micErrorMessage('NotAllowedError')).toMatch(/Privacy & Security/);
    expect(micErrorMessage('NotFoundError')).toMatch(/No microphone/);
    expect(recognitionErrorMessage('network', false)).toMatch(/offline/);
  });
});
