'use client';

import { useEffect, useRef, useState } from 'react';
import type { RoutePreference } from '@aios/agents/events';
import { compactNumber, formatUsd } from '@/lib/jarvis/format';
import { deriveSystemState, setFocusedProject, setMode, unreadTeam, updateSettings, useJarvisStore } from '@/lib/jarvis/store';
import { Cpu, LayoutDashboard, LogOut, Orbit, Power, Settings2 } from './icons';
import { Kbd, useController, useRenderCount } from './ui';
import { Waveform } from './Waveform';

const STATE_TEXT = {
  IDLE: 'AWAITING COMMAND',
  LISTENING: 'LISTENING',
  THINKING: 'THINKING',
  SPEAKING: 'SPEAKING',
  EXECUTING: 'EXECUTING',
  APPROVAL_LOCK: 'AUTHORIZATION REQUIRED',
} as const;

const ROUTES: Array<{ id: RoutePreference; label: string; hint: string }> = [
  { id: 'auto', label: 'Auto', hint: 'Local first; cloud only for open questions, if opted in' },
  { id: 'local', label: 'Local only', hint: 'Ollama on this Mac — zero API spend' },
  { id: 'cloud', label: 'Cloud', hint: 'Opted-in cloud model, budget-capped' },
  { id: 'deterministic', label: 'Deterministic', hint: 'Templates only — no model calls' },
];

function RouterBadge() {
  const route = useJarvisStore((s) => s.modelRoute ?? s.status?.router.defaultRoute ?? null);
  const router = useJarvisStore((s) => s.status?.router ?? null);
  const preference = useJarvisStore((s) => s.settings.route);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  const kind = route?.kind ?? 'deterministic';
  return (
    <div className="router" ref={ref}>
      <button type="button" className={`router-badge router-${kind}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} title={route?.reason ?? 'Model router'}>
        <Cpu size={13} aria-hidden />
        <span className="router-label">{route?.label ?? 'RESOLVING ROUTE'}</span>
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-head">Model router</div>
          {ROUTES.map((r) => (
            <button key={r.id} type="button" role="menuitemradio" aria-checked={preference === r.id} className={`menu-item${preference === r.id ? ' is-on' : ''}`} onClick={() => { updateSettings({ route: r.id }); setOpen(false); }}>
              <span>{r.label}</span>
              <small>{r.hint}</small>
            </button>
          ))}
          {router && (
            <div className="menu-foot">
              <div>Local: {router.local.available ? `${router.local.chatModel ?? '—'} · coder ${router.local.codeModel ?? '—'}` : 'Ollama offline'}</div>
              <div>Cloud: {router.cloud.configured ? `${router.cloud.provider} · ${router.cloud.model}` : router.cloud.note}</div>
              <div>Budget: {formatUsd(router.budget.spentUsd)} of {formatUsd(router.budget.capUsd)} this session</div>
              {route?.reason && <div>Last route: {route.reason}</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The project the HUD is oriented around; digits 1–8 toggle it, clicking the chip clears it. */
function FocusChip() {
  const focusedId = useJarvisStore((s) => s.focusedProjectId);
  const portfolio = useJarvisStore((s) => s.portfolio);
  const project = focusedId ? portfolio?.projects.find((p) => p.id === focusedId) : undefined;
  if (!project) return null;
  return (
    <button
      type="button"
      className="focus-chip"
      style={{ ['--accent' as string]: project.accent }}
      title={`Focused on ${project.name} — press ${project.activity.rank} again (or click) to clear`}
      onClick={() => setFocusedProject(null)}
    >
      <span className="focus-dot" aria-hidden />
      <span className="focus-name">{project.name}</span>
    </button>
  );
}

function CostTicker() {
  const usage = useJarvisStore((s) => s.status?.router.usage ?? null);
  const session = useJarvisStore((s) => s.session);
  const usd = Math.max(usage?.usd ?? 0, session.usd);
  const local = Math.max((usage?.localInputTokens ?? 0) + (usage?.localOutputTokens ?? 0), session.localTokens);
  const cloud = Math.max((usage?.cloudInputTokens ?? 0) + (usage?.cloudOutputTokens ?? 0), session.cloudTokens);
  return (
    <div className="cost" title="Actual spend from provider usage. Local inference is free; cloud is capped per server session.">
      <span className="cost-usd">{formatUsd(usd)}</span>
      <span className="cost-sub">{compactNumber(local)} local · {compactNumber(cloud)} cloud tok</span>
    </div>
  );
}

/** The team and who is on: one click opens the founders' board; hosted, it also signs out. */
function TeamChip() {
  const controller = useController();
  const team = useJarvisStore((s) => s.team);
  const hosted = useJarvisStore((s) => s.hosted);
  const unread = useJarvisStore((s) => unreadTeam(s).length);
  if (!team) return null;
  const me = team.members.find((m) => m.id === team.me);
  const mates = team.members.filter((m) => m.id !== team.me);
  return (
    <div className="team-chip">
      <button type="button" className="team-chip-main" onClick={() => useJarvisStore.setState({ leftTab: 'team', mode: 'hud' })} title="Open the founders’ board">
        <span className="team-chip-name">{team.name}</span>
        {mates.map((m) => (
          <span key={m.id} className={`team-chip-mate${team.online.includes(m.id) ? ' is-online' : ''}`} title={team.online.includes(m.id) ? `${m.name} is online` : `${m.name} is away`}>
            {m.name}
          </span>
        ))}
        {unread > 0 && <span className="tab-badge" aria-label={`${unread} unread`}>{unread}</span>}
      </button>
      {hosted && (
        <button type="button" className="icon-button" aria-label={`Sign out${me ? ` ${me.name}` : ''}`} title={`Signed in as ${me?.name ?? 'a founder'} · sign out`} onClick={() => void controller?.signOut()}>
          <LogOut size={14} />
        </button>
      )}
    </div>
  );
}

export function TopBar() {
  useRenderCount('TopBar');
  const controller = useController();
  const system = useJarvisStore(deriveSystemState);
  const connection = useJarvisStore((s) => s.connection);
  const kill = useJarvisStore((s) => s.killSwitch.engaged);
  const locked = useJarvisStore((s) => s.pendingApprovals.length > 0);
  const running = useJarvisStore((s) => {
    const run = s.runs.find((r) => r.runId === s.currentRunId);
    return run ? run.steps.filter((st) => st.status === 'running').length : 0;
  });
  const mode = useJarvisStore((s) => s.mode);
  const status = kill ? 'HALTED' : connection === 'offline' ? 'OFFLINE' : locked ? 'LOCKED' : connection === 'connecting' ? 'LINKING' : 'ONLINE';
  const tone = kill || locked ? 'alert' : connection !== 'online' ? 'dim' : system === 'IDLE' ? 'ok' : 'busy';
  const label = kill ? 'KILL SWITCH ENGAGED' : locked && system !== 'LISTENING' && system !== 'SPEAKING' ? STATE_TEXT.APPROVAL_LOCK : `${STATE_TEXT[system]}${system === 'EXECUTING' && running ? ` · ${running} STEP${running === 1 ? '' : 'S'}` : ''}`;
  return (
    <header className="topbar" role="banner">
      <div className="topbar-left">
        <div className={`status-badge tone-${tone}`} role="status" aria-live="polite">
          <span className="status-dot" aria-hidden />
          <span className="status-name">J.A.R.V.I.S.</span>
          <span className="status-sep">//</span>
          <span className="status-text">{status}</span>
        </div>
        <Waveform />
      </div>
      <div className={`topbar-state tone-${tone}`} aria-live="polite">{label}</div>
      <div className="topbar-right">
        <TeamChip />
        <FocusChip />
        <RouterBadge />
        <CostTicker />
        <div className="mode-toggle" role="group" aria-label="View mode">
          <button type="button" aria-pressed={mode === 'hud'} className={mode === 'hud' ? 'is-on' : ''} onClick={() => setMode('hud')} title="HUD mode">
            <Orbit size={13} aria-hidden /> HUD
          </button>
          <button type="button" aria-pressed={mode === 'workbench'} className={mode === 'workbench' ? 'is-on' : ''} onClick={() => setMode('workbench')} title="Workbench mode">
            <LayoutDashboard size={13} aria-hidden /> Workbench
          </button>
        </div>
        <button type="button" className="icon-button" aria-label="Voice and display settings" onClick={() => useJarvisStore.setState({ settingsOpen: true })}>
          <Settings2 size={15} />
        </button>
        <button type="button" className={`kill-button${kill ? ' is-engaged' : ''}`} aria-pressed={kill} onClick={() => void controller?.setKillSwitch(!kill)} title="Global kill switch — stops every task and blocks new execution">
          <Power size={14} aria-hidden />
          <span>{kill ? 'RELEASE' : 'KILL'}</span>
          <Kbd>⌘⇧K</Kbd>
        </button>
      </div>
    </header>
  );
}
