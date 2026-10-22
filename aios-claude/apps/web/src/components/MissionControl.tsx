'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { JarvisController } from '@/lib/jarvis/controller';
import { getJarvis, loadSettings, setFocusedProject, setJarvis, useJarvisStore } from '@/lib/jarvis/store';
import { BootSequence } from './jarvis/BootSequence';
import { CommandDock } from './jarvis/CommandDock';
import { CommandPalette } from './jarvis/CommandPalette';
import { LeftWing } from './jarvis/LeftWing';
import { KillOverlay, LobeInspector, ShortcutHelp, Toasts } from './jarvis/Overlays';
import { RightWing } from './jarvis/RightWing';
import { SettingsPanel } from './jarvis/SettingsPanel';
import { TopBar } from './jarvis/TopBar';
import { ControllerProvider, useRenderCount } from './jarvis/ui';
import { FounderWorkspace } from './jarvis/FounderWorkspace';
import { Workbench } from './jarvis/Workbench';

// The WebGL brain loads on the client only; the HUD is usable while it initialises.
const NeuralBrainCore = dynamic(() => import('./jarvis/NeuralBrainCore'), {
  ssr: false,
  loading: () => <div className="brain-loading" role="status">Constructing neural geometry…</div>,
});

function isTyping(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);
}

/** Space talks even from the command box, as long as nothing has been typed there. */
function inEmptyCommandBox(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLInputElement && el.id === 'command-input' && el.value.trim() === '';
}

function useHotkeys(controller: JarvisController | null): void {
  useEffect(() => {
    if (!controller) return;
    let talking = false;
    const down = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && event.shiftKey && key === 'k') {
        event.preventDefault();
        void controller.setKillSwitch(!getJarvis().killSwitch.engaged);
        return;
      }
      if (mod && !event.shiftKey && key === 'k') {
        event.preventDefault();
        setJarvis((s) => ({ paletteOpen: !s.paletteOpen }));
        return;
      }
      const state = getJarvis();
      if (event.key === 'Escape') {
        if (state.paletteOpen || state.settingsOpen || state.shortcutsOpen) setJarvis({ paletteOpen: false, settingsOpen: false, shortcutsOpen: false });
        else if (controller.voice.utteranceMode) controller.cancelListening();
        else controller.voice.stopSpeaking();
        return;
      }
      if (event.code === 'Space' && talking) {
        event.preventDefault(); // key repeat while held must not type spaces
        return;
      }
      if (state.paletteOpen || state.settingsOpen || state.shortcutsOpen) return;
      if (isTyping() && !(event.code === 'Space' && !mod && inEmptyCommandBox())) return;
      if (event.key === '?') {
        event.preventDefault();
        setJarvis({ shortcutsOpen: true });
        return;
      }
      if (event.key === '/') {
        event.preventDefault();
        document.getElementById('command-input')?.focus();
        return;
      }
      // Bare digits (browsers reserve ⌘1…9 for tabs): 1–8 toggles focus on that rank's project.
      if (!mod && !event.altKey && /^[1-8]$/.test(event.key)) {
        const registry = state.portfolio?.projects.filter((p) => p.source !== 'cursor') ?? [];
        const project = registry[Number(event.key) - 1];
        if (project) {
          event.preventDefault();
          setFocusedProject(state.focusedProjectId === project.id ? null : project.id);
          return;
        }
      }
      if (event.code === 'Space' && !event.repeat && !mod) {
        const el = document.activeElement;
        // Keyboard users still activate focused buttons with Space.
        if (el instanceof HTMLButtonElement || (el instanceof HTMLElement && el.getAttribute('role') === 'tab')) return;
        event.preventDefault();
        talking = true;
        controller.talkPress();
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === 'Space' && talking) {
        event.preventDefault();
        talking = false;
        controller.talkRelease();
      }
    };
    // Alt-tabbing away mid-hold never delivers the keyup.
    const blur = () => {
      if (!talking) return;
      talking = false;
      controller.talkRelease();
    };
    // Mouse clicks shouldn't leave focus on a button (that would swallow push-to-talk).
    const pointerUp = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      const target = (event.target as HTMLElement | null)?.closest('button');
      if (target) window.setTimeout(() => target.blur(), 0);
    };
    const unlock = () => controller.unlockAudio();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    window.addEventListener('pointerup', pointerUp);
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointerdown', unlock);
    };
  }, [controller]);
}

export default function MissionControl({ token, callsign, owner, hosted, memberId, crmUrl }: { token: string; callsign: string; owner: string; hosted: boolean; memberId?: string; crmUrl?: string }) {
  useRenderCount('MissionControl');
  const [controller, setController] = useState<JarvisController | null>(null);
  const mode = useJarvisStore((s) => s.mode);
  const unlocked = useJarvisStore((s) => s.audioUnlocked);
  const boot = useJarvisStore((s) => s.boot.phase);
  const hasTeam = useJarvisStore((s) => s.team !== null);

  useEffect(() => {
    loadSettings(callsign, hosted ? memberId : undefined);
    setJarvis({ hosted, ...(hosted ? { boot: { phase: 'done', at: 0 } as const } : {}) });
    const instance = new JarvisController(token, hosted);
    setController(instance);
    void instance.start();
    const settings = getJarvis().settings;
    if (settings.continuous) instance.voice.setContinuous(true);
    return () => {
      instance.dispose();
    };
  }, [token, callsign, hosted, memberId]);

  useHotkeys(controller);

  if (hosted) return (
    <ControllerProvider value={controller}>
      <FounderWorkspace owner={owner} {...(crmUrl ? { crmUrl } : {})} />
      <Toasts />
    </ControllerProvider>
  );

  return (
    <ControllerProvider value={controller}>
      <div className={`app-root mode-${mode} boot-${boot}${hasTeam ? ' has-team' : ''}`} data-owner={owner}>
        {mode === 'hud' ? (
          <div className="hud">
            <div className="brain-layer">
              <NeuralBrainCore />
            </div>
            <TopBar />
            <LeftWing />
            <RightWing />
            <LobeInspector />
            <CommandDock />
          </div>
        ) : (
          <div className="wb-shell">
            <TopBar />
            <Workbench />
            <CommandDock />
          </div>
        )}
        {!unlocked && boot === 'done' && (
          <button type="button" className="engage-hint" onClick={() => controller?.unlockAudio()}>
            Click anywhere to engage J.A.R.V.I.S.’s voice
          </button>
        )}
        <CommandPalette />
        <ShortcutHelp />
        <SettingsPanel />
        <Toasts />
        <KillOverlay />
        {boot !== 'done' && <BootSequence owner={owner} />}
      </div>
    </ControllerProvider>
  );
}
