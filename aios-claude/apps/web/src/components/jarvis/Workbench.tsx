'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { LOBE_META, LOBES } from '@aios/agents/events';
import { relativeTime } from '@/lib/jarvis/format';
import { EMPTY, brainBus, getJarvis, useJarvisStore } from '@/lib/jarvis/store';
import { Activity, Clock, Database, GitBranch, Lock, ShieldCheck } from './icons';
import { MemoryPanel, RoutinesPanel, TracePanel } from './LeftWing';
import { ProjectInspector } from './ProjectInspector';
import { ApprovalGate, MemorySynapses, Telemetry } from './RightWing';
import { Panel, TierBadge, useController, useRenderCount } from './ui';

/** Lobe activity bars drawn from the brain bus in rAF — the workbench's lightweight pulse. */
function NeuralStrip() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    let frame = 0;
    const draw = () => {
      const now = performance.now();
      const s = getJarvis();
      const ratio = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (el.width !== Math.round(w * ratio)) {
        el.width = Math.round(w * ratio);
        el.height = Math.round(h * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const slot = w / LOBES.length;
      LOBES.forEach((lobe, i) => {
        const act = Math.min(1, Math.exp(-(now - brainBus.fire[lobe]) / 1700) * brainBus.intensity[lobe] + (s.runningLobes[lobe] > 0 ? 0.5 : 0));
        const x = i * slot + 10;
        ctx.fillStyle = 'rgba(120,180,200,0.12)';
        ctx.fillRect(x, h - 8, slot - 20, 4);
        ctx.fillStyle = s.pendingApprovals.length ? '#F43F5E' : LOBE_META[lobe].color;
        ctx.globalAlpha = 0.35 + act * 0.65;
        ctx.fillRect(x, h - 8, (slot - 20) * Math.max(0.04, act), 4);
        ctx.globalAlpha = 0.9;
        ctx.font = '600 10px ui-monospace, Menlo, monospace';
        ctx.fillText(LOBE_META[lobe].label.toUpperCase(), x, h - 14);
        ctx.globalAlpha = 1;
      });
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <canvas ref={canvas} className="neural-strip" aria-hidden />;
}

function ProjectsTable() {
  const controller = useController();
  const portfolio = useJarvisStore((s) => s.portfolio);
  const focusedId = useJarvisStore((s) => s.focusedProjectId);
  const [showDiscovered, setShowDiscovered] = useState(false);
  if (!portfolio) return <p className="empty-state">Reading your projects…</p>;
  const discovered = portfolio.projects.filter((p) => p.source === 'cursor').length;
  const shown = showDiscovered ? portfolio.projects : portfolio.projects.filter((p) => p.source !== 'cursor');
  // Blocked rows first; rank order holds within each half (the digits 1–8 still follow rank, not this order).
  const rows = [...shown].sort((a, b) => Number((b.blockers ?? []).length > 0) - Number((a.blockers ?? []).length > 0));
  const onRowKey = (e: KeyboardEvent<HTMLTableRowElement>, name: string) => {
    if (e.key === 'Enter') void controller?.submit(`Status on ${name}`, 'palette');
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
      if (next instanceof HTMLElement) next.focus();
    }
  };
  return (
    <div className="table-wrap">
      <table className="projects-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Project</th>
            <th>Needs you</th>
            <th>Sessions</th>
            <th>Branch</th>
            <th>Uncommitted</th>
            <th>30d</th>
            <th>Last commit</th>
            <th>Planning</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} className={p.id === focusedId ? 'is-focused' : undefined} style={{ ['--accent' as string]: p.accent }} onClick={() => void controller?.submit(`Status on ${p.name}`, 'palette')} tabIndex={0} onKeyDown={(e) => onRowKey(e, p.name)}>
              <td className="mono">{p.activity.rank}</td>
              <td>
                <span className="accent-bar" aria-hidden />
                {p.name}
              </td>
              <td className={(p.blockers ?? []).length ? 'warn' : 'muted'}>
                {(p.blockers ?? []).length ? <span className="clip" title={(p.blockers ?? []).join(' · ')}>{(p.blockers ?? []).join(' · ')}</span> : '—'}
              </td>
              <td className="mono" title="Claude Code sessions · Cursor agent chats">{p.activity.claudeSessions}{p.activity.cursorSessions ? ` · ${p.activity.cursorSessions}` : ''}</td>
              <td className="mono">{p.git?.branch ?? (p.exists ? 'no git' : 'missing')}</td>
              <td className={`mono${(p.git?.dirty ?? 0) > 20 ? ' warn' : ''}`}>{p.git?.dirty ?? '—'}</td>
              <td className="mono">{p.git?.commits30d ?? '—'}</td>
              <td>{p.git?.lastCommit ? <span className="clip" title={p.git.lastCommit.subject}>{relativeTime(p.git.lastCommit.date)} · {p.git.lastCommit.subject}</span> : '—'}</td>
              <td>{p.planning[0] ? <span className="clip">{`${p.planning[0].milestone ?? ''} ${p.planning[0].status ?? ''}`.trim()}</span> : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {discovered > 0 && (
        <button type="button" className="playbook-tools-toggle" onClick={() => setShowDiscovered((v) => !v)} aria-expanded={showDiscovered}>
          {showDiscovered ? 'Hide' : 'Show'} {discovered} discovered Cursor folder{discovered === 1 ? '' : 's'} (read-only, unranked)
        </button>
      )}
    </div>
  );
}

function Deadlines() {
  const deadlines = useJarvisStore((s) => s.portfolio?.deadlines ?? EMPTY);
  return (
    <ul className="deadlines">
      {deadlines.map((d) => (
        <li key={d.id} className={d.daysLeft <= 7 ? 'is-soon' : ''}>
          <span className="mono days">{d.daysLeft}d</span>
          <span>
            <strong>{d.label}</strong> · {d.projectName}
          </span>
          <span className="mono muted">{d.date}{d.approximate ? ' ≈' : ''}</span>
        </li>
      ))}
      {deadlines.length === 0 && <li className="empty">No dated milestones on file.</li>}
    </ul>
  );
}

function Policy() {
  const tools = useJarvisStore((s) => s.status?.tools ?? EMPTY);
  const audit = useJarvisStore((s) => s.status?.audit ?? EMPTY);
  const outbox = useJarvisStore((s) => s.status?.outbox ?? EMPTY);
  return (
    <div className="policy">
      <ul className="tools compact">
        {tools.map((t) => (
          <li key={t.name}>
            <TierBadge tier={t.tier} />
            <span className="mono">{t.name}</span>
          </li>
        ))}
      </ul>
      <h3 className="subhead"><Lock size={12} aria-hidden /> Audit (append-only, redacted)</h3>
      <ul className="audit">
        {audit.slice(0, 14).map((a, i) => (
          <li key={`${a.at}-${i}`} className={`audit-${a.event}`}>
            <span className="mono muted">{new Date(a.at).toLocaleTimeString()}</span>
            <span className="mono">{a.event}</span>
            <span className="mono">{a.tool}</span>
            {a.detail && <small>{a.detail}</small>}
          </li>
        ))}
        {audit.length === 0 && <li className="empty">No tool calls yet.</li>}
      </ul>
      <h3 className="subhead"><GitBranch size={12} aria-hidden /> Outbox (sandboxed drafts)</h3>
      <ul className="outbox">
        {outbox.map((o) => (
          <li key={o.id}>
            <span className={o.applied ? 'ok' : 'muted'}>{o.applied ? 'applied' : 'staged'}</span>
            <span>{o.title}</span>
            <span className="mono muted">{relativeTime(o.createdAt)}</span>
          </li>
        ))}
        {outbox.length === 0 && <li className="empty">Nothing drafted yet.</li>}
      </ul>
    </div>
  );
}

export function Workbench() {
  useRenderCount('Workbench');
  return (
    <main className="workbench" aria-label="Workbench">
      <NeuralStrip />
      <div className="wb-grid">
        <div className="wb-col">
          <Panel id="wb-projects" title="Portfolio" icon={<Activity size={13} aria-hidden />}>
            <ProjectsTable />
          </Panel>
          <Panel id="wb-deadlines" title="Key dates" icon={<Clock size={13} aria-hidden />}>
            <Deadlines />
          </Panel>
          <Panel id="wb-routines" title="Routines" icon={<Activity size={13} aria-hidden />}>
            <RoutinesPanel />
          </Panel>
        </div>
        <div className="wb-col">
          <Panel id="wb-trace" title="Execution trace" icon={<Activity size={13} aria-hidden />}>
            <TracePanel />
          </Panel>
          <Telemetry />
        </div>
        <div className="wb-col">
          <ApprovalGate />
          <ProjectInspector />
          <Panel id="wb-policy" title="Policy gateway" icon={<ShieldCheck size={13} aria-hidden />}>
            <Policy />
          </Panel>
          <MemorySynapses />
          <Panel id="wb-memory" title="Memory browser" icon={<Database size={13} aria-hidden />}>
            <MemoryPanel />
          </Panel>
        </div>
      </div>
    </main>
  );
}
