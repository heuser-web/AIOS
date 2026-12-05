'use client';

import { useEffect, useMemo, useState } from 'react';
import { LOBE_META, type Lobe, type MemoryHitData, type Step } from '@aios/agents/events';
import { CHECKOUT_INTENTS } from '@aios/agents/intents';
import { inVenture, PLAYBOOK, PLAYBOOK_CATEGORIES, type PlaybookEntry } from '@aios/agents/playbook';
import { MEMORY_TIERS, type MemoryTier } from '@aios/memory/types';
import type { FeedsSnapshot, ProjectSnapshot, ServiceHealth } from '@aios/portfolio/schemas';
import { formatMs, relativeTime } from '@/lib/jarvis/format';
import { EMPTY, setJarvis, unreadTeam, useJarvisStore, type LeftTab, type RunTrace } from '@/lib/jarvis/store';
import { Activity, BookOpen, Database, GitBranch, MessagesSquare, Play, RotateCw, Search, Server, Sparkles, TrendingUp, Workflow, X } from './icons';
import { TeamPanel } from './TeamPanel';
import { Dot, LiveTimer, Panel, StatusIcon, TierBadge, useController, useRenderCount } from './ui';

const TABS: Array<{ id: LeftTab; label: string; icon: typeof Activity }> = [
  { id: 'team', label: 'Team', icon: MessagesSquare },
  { id: 'trace', label: 'Trace', icon: Activity },
  { id: 'apps', label: 'Apps', icon: Sparkles },
  { id: 'routines', label: 'Routines', icon: Workflow },
  { id: 'memory', label: 'Memory', icon: Database },
  { id: 'skills', label: 'Playbook', icon: BookOpen },
];

function StepRow({ step, logs, depth }: { step: Step; logs: string[] | undefined; depth: number }) {
  const [open, setOpen] = useState(false);
  const color = LOBE_META[step.lobe].color;
  const expandable = Boolean(step.detail || logs?.length);
  return (
    <li className={`step step-${step.status}`} style={{ ['--lobe' as string]: color, paddingLeft: 6 + depth * 14 }}>
      <button type="button" className="step-main" onClick={() => expandable && setOpen((v) => !v)} aria-expanded={expandable ? open : undefined} disabled={!expandable}>
        <StatusIcon status={step.status} />
        <span className="step-lobe" aria-label={LOBE_META[step.lobe].label} title={`${LOBE_META[step.lobe].region} · ${LOBE_META[step.lobe].worker}`} />
        <span className="step-title">{step.title}</span>
        <TierBadge tier={step.tier} />
        <LiveTimer startedAt={step.startedAt} endedAt={step.endedAt} />
      </button>
      {open && (
        <div className="step-detail">
          {step.detail && <p>{step.detail}</p>}
          {logs?.length ? <pre className="step-logs">{logs.slice(-40).join('\n')}</pre> : null}
        </div>
      )}
    </li>
  );
}

function RunBlock({ run, filter, defaultOpen }: { run: RunTrace; filter: Lobe | null; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => setOpen(defaultOpen), [defaultOpen]);
  const steps = filter ? run.steps.filter((s) => s.lobe === filter) : run.steps;
  const depthOf = useMemo(() => {
    const byId = new Map(run.steps.map((s) => [s.id, s]));
    return (step: Step) => {
      let depth = 0;
      let parent = step.parentId ? byId.get(step.parentId) : undefined;
      while (parent && depth < 4) {
        depth += 1;
        parent = parent.parentId ? byId.get(parent.parentId) : undefined;
      }
      return depth;
    };
  }, [run.steps]);
  const state = run.endedAt === undefined ? 'running' : run.awaiting ? 'blocked' : run.ok ? 'done' : 'error';
  return (
    <div className={`run run-${state}`}>
      <button type="button" className="run-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <StatusIcon status={state} />
        <span className="run-command">{run.command}</span>
        <LiveTimer startedAt={run.startedAt} endedAt={run.endedAt} />
      </button>
      {open && (
        <ol className="steps">
          {steps.length === 0 && <li className="empty">{filter ? `No ${LOBE_META[filter].label.toLowerCase()} steps in this run.` : 'Planning…'}</li>}
          {steps.map((step) => (
            <StepRow key={step.id} step={step} logs={run.logs[step.id]} depth={filter ? 0 : depthOf(step)} />
          ))}
        </ol>
      )}
    </div>
  );
}

function TracePanel() {
  const runs = useJarvisStore((s) => s.runs);
  const selected = useJarvisStore((s) => s.selectedLobe);
  const filter = selected && selected !== 'memory' ? selected : null;
  return (
    <div className="trace">
      {filter && (
        <div className="filter-chip" style={{ ['--lobe' as string]: LOBE_META[filter].color }}>
          <Dot color={LOBE_META[filter].color} /> {LOBE_META[filter].worker} only
          <button type="button" aria-label="Clear lobe filter" onClick={() => setJarvis({ selectedLobe: null })}>
            <X size={12} />
          </button>
        </div>
      )}
      {runs.length === 0 ? (
        <p className="empty-state">No runs yet. Say “brief me”, or press <strong>Run neural diagnostic</strong> to watch the orchestrator plan, recall, research, code and stop at the policy gate.</p>
      ) : (
        runs.map((run, i) => <RunBlock key={run.runId} run={run} filter={filter} defaultOpen={i < 2} />)
      )}
    </div>
  );
}

function ProjectCard({ project }: { project: ProjectSnapshot }) {
  const controller = useController();
  const focused = useJarvisStore((s) => s.focusedProjectId === project.id);
  const deadline = useJarvisStore((s) => s.portfolio?.deadlines.find((d) => d.project === project.id && d.daysLeft >= 0) ?? null);
  const run = (text: string) => void controller?.submit(text, 'palette');
  const g = project.git;
  const plan = project.planning[0];
  return (
    <li className={`project${focused ? ' is-focused' : ''}`} style={{ ['--accent' as string]: project.accent }}>
      <div className="project-head">
        <span className="project-rank">#{project.activity.rank}</span>
        <span className="project-name">{project.name}</span>
        {project.source === 'cursor' && <span className="chip" title="Found among the folders you've opened in Cursor; read-only">Cursor</span>}
        {deadline && <span className={`chip chip-deadline${deadline.daysLeft <= 7 ? ' is-soon' : ''}`}>{deadline.daysLeft}d · {deadline.label.replace(/\s*\(.*\)/, '')}</span>}
      </div>
      <p className="project-tagline">{project.tagline}</p>
      <div className="project-meta">
        <span title="Claude Code sessions and Cursor agent chats retained for this project">
          {project.activity.claudeSessions} sessions{project.activity.cursorSessions ? ` · ${project.activity.cursorSessions} Cursor` : ''}
        </span>
        {g ? (
          <>
            <span><GitBranch size={11} aria-hidden /> {g.branch}</span>
            <span className={g.dirty > 20 ? 'warn' : ''}>{g.dirty} uncommitted</span>
            <span>{g.commits30d} commits/30d</span>
            <span>last {relativeTime(g.lastCommit?.date ?? null)}</span>
          </>
        ) : (
          <span className="warn">{project.exists ? 'not under git' : 'path not found'}</span>
        )}
        {plan?.milestone && <span title={plan.file}>{plan.milestone} · {plan.status}</span>}
      </div>
      <div className="project-actions">
        <button type="button" onClick={() => run(`Status on ${project.name}`)}>Status</button>
        {g && <button type="button" onClick={() => run(`Review the uncommitted changes in ${project.name}`)}>Review</button>}
        {g && g.dirty > 0 && <button type="button" onClick={() => run(`How should I commit ${project.name}?`)}>Commit plan</button>}
        {project.hasEnvCheck && <button type="button" onClick={() => run(`Check env drift in ${project.name}`)}>Env check</button>}
        {project.hasTests && <button type="button" className="gate" onClick={() => run(`Run the ${project.name} tests`)}>Tests</button>}
      </div>
    </li>
  );
}

const signed = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}%`;

/** Investor account and AutoInherit sales, as the last snapshot read them. Each row asks for the full report. */
function FeedsList({ feeds }: { feeds: FeedsSnapshot }) {
  const controller = useController();
  const rows: Array<{ id: string; name: string; ok: boolean; summary: string; ask: string }> = [];
  const inv = feeds.investing;
  if (inv) {
    rows.push({
      id: 'investing', name: 'Investor account', ok: inv.ok, ask: 'How is my investor account doing?',
      summary: inv.ok && inv.equity !== null ? `$${Math.round(inv.equity).toLocaleString('en-US')} · ${signed(inv.totalPlPct ?? 0)} all-time · ${signed(inv.dayPlPct ?? 0)} today` : inv.detail ?? 'unavailable',
    });
  }
  const sales = feeds.sales;
  if (sales) {
    const k = sales.feed?.killCriterion;
    rows.push({
      id: 'sales', name: 'AutoInherit sales', ok: sales.ok, ask: 'How are AutoInherit sales?',
      summary: k ? `${k.conversations.total}/${k.conversations.target} conversations · pilot ${k.pilot.best}/${k.pilot.target} · paying ${k.paying.count}/${k.paying.target}` : sales.detail ?? 'unavailable',
    });
  }
  if (!rows.length) return null;
  return (
    <>
      <h3 className="subhead"><TrendingUp size={12} aria-hidden /> Live numbers</h3>
      <ul className="services">
        {rows.map((r) => (
          <li
            key={r.id}
            className={r.ok ? 'up' : 'down'}
            role="button"
            tabIndex={0}
            title={r.ok ? `Say “${r.ask}”` : r.summary}
            onClick={() => void controller?.submit(r.ask, 'palette')}
            onKeyDown={(e) => e.key === 'Enter' && void controller?.submit(r.ask, 'palette')}
          >
            <Dot color={r.ok ? '#10B981' : '#F59E0B'} pulse={r.ok} />
            <span>{r.name}</span>
            <small>{r.summary}</small>
          </li>
        ))}
      </ul>
    </>
  );
}

function ServiceRow({ service: s }: { service: ServiceHealth }) {
  return (
    <li className={s.ok ? 'up' : s.alertOnDown ? 'down' : 'idle'}>
      <Dot color={s.ok ? '#10B981' : s.alertOnDown ? '#F43F5E' : '#475569'} pulse={s.ok} />
      <span>{s.name}</span>
      <small>{s.ok ? `${s.latencyMs} ms${s.detail ? ` · ${s.detail}` : ''}` : s.alertOnDown ? 'down' : 'idle'}</small>
    </li>
  );
}

function AppsPanel() {
  const portfolio = useJarvisStore((s) => s.portfolio);
  const [showDiscovered, setShowDiscovered] = useState(false);
  const [showQuiet, setShowQuiet] = useState(false);
  if (!portfolio) return <p className="empty-state">Reading your projects…</p>;
  const registry = portfolio.projects.filter((p) => p.source !== 'cursor');
  const discovered = portfolio.projects.filter((p) => p.source === 'cursor');
  // Exceptions first: a down service you would act on renders always; the quiet rest collapses to a count.
  const down = portfolio.services.filter((s) => !s.ok && s.alertOnDown);
  const quiet = portfolio.services.filter((s) => s.ok || !s.alertOnDown);
  return (
    <div className="apps">
      <FeedsList feeds={portfolio.feeds} />
      <ul className="projects">
        {registry.map((project) => (
          <ProjectCard key={project.id} project={project} />
        ))}
      </ul>
      {discovered.length > 0 && (
        <>
          <button type="button" className="playbook-tools-toggle" onClick={() => setShowDiscovered((v) => !v)} aria-expanded={showDiscovered}>
            {showDiscovered ? 'Hide' : 'Show'} {discovered.length} discovered Cursor folder{discovered.length === 1 ? '' : 's'} (read-only, unranked)
          </button>
          {showDiscovered && (
            <ul className="projects">
              {discovered.map((project) => (
                <ProjectCard key={project.id} project={project} />
              ))}
            </ul>
          )}
        </>
      )}
      <h3 className="subhead"><Server size={12} aria-hidden /> Services</h3>
      <ul className="services">
        {down.map((s) => (
          <ServiceRow key={s.id} service={s} />
        ))}
        {down.length === 0 && <li className="empty">No service needs you.</li>}
      </ul>
      {quiet.length > 0 && (
        <>
          <button type="button" className="playbook-tools-toggle" onClick={() => setShowQuiet((v) => !v)} aria-expanded={showQuiet}>
            {showQuiet ? 'Hide' : 'Show'} {quiet.length} healthy or idle service{quiet.length === 1 ? '' : 's'}
          </button>
          {showQuiet && (
            <ul className="services">
              {quiet.map((s) => (
                <ServiceRow key={s.id} service={s} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function RoutinesPanel() {
  const controller = useController();
  const routines = useJarvisStore((s) => s.status?.routines ?? EMPTY);
  const feed = useJarvisStore((s) => s.routineFeed);
  const latest = (id: string) => feed.find((beat) => beat.routine === id);
  return (
    <div className="routines">
      <p className="note">In-process scheduler (the brainstem). Runs while a HUD is open; paused by the kill switch. Not Inngest — an adapter boundary, not a claim.</p>
      <ul>
        {routines.map((r) => {
          const beat = latest(r.id);
          const status = beat?.status ?? r.lastStatus;
          return (
            <li key={r.id} className={`routine routine-${status ?? 'idle'}`}>
              <div className="routine-head">
                <Dot color={status === 'warn' ? '#F59E0B' : status === 'error' ? '#F43F5E' : status === 'ok' ? '#38BDF8' : '#475569'} pulse={r.running} />
                <span className="routine-title">{r.title}</span>
                <span className="routine-every">every {formatMs(r.intervalMs)}</span>
              </div>
              <p className="routine-desc">{beat?.summary ?? r.lastSummary ?? r.description}</p>
              <div className="routine-foot">
                <span>{r.lastRunAt ? `ran ${relativeTime(beat?.at ?? r.lastRunAt)}` : 'not run yet'}</span>
                <button type="button" onClick={() => void controller?.api.routine(r.id, 'run').then(() => controller.refreshStatus())} aria-label={`Run ${r.title} now`}>
                  <Play size={11} aria-hidden /> Run now
                </button>
                <label className="switch">
                  <input type="checkbox" checked={r.enabled} onChange={(e) => void controller?.api.routine(r.id, e.target.checked ? 'enable' : 'disable').then(() => controller.refreshStatus())} />
                  <span>{r.enabled ? 'On' : 'Off'}</span>
                </label>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function MemoryPanel() {
  const controller = useController();
  const counts = useJarvisStore((s) => s.status?.memory.counts ?? null);
  const seeds = useJarvisStore((s) => s.status?.memory.seeds ?? null);
  const embedder = useJarvisStore((s) => s.status?.memory.embedder ?? '');
  const selected = useJarvisStore((s) => s.selectedMemory?.id ?? null);
  const [tier, setTier] = useState<MemoryTier>('semantic');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<MemoryHitData[]>([]);
  const [mode, setMode] = useState<'browse' | 'search'>('browse');
  useEffect(() => {
    if (!controller || mode !== 'browse') return;
    let live = true;
    controller.api.memoryList(tier, 60).then((r) => live && setRows(r.records)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [controller, tier, mode]);
  const search = async () => {
    if (!controller || !query.trim()) return;
    setMode('search');
    const result = await controller.api.memorySearch(query.trim()).catch(() => null);
    if (result) setRows(result.hits);
  };
  return (
    <div className="memory">
      <div className="tiers" role="tablist" aria-label="Memory tiers">
        {MEMORY_TIERS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={mode === 'browse' && tier === t} className={mode === 'browse' && tier === t ? 'is-on' : ''} onClick={() => { setMode('browse'); setTier(t); }}>
            {t} <small>{counts?.[t] ?? '·'}</small>
          </button>
        ))}
      </div>
      <form className="memory-search" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <Search size={13} aria-hidden />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Hybrid search: BM25 + vector, RRF" aria-label="Search memory" />
        {mode === 'search' && <button type="button" onClick={() => { setMode('browse'); setQuery(''); }} aria-label="Back to browsing"><X size={12} /></button>}
      </form>
      <p className="note">{embedder ? `Vector: ${embedder}. ` : ''}{seeds ? `${seeds.verified}/${seeds.total} curated memories re-verified against their source lines.` : ''}</p>
      <ul className="memory-list">
        {rows.map((m) => (
          <li key={m.id}>
            <button type="button" className={`memory-row${selected === m.id ? ' is-on' : ''}`} onClick={() => setJarvis({ selectedMemory: selected === m.id ? null : { id: m.id, tier: m.tier } })}>
              <span className={`tier-chip tier-${m.tier}`}>{m.tier}</span>
              <span className="memory-text">{m.title ? <strong>{m.title}. </strong> : null}{m.text}</span>
              <span className="memory-meta">
                {m.source && <span className="mono">{m.source.split('/').slice(-2).join('/')}</span>}
                {m.verified === true && <span className="ok">✓ verified</span>}
                {m.verified === false && <span className="warn">source changed</span>}
                {mode === 'search' && <span className="mono">BM25 #{m.ranks.keyword ?? '—'} · VEC #{m.ranks.vector ?? '—'}</span>}
              </span>
            </button>
          </li>
        ))}
        {rows.length === 0 && <li className="empty">Nothing here yet.</li>}
      </ul>
    </div>
  );
}

function matchesVenture(entry: PlaybookEntry, venture: string | null): boolean {
  return !venture || inVenture(entry, venture);
}

/** Every prompt J.A.R.V.I.S. is tuned for, by venture and by category; one tap says it. */
function SkillsPanel() {
  const controller = useController();
  const tools = useJarvisStore((s) => s.status?.tools ?? EMPTY);
  const portfolio = useJarvisStore((s) => s.portfolio);
  const [venture, setVenture] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [toolsOpen, setToolsOpen] = useState(false);
  // From the registry, not a hardcoded list: every active project with playbook entries gets a filter.
  const ventureFilters = useMemo<Array<{ id: string | null; label: string }>>(
    () => [
      { id: null, label: 'All' },
      ...(portfolio?.projects ?? []).filter((p) => p.source !== 'cursor' && PLAYBOOK.some((entry) => inVenture(entry, p.id))).map((p) => ({ id: p.id, label: p.name })),
    ],
    [portfolio],
  );
  // The playbook follows the focused project; picking a filter by hand still works until focus changes again.
  const focusedProject = useJarvisStore((s) => s.focusedProjectId);
  useEffect(() => {
    if (!focusedProject) {
      setVenture(null);
      return;
    }
    setVenture(PLAYBOOK.some((entry) => inVenture(entry, focusedProject)) ? focusedProject : null);
  }, [focusedProject]);
  const hosted = useJarvisStore((s) => s.hosted);
  const q = query.trim().toLowerCase();
  // The hosted HQ has no checkout: prompts that read or run the code there would only say "on the Mac".
  const entries = PLAYBOOK.filter((p) => !(hosted && CHECKOUT_INTENTS.has(p.kind)) && matchesVenture(p, venture) && (!q || p.say.toLowerCase().includes(q) || p.why.toLowerCase().includes(q) || p.category.toLowerCase().includes(q)));
  const counselCount = entries.filter((p) => p.kind === 'counsel').length;
  return (
    <div className="skills playbook">
      <div className="playbook-filters" role="tablist" aria-label="Venture">
        {ventureFilters.map((f) => (
          <button key={f.label} type="button" role="tab" aria-selected={venture === f.id} className={venture === f.id ? 'is-on' : ''} onClick={() => setVenture(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <form className="memory-search playbook-search" onSubmit={(e) => e.preventDefault()}>
        <Search size={13} aria-hidden />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a prompt…" aria-label="Search the playbook" />
        {query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search"><X size={12} /></button>}
      </form>
      <p className="note">{entries.length} prompts{venture ? ` for ${ventureFilters.find((f) => f.id === venture)?.label}` : ''} · {counselCount} ask for a verdict. Every one is tested against the command grammar.</p>
      {PLAYBOOK_CATEGORIES.map((category) => {
        const rows = entries.filter((p) => p.category === category);
        if (!rows.length) return null;
        return (
          <section key={category} className="playbook-group">
            <h3 className="subhead">{category}</h3>
            <ul className="examples">
              {rows.map((p) => (
                <li key={p.say}>
                  <button type="button" className={p.kind === 'counsel' ? 'is-counsel' : ''} onClick={() => void controller?.submit(p.say, 'palette')} title={`Runs: ${p.kind}`}>
                    <span>“{p.say}”</span>
                    <small>{p.why}</small>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {entries.length === 0 && <p className="empty-state">No prompt matches that. Press Enter in the command box to ask it anyway.</p>}
      <button type="button" className="playbook-tools-toggle" onClick={() => setToolsOpen((v) => !v)} aria-expanded={toolsOpen}>
        {toolsOpen ? 'Hide' : 'Show'} the {tools.length} tools behind the policy gateway
      </button>
      {toolsOpen && (
        <>
          <ul className="tools">
            {tools.map((t) => (
              <li key={t.name}>
                <TierBadge tier={t.tier} />
                <span className="mono">{t.name}</span>
                <small>{t.description}</small>
              </li>
            ))}
          </ul>
          <p className="note">Unknown tools are denied by default. APPROVAL_REQUIRED tools only run from a single-use card bound to the exact arguments you saw.</p>
        </>
      )}
    </div>
  );
}

export function LeftWing() {
  useRenderCount('LeftWing');
  const hasTeam = useJarvisStore((s) => s.team !== null);
  const unread = useJarvisStore((s) => unreadTeam(s).length);
  const chosen = useJarvisStore((s) => s.leftTab);
  const tab: LeftTab = chosen === 'team' && !hasTeam ? 'apps' : chosen;
  const controller = useController();
  return (
    <aside className="wing wing-left" aria-label="Execution traces and ARMS">
      <Panel
        id="arms"
        title={<span className="arms-title">ARMS <small>{hasTeam ? 'Team · Apps · Routines · Memory · Skills' : 'Applications · Routines · Memory · Skills'}</small></span>}
        actions={tab === 'apps' ? <button type="button" className="icon-button" aria-label="Refresh projects" onClick={() => void controller?.refreshPortfolio(true)}><RotateCw size={13} /></button> : undefined}
      >
        <div className="tabs" role="tablist" aria-label="Left wing">
          {TABS.filter((t) => t.id !== 'team' || hasTeam).map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-on' : ''} onClick={() => setJarvis({ leftTab: id })}>
              <Icon size={12} aria-hidden /> {label}
              {id === 'team' && unread > 0 && tab !== 'team' && <span className="tab-badge" aria-label={`${unread} unread`}>{unread}</span>}
            </button>
          ))}
        </div>
        <div className="tab-body" role="tabpanel">
          {tab === 'team' && <TeamPanel />}
          {tab === 'trace' && <TracePanel />}
          {tab === 'apps' && <AppsPanel />}
          {tab === 'routines' && <RoutinesPanel />}
          {tab === 'memory' && <MemoryPanel />}
          {tab === 'skills' && <SkillsPanel />}
        </div>
      </Panel>
    </aside>
  );
}

export { AppsPanel, MemoryPanel, RoutinesPanel, SkillsPanel, TracePanel };
