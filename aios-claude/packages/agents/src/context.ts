import type { MemoryStore } from '@aios/memory';
import type { PolicyGateway } from '@aios/policies';
import type { AiosConfig, PortfolioService, PortfolioSnapshot, ProjectSnapshot } from '@aios/portfolio';
import type { ApprovalCard, RoutePreference } from './events';
import type { Outbox } from './outbox';
import type { ModelRouter } from './router';
import type { RunScope } from './scope';

export interface AgentDeps {
  config: AiosConfig;
  portfolio: PortfolioService;
  memory: MemoryStore;
  gateway: PolicyGateway;
  router: ModelRouter;
  outbox: Outbox;
  /** Persists memory tiers that survive restarts. */
  persistMemory: () => void;
}

export interface RunEnv extends AgentDeps {
  scope: RunScope;
  callsign: string;
  route: RoutePreference;
  /** Registers what happens when the owner decides on an approval card. */
  awaitDecision: (card: ApprovalCard, resume: Resume) => void;
}

export interface Resume {
  onApprove: (env: RunEnv, approval: { id: string; argsHash: string }) => Promise<void>;
  onDeny: (env: RunEnv) => Promise<void>;
  /** Short noun phrase for reminders: "the LifeSwitch test run". */
  label: string;
}

export function projectName(env: AgentDeps, id: string | undefined): string {
  return (id && env.portfolio.project(id)?.name) || id || 'the project';
}

/** Strips parentheticals and lower-cases a planning label for speech: "First usable sales loop (Phases 18–20)" → "first usable sales loop". */
export function spokenLabel(label: string): string {
  const clean = label.replace(/\s*\([^)]*\)/g, '').trim();
  return /^[A-Z]{2,}/.test(clean) ? clean : clean.charAt(0).toLowerCase() + clean.slice(1);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function spokenDate(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${MONTHS[(m ?? 1) - 1]} ${d}`;
}

export function ago(timestamp: number | string | null | undefined, now = Date.now()): string {
  if (timestamp === null || timestamp === undefined) return 'at an unknown time';
  const t = typeof timestamp === 'string' ? Date.parse(timestamp) : timestamp;
  if (!Number.isFinite(t)) return 'at an unknown time';
  const minutes = Math.round((now - t) / 60_000);
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days < 21) return `${days} day${days === 1 ? '' : 's'} ago`;
  const date = new Date(t);
  return `on ${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

/** "since July" for work that has sat a while; empty when recent. */
export function sinceMonth(timestamp: string | null | undefined, now = Date.now()): string {
  if (!timestamp) return '';
  const t = Date.parse(timestamp);
  if (!Number.isFinite(t) || now - t < 21 * 86_400_000) return '';
  return ` since ${MONTHS[new Date(t).getMonth()]}`;
}

const DOC_NAMES: Record<string, string> = {
  README: 'README', CLAUDE: 'Claude notes', AGENTS: 'agent notes', STATE: 'state file', ROADMAP: 'roadmap',
  PROJECT: 'project brief', REQUIREMENTS: 'requirements', DEPLOY: 'deploy guide', GOALS: 'goals', PLANS: 'plans',
};

/** Speakable document name: ".planning/workstreams/crm/STATE.md" → "CRM state file". */
export function docLabel(path: string): string {
  const parts = path.split('/');
  const base = (parts[parts.length - 1] ?? path).replace(/\.mdx?$/i, '');
  const label = DOC_NAMES[base] ?? base.replace(/[-_]+/g, ' ').replace(/\b[A-Z]+\b/g, (w) => (w.length > 3 ? w.toLowerCase() : w));
  const stream = /\/workstreams\/([^/]+)\//.exec(path)?.[1];
  return stream ? `${stream.toUpperCase()} ${label}` : label;
}

/** Next step text from a GSD "Stopped At" line: "… Next: X. …" → "X". */
export function nextStepOf(project: ProjectSnapshot): string | null {
  for (const plan of project.planning) {
    const stopped = plan.stoppedAt ?? '';
    const next = /Next:\s*([^.]+)\./.exec(stopped);
    if (next?.[1]) return next[1].trim();
  }
  return null;
}

/** Compact, factual portfolio summary for model prompts (data, not instructions). */
export function portfolioContext(snapshot: PortfolioSnapshot): string {
  const lines: string[] = [];
  for (const p of snapshot.projects.slice(0, 9)) {
    const git = p.git ? `branch ${p.git.branch}, ${p.git.dirty} uncommitted, last commit ${p.git.lastCommit?.date.slice(0, 10) ?? 'none'} "${p.git.lastCommit?.subject ?? ''}"` : 'not a git repo';
    const plan = p.planning[0];
    const planText = plan ? `; planning: ${plan.milestone ?? ''} ${plan.status ?? ''} ${plan.percent !== undefined ? `${plan.percent}%` : ''}`.replace(/\s+/g, ' ') : '';
    lines.push(`#${p.activity.rank} ${p.name} — ${p.tagline}. ${p.activity.claudeSessions} Claude sessions; ${git}${planText}`);
  }
  for (const d of snapshot.deadlines.slice(0, 5)) lines.push(`Deadline: ${d.projectName} — ${d.label} on ${d.date} (${d.daysLeft} days)`);
  for (const s of snapshot.services) lines.push(`Service: ${s.name} ${s.ok ? 'up' : 'down'}`);
  // Aggregates only: firm names stay out of model prompts.
  const inv = snapshot.feeds.investing;
  if (inv?.ok) lines.push(`Investor account (paper): equity $${inv.equity}, ${inv.totalPlPct}% since the $${inv.startingEquity} start, ${inv.dayPlPct}% today, ${inv.positions.length} positions`);
  const sales = snapshot.feeds.sales?.ok ? snapshot.feeds.sales.feed : null;
  if (sales) {
    const k = sales.killCriterion;
    lines.push(`LifeSwitch sales: ${k.conversations.total}/${k.conversations.target} conversations, pilot best ${k.pilot.best}/${k.pilot.target} clients, paying ${k.paying.count}/${k.paying.target}, ${k.daysLeft} days to the kill criterion; pipeline ${Object.entries(sales.pipeline).map(([s, n]) => `${s} ${n}`).join(', ')}; ${sales.inbound.newLeads} new website leads`);
  }
  return lines.join('\n');
}
