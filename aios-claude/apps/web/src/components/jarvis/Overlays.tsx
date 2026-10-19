'use client';

import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { LOBE_META, LOBES, type Lobe } from '@aios/agents/events';
import { EMPTY, dismissToast, setJarvis, useJarvisStore } from '@/lib/jarvis/store';
import { relativeTime } from '@/lib/jarvis/format';
import { Info, Keyboard, Power, TriangleAlert, X } from './icons';
import { Dot, Kbd, useController } from './ui';

const SHORTCUTS: Array<{ keys: string; does: string }> = [
  { keys: '⌘K', does: 'Command palette' },
  { keys: '⌘⇧K', does: 'Kill switch' },
  { keys: 'Space (hold)', does: 'Push-to-talk; release to send' },
  { keys: '/', does: 'Focus the command box' },
  { keys: '1–8', does: 'Focus that rank’s project; same digit clears' },
  { keys: 'Esc', does: 'Close layer · cancel listening · stop speaking' },
  { keys: '?', does: 'This overlay' },
];

/** The keyboard map behind "?" — one place, so the overlay and the docs cannot drift apart. */
export function ShortcutHelp() {
  const open = useJarvisStore((s) => s.shortcutsOpen);
  if (!open) return null;
  return (
    <div className="overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && setJarvis({ shortcutsOpen: false })}>
      <div className="palette shortcuts" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <h2 className="subhead"><Keyboard size={13} aria-hidden /> Keyboard</h2>
        <ul className="shortcut-list">
          {SHORTCUTS.map((s) => (
            <li key={s.keys}>
              <Kbd>{s.keys}</Kbd>
              <span>{s.does}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function Toasts() {
  const toasts = useJarvisStore((s) => s.toasts);
  useEffect(() => {
    if (!toasts.length) return;
    const timers = toasts.map((t) => window.setTimeout(() => dismissToast(t.id), t.severity === 'critical' ? 14_000 : 8_000));
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [toasts]);
  return (
    <div className="toasts" aria-live="assertive">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} className={`toast toast-${t.severity}`} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.22 }} style={t.lobe ? { ['--lobe' as string]: LOBE_META[t.lobe].color } : undefined}>
            {t.severity === 'info' ? <Info size={14} aria-hidden /> : <TriangleAlert size={14} aria-hidden />}
            <span>{t.text}</span>
            <button type="button" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
              <X size={12} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function KillOverlay() {
  const controller = useController();
  const kill = useJarvisStore((s) => s.killSwitch);
  if (!kill.engaged) return null;
  return (
    <div className="kill-overlay" role="alert">
      <div className="kill-card">
        <Power size={22} aria-hidden />
        <div>
          <strong>KILL SWITCH ENGAGED</strong>
          <p>Every running task was aborted, pending approvals were voided, and nothing executes until you release it.{kill.reason ? ` (${kill.reason})` : ''}</p>
        </div>
        <button type="button" onClick={() => void controller?.setKillSwitch(false)}>
          Release <Kbd>⌘⇧K</Kbd>
        </button>
      </div>
    </div>
  );
}

const TAB_FOR: Record<Lobe, 'trace' | 'memory' | 'routines'> = { orchestrator: 'trace', coding: 'trace', research: 'trace', memory: 'memory', operations: 'routines' };

/** Lobe legend (keyboard-accessible selection), hover tooltip and the selected lobe's inspector. */
export function LobeInspector() {
  const selected = useJarvisStore((s) => s.selectedLobe);
  const hovered = useJarvisStore((s) => s.hoveredLobe);
  const active = useJarvisStore((s) => s.activeLobes);
  const runs = useJarvisStore((s) => s.runs);
  const counts = useJarvisStore((s) => s.status?.memory.counts ?? null);
  const routines = useJarvisStore((s) => s.status?.routines ?? EMPTY);
  const steps = selected ? runs.flatMap((r) => r.steps.filter((st) => st.lobe === selected)).sort((a, b) => b.startedAt - a.startedAt).slice(0, 5) : [];
  const shown = hovered && hovered !== selected ? hovered : null;
  return (
    <>
      <div className="lobe-legend" role="toolbar" aria-label="Brain regions">
        {LOBES.map((l) => (
          <button key={l} type="button" aria-pressed={selected === l} className={`lobe-chip${selected === l ? ' is-on' : ''}`} style={{ ['--lobe' as string]: LOBE_META[l].color }} onClick={() => setJarvis({ selectedLobe: selected === l ? null : l, leftTab: TAB_FOR[l] })} onMouseEnter={() => setJarvis({ hoveredLobe: l })} onMouseLeave={() => setJarvis({ hoveredLobe: null })} title={`${LOBE_META[l].region} · ${LOBE_META[l].worker}`}>
            <Dot color={LOBE_META[l].color} pulse={Date.now() - (active[l] ?? 0) < 2_000} />
            {LOBE_META[l].label}
          </button>
        ))}
      </div>
      {shown && (
        <div className="lobe-tooltip" style={{ ['--lobe' as string]: LOBE_META[shown].color }} role="tooltip">
          <span className="mono">{LOBE_META[shown].region.toUpperCase()}</span>
          <strong>{LOBE_META[shown].worker}</strong>
          <span>{active[shown] ? `last fired ${relativeTime(active[shown])}` : 'idle this session'}</span>
        </div>
      )}
      {selected && (
        <div className="lobe-card" style={{ ['--lobe' as string]: LOBE_META[selected].color }}>
          <header>
            <Dot color={LOBE_META[selected].color} pulse />
            <div>
              <span className="mono">{LOBE_META[selected].region.toUpperCase()}</span>
              <strong>{LOBE_META[selected].worker}</strong>
            </div>
            <button type="button" className="icon-button" aria-label="Close inspector" onClick={() => setJarvis({ selectedLobe: null })}>
              <X size={13} />
            </button>
          </header>
          {selected === 'memory' && counts ? (
            <ul className="lobe-stats">
              {Object.entries(counts).map(([tier, n]) => (
                <li key={tier}>
                  <span>{tier}</span>
                  <span className="mono">{n}</span>
                </li>
              ))}
            </ul>
          ) : selected === 'operations' ? (
            <ul className="lobe-stats">
              {routines.map((r) => (
                <li key={r.id}>
                  <span>{r.title}</span>
                  <span className="mono">{r.lastStatus ?? '—'}</span>
                </li>
              ))}
            </ul>
          ) : steps.length ? (
            <ul className="lobe-steps">
              {steps.map((st) => (
                <li key={st.id} className={`step-${st.status}`}>
                  <span>{st.title}</span>
                  <span className="mono">{st.endedAt ? `${st.endedAt - st.startedAt} ms` : st.status}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="note">No {LOBE_META[selected].label.toLowerCase()} activity yet this session. The trace is filtered to this worker.</p>
          )}
        </div>
      )}
    </>
  );
}
