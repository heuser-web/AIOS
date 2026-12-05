import { describe, expect, it } from 'vitest';
import { BOOT_TIMING, bootChecks, bootChecksKey, bootProgress, shouldBoot } from '@/lib/jarvis/boot';
import { DEFAULT_SETTINGS, useJarvisStore, type JarvisState } from '@/lib/jarvis/store';

const cold = (): JarvisState => useJarvisStore.getInitialState();

function warm(patch: Partial<JarvisState> = {}): JarvisState {
  const status = {
    bootId: 'b1',
    killSwitch: { engaged: false, reason: null, since: null },
    router: { defaultRoute: { kind: 'local', provider: 'ollama', model: 'gemma4-aios', label: 'Local · Ollama gemma4-aios', reason: '' } },
    memory: { counts: { working: 2, episodic: 10, semantic: 30, procedural: 4, archival: 500 } },
    tools: [{ tier: 'APPROVAL_REQUIRED' }, { tier: 'AUTO' }, { tier: 'APPROVAL_REQUIRED' }],
    approvals: [],
  };
  const portfolio = {
    projects: [
      { name: 'GoMojo', activity: { rank: 2 } },
      { name: 'AutoInherit', activity: { rank: 1 } },
    ],
  };
  return {
    ...cold(),
    connection: 'online',
    status: status as unknown as JarvisState['status'],
    portfolio: portfolio as unknown as JarvisState['portfolio'],
    ttsEngines: { mac: true, elevenlabs: false, browser: true },
    stt: { capture: true, state: 'ready', model: 'onnx-community/whisper-base.en', error: null },
    webgl: 'ok',
    ...patch,
  };
}

const byId = (s: JarvisState) => Object.fromEntries(bootChecks(s).map((c) => [c.id, c]));

describe('boot self-test', () => {
  it('reports every subsystem as pending before anything has loaded', () => {
    const checks = bootChecks(cold());
    expect(checks).toHaveLength(8);
    expect(checks.every((c) => c.state === 'pending')).toBe(true);
  });

  it('reads the live values once the subsystems answer', () => {
    const c = byId(warm());
    expect(c.bus).toMatchObject({ state: 'ok', value: 'EVENT STREAM LINKED' });
    expect(c.router).toMatchObject({ state: 'ok', value: 'LOCAL · GEMMA4-AIOS' });
    expect(c.memory).toMatchObject({ state: 'ok', value: '5 TIERS · 546 RECORDS' });
    expect(c.portfolio).toMatchObject({ state: 'ok', value: '2 PROJECTS · AUTOINHERIT #1' });
    expect(c.voice).toMatchObject({ state: 'ok', value: 'DANIEL · MACOS' });
    expect(c.stt).toMatchObject({ state: 'ok', value: 'WHISPER-BASE.EN · ON-DEVICE' });
    expect(c.renderer).toMatchObject({ state: 'ok', value: 'WEBGL2 · BLOOM' });
    expect(c.policy).toMatchObject({ state: 'ok', value: 'ARMED · 2 TOOLS GATED' });
  });

  it('says so when a subsystem is degraded instead of claiming OK', () => {
    const base = warm();
    const engaged = { ...base.status!, killSwitch: { engaged: true, reason: 'test', since: 1 } };
    const c = byId(
      warm({
        connection: 'offline',
        webgl: 'fallback',
        stt: { capture: true, state: 'error', model: null, error: 'no model' },
        recognition: false,
        status: engaged,
      }),
    );
    expect(c.bus?.state).toBe('fail');
    expect(c.renderer).toMatchObject({ state: 'warn', value: '2D FALLBACK' });
    expect(c.stt).toMatchObject({ state: 'warn', value: 'UNAVAILABLE' });
    expect(c.policy).toMatchObject({ state: 'fail', value: 'KILL SWITCH ENGAGED' });
  });

  it('gives a primitive selector key that only changes when a line changes', () => {
    const a = warm();
    expect(bootChecksKey(a)).toBe(bootChecksKey(warm()));
    expect(bootChecksKey(a)).not.toBe(bootChecksKey(warm({ webgl: 'fallback' })));
  });
});

describe('boot clock', () => {
  it('holds the cortex unformed at the gate and assembles it after the hit', () => {
    expect(bootProgress({ phase: 'gate', at: 0 }, 99_999)).toBe(0);
    const at = 1_000;
    expect(bootProgress({ phase: 'ignite', at }, at + BOOT_TIMING.hitMs - 1)).toBe(0);
    expect(bootProgress({ phase: 'ignite', at }, at + BOOT_TIMING.hitMs + BOOT_TIMING.assembleMs / 2)).toBeCloseTo(0.5);
    expect(bootProgress({ phase: 'ignite', at }, at + BOOT_TIMING.hitMs + BOOT_TIMING.assembleMs + 1)).toBe(1);
    expect(bootProgress({ phase: 'done', at: 0 }, 0)).toBe(1);
  });

  it('never ends the sequence before the cortex has finished assembling', () => {
    expect(BOOT_TIMING.doneMs).toBeGreaterThanOrEqual(BOOT_TIMING.hitMs + BOOT_TIMING.assembleMs);
    expect(BOOT_TIMING.greetMs).toBeLessThan(BOOT_TIMING.doneMs);
  });

  it('skips under reduced motion, when switched off, or with ?boot=skip', () => {
    expect(shouldBoot(DEFAULT_SETTINGS, '')).toBe(true);
    expect(shouldBoot({ ...DEFAULT_SETTINGS, reducedMotion: true }, '')).toBe(false);
    expect(shouldBoot({ ...DEFAULT_SETTINGS, bootSequence: false }, '')).toBe(false);
    expect(shouldBoot(DEFAULT_SETTINGS, '?boot=skip')).toBe(false);
    expect(shouldBoot(DEFAULT_SETTINGS, '?mode=hud')).toBe(true);
  });
});
