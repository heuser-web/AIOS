import { afterEach, describe, expect, it, vi } from 'vitest';
import { getJarvis, loadSettings, setFocusedProject, setMode, updateSettings } from '@/lib/jarvis/store';
import { CommandRequestSchema } from '@aios/agents/events';

afterEach(() => vi.unstubAllGlobals());

describe('account-scoped browser preferences', () => {
  it('keeps callsign, voice, view and focus separate when founders share a browser', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }), location: { search: '' } });
    values.set('aios.settings', JSON.stringify({ callsign: 'Old local owner' }));
    loadSettings('Boss', 'roman');
    expect(getJarvis().settings.callsign).toBe('Boss');
    updateSettings({ callsign: 'Roman', voiceOutput: false });
    setMode('workbench');
    setFocusedProject('autoinherit');
    loadSettings('Jansen', 'jansen');
    expect(getJarvis().settings.callsign).toBe('Jansen');
    expect(getJarvis().settings.voiceOutput).toBe(true);
    expect(getJarvis().mode).toBe('hud');
    expect(getJarvis().focusedProjectId).toBeNull();
    updateSettings({ callsign: 'Chief' });
    loadSettings('Boss', 'roman');
    expect(getJarvis().settings.callsign).toBe('Roman');
    expect(getJarvis().settings.voiceOutput).toBe(false);
    expect(getJarvis().mode).toBe('workbench');
    expect(getJarvis().focusedProjectId).toBe('autoinherit');
    loadSettings('Boss');
  });

  it('accepts a founder question with quoted discussion while keeping a request cap', () => {
    expect(CommandRequestSchema.safeParse({ text: 'a'.repeat(3200), source: 'text' }).success).toBe(true);
    expect(CommandRequestSchema.safeParse({ text: 'a'.repeat(4001), source: 'text' }).success).toBe(false);
  });
});
