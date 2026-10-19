import { describe, expect, it } from 'vitest';
import { computeBands, writeBins } from '@/lib/jarvis/audio';
import { createLineSplitter } from '@/lib/jarvis/ndjson';
import { deriveSystemState } from '@/lib/jarvis/store';
import type { ApprovalCard } from '@aios/agents/events';

describe('NDJSON splitter', () => {
  it('reassembles lines split across arbitrary chunks', () => {
    const lines: string[] = [];
    const s = createLineSplitter((l) => lines.push(l));
    s.push('{"a":1}\n{"b":');
    s.push('2}\n\n{"c"');
    s.push(':"x\\ny"}');
    s.end();
    expect(lines.map((l) => JSON.parse(l))).toEqual([{ a: 1 }, { b: 2 }, { c: 'x\ny' }]);
  });
});

describe('audio analysis', () => {
  const sampleRate = 48_000;
  const fft = 512;
  const bins = (fill: (hz: number) => number) => Uint8Array.from({ length: fft / 2 }, (_, i) => fill((i * sampleRate) / fft));

  it('separates a bass-heavy voice from a treble-heavy hiss', () => {
    const voice = computeBands(bins((hz) => (hz > 90 && hz < 320 ? 230 : 20)), sampleRate, fft);
    const hiss = computeBands(bins((hz) => (hz > 2_500 && hz < 7_500 ? 230 : 20)), sampleRate, fft);
    expect(voice.bass).toBeGreaterThan(0.6);
    expect(voice.treble).toBeLessThan(0.1);
    expect(hiss.treble).toBeGreaterThan(0.6);
    expect(hiss.bass).toBeLessThan(0.1);
  });

  it('gates silence to zero', () => {
    expect(computeBands(bins(() => 10), sampleRate, fft)).toEqual({ bass: 0, treble: 0, level: 0 });
  });

  it('writes peaks into the stable buffer in place', () => {
    const out = new Float32Array(64);
    const ref = out;
    writeBins(Uint8Array.from({ length: 256 }, (_, i) => (i === 4 ? 255 : 0)), out);
    expect(out).toBe(ref);
    expect(out[2]).toBe(1);
  });
});

describe('system state precedence', () => {
  const card = { id: 'apv_1' } as ApprovalCard;
  it('approval lock outranks runtime, but listening/speaking show through it', () => {
    expect(deriveSystemState({ pendingApprovals: [], voiceState: 'IDLE', runtimeState: 'IDLE' })).toBe('IDLE');
    expect(deriveSystemState({ pendingApprovals: [], voiceState: 'IDLE', runtimeState: 'EXECUTING' })).toBe('EXECUTING');
    expect(deriveSystemState({ pendingApprovals: [card], voiceState: 'IDLE', runtimeState: 'EXECUTING' })).toBe('APPROVAL_LOCK');
    expect(deriveSystemState({ pendingApprovals: [card], voiceState: 'LISTENING', runtimeState: 'IDLE' })).toBe('LISTENING');
    expect(deriveSystemState({ pendingApprovals: [], voiceState: 'SPEAKING', runtimeState: 'THINKING' })).toBe('SPEAKING');
  });
});
