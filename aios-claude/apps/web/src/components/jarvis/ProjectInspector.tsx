'use client';

import { relativeTime } from '@/lib/jarvis/format';
import { setFocusedProject, useJarvisStore } from '@/lib/jarvis/store';
import { CircleDot, Clock, GitBranch, X } from './icons';
import { Dot, Panel, useController, useRenderCount } from './ui';

/**
 * The right-rail view of the focused project (digits 1–8): state, where you
 * left it per its GSD planning files, its dates and services, and the same
 * one-tap actions the project card offers. Renders nothing without a focus.
 */
export function ProjectInspector() {
  useRenderCount('ProjectInspector');
  const controller = useController();
  const portfolio = useJarvisStore((s) => s.portfolio);
  const focusedId = useJarvisStore((s) => s.focusedProjectId);
  const project = focusedId ? portfolio?.projects.find((p) => p.id === focusedId) : undefined;
  if (!project || !portfolio) return null;
  const run = (text: string) => void controller?.submit(text, 'palette');
  const g = project.git;
  const plan = project.planning[0];
  const question = plan?.openQuestions[0];
  const deadlines = portfolio.deadlines.filter((d) => d.project === project.id && d.daysLeft >= 0).slice(0, 3);
  const services = portfolio.services.filter((s) => s.project === project.id);
  return (
    <Panel
      id="inspector"
      title={`Inspector · ${project.name}`}
      icon={<CircleDot size={13} aria-hidden />}
      className="inspector"
      actions={
        <button type="button" className="icon-button" aria-label="Clear focus" onClick={() => setFocusedProject(null)}>
          <X size={13} />
        </button>
      }
    >
      <div style={{ ['--accent' as string]: project.accent }}>
        {(project.blockers ?? []).length > 0 && <p className="inspector-blockers warn">Needs you: {(project.blockers ?? []).join(' · ')}</p>}
        <p className="project-tagline">{project.tagline}</p>
        <div className="project-meta">
          <span>#{project.activity.rank} · {project.activity.claudeSessions} sessions{project.activity.cursorSessions ? ` · ${project.activity.cursorSessions} Cursor` : ''}</span>
          {g ? (
            <>
              <span><GitBranch size={11} aria-hidden /> {g.branch}</span>
              <span className={g.dirty > 20 ? 'warn' : ''}>{g.dirty} uncommitted</span>
              <span>{g.commits30d} commits/30d</span>
            </>
          ) : (
            <span className="warn">{project.exists ? 'not under git' : 'path not found'}</span>
          )}
        </div>
        {g?.lastCommit && <p className="note">Last commit {relativeTime(g.lastCommit.date)} — {g.lastCommit.subject}</p>}
        {plan && (
          <>
            <h3 className="subhead"><Clock size={12} aria-hidden /> Where you left it</h3>
            <p className="note" title={plan.file}>
              {[plan.milestone, plan.status].filter(Boolean).join(' · ') || plan.file}
              {plan.currentFocus ? ` — ${plan.currentFocus}` : ''}
              {plan.stoppedAt ? ` (stopped at: ${plan.stoppedAt})` : ''}
            </p>
            {question && <p className="note">Open question: {question.text}</p>}
          </>
        )}
        {deadlines.length > 0 && (
          <ul className="deadlines">
            {deadlines.map((d) => (
              <li key={d.id} className={d.daysLeft <= 7 ? 'is-soon' : ''}>
                <span className="mono days">{d.daysLeft}d</span>
                <span><strong>{d.label}</strong></span>
                <span className="mono muted">{d.date}{d.approximate ? ' ≈' : ''}</span>
              </li>
            ))}
          </ul>
        )}
        {services.length > 0 && (
          <ul className="services">
            {services.map((s) => (
              <li key={s.id} className={s.ok ? 'up' : s.alertOnDown ? 'down' : 'idle'}>
                <Dot color={s.ok ? '#10B981' : s.alertOnDown ? '#F43F5E' : '#475569'} pulse={s.ok} />
                <span>{s.name}</span>
                <small>{s.ok ? `${s.latencyMs} ms` : s.alertOnDown ? 'down' : 'idle'}</small>
              </li>
            ))}
          </ul>
        )}
        <div className="project-actions">
          <button type="button" onClick={() => run(`Status on ${project.name}`)}>Status</button>
          {g && <button type="button" onClick={() => run(`Review the uncommitted changes in ${project.name}`)}>Review</button>}
          {g && g.dirty > 0 && <button type="button" onClick={() => run(`How should I commit ${project.name}?`)}>Commit plan</button>}
          {project.hasEnvCheck && <button type="button" onClick={() => run(`Check env drift in ${project.name}`)}>Env check</button>}
          {project.hasTests && <button type="button" className="gate" onClick={() => run(`Run the ${project.name} tests`)}>Tests</button>}
        </div>
      </div>
    </Panel>
  );
}
