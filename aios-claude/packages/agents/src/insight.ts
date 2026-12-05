import {
  daysUntil,
  isProspectMeeting,
  localDate,
  localStamp,
  type AiosConfig,
  type CalendarFeed,
  type CalendarSnapshot,
  type PortfolioSnapshot,
  type ProjectSnapshot,
  type TeamMember,
} from '@aios/portfolio';
import type { Commitment, CommitmentStore } from './commitments';
import { spokenDue } from './commitments';
import { ledgerRow, ledgerTrends, trendSentence, trendsText, type LedgerRow, type LedgerStore, type LedgerTrends } from './ledger';
import { callList, dailyQuota } from './selling';
import type { TeamStore } from './team-store';

/**
 * Insight: the live snapshot joined with what AIOS remembers over time — the ledger, the
 * founder's commitments, advice already given, the calendar and the team's activity. Every
 * surface that reasons (the brief, open questions, counsel, the model's tools, the morning
 * digest) reads this one structure, so they never disagree about the facts.
 */

export interface InsightDeps {
  config: AiosConfig;
  ledger?: LedgerStore;
  commitments?: CommitmentStore;
  calendar?: CalendarFeed;
  team?: TeamStore;
}

export interface Insight {
  now: number;
  today: string;
  /** The team's venture, or the top-ranked project. */
  venture: string | null;
  snapshot: PortfolioSnapshot | null;
  /** Today's reading (also folded into the ledger when `record` is set). */
  row: LedgerRow;
  trends: LedgerTrends;
  overdue: Commitment[];
  dueToday: Commitment[];
  /** Open advice given at least twice. */
  repeated: Commitment[];
  calendar: CalendarSnapshot | null;
}

export async function gatherInsight(
  deps: InsightDeps,
  snapshot: PortfolioSnapshot | null,
  options: { owner: string | null; record?: boolean; now?: number; ventures?: readonly string[] } = { owner: null },
): Promise<Insight> {
  const now = options.now ?? Date.now();
  const today = localDate(new Date(now));
  const ventures = options.ventures ?? ventureIds(deps.config, snapshot);
  const calendar = deps.calendar?.configured ? await deps.calendar.snapshot().catch(() => null) : null;
  const members = deps.config.team?.members ?? [];
  const row = ledgerRow({ now, snapshot, ventures, members, messages: deps.team?.list(500) ?? [], calendar });
  const stored = deps.ledger ? (options.record ? deps.ledger.record(row) : row) : row;
  const rows = deps.ledger ? deps.ledger.list() : [];
  // Trends read the stored history plus today's reading (merged when it was recorded).
  const history = rows.some((r) => r.date === today) ? rows.map((r) => (r.date === today ? { ...r, ...stored } : r)) : [...rows, stored];
  const trends = ledgerTrends(history, { now, snapshot, ventures });
  return {
    now,
    today,
    venture: ventures[0] ?? null,
    snapshot,
    row: stored,
    trends,
    overdue: deps.commitments?.overdue(options.owner, today).filter((c) => c.source !== 'quota') ?? [],
    dueToday: deps.commitments?.dueToday(options.owner, today) ?? [],
    repeated: deps.commitments?.repeatedAdvice(options.owner, 2) ?? [],
    calendar,
  };
}

/** The ventures whose numbers are tracked: the team's venture, else every active project (top first). */
export function ventureIds(config: AiosConfig, snapshot: PortfolioSnapshot | null): string[] {
  if (config.team?.venture) return [config.team.venture];
  return (snapshot?.projects ?? []).filter((p) => p.source === 'config').map((p) => p.id).slice(0, 3);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Key dates from the planning files, past ones included (the snapshot drops dates more than 3 days gone). */
export function plannedDates(project: ProjectSnapshot, now: number): Array<{ label: string; date: string; daysLeft: number; approximate: boolean }> {
  const seen = new Set<string>();
  const out: Array<{ label: string; date: string; daysLeft: number; approximate: boolean }> = [];
  for (const plan of project.planning) {
    for (const d of plan.keyDates) {
      const key = `${d.date}:${d.label.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ label: d.label, date: d.date, daysLeft: daysUntil(d.date, new Date(now)), approximate: d.approximate });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * The venture as it stands right now, for model prompts. Counts, dates and commit subjects
 * only — no firm names, people or meeting titles. It overrides the hand-written dossier.
 */
export function liveVentureState(insight: Insight, id: string, names: (memberOrProject: string) => string): string {
  const project = insight.snapshot?.projects.find((p) => p.id === id);
  const lines: string[] = [`Live state of ${names(id)} on ${insight.today} (computed now from git, the planning files, the CRM link, the ledger and the founders' board; wherever the hand-written dossier disagrees, this is right):`];
  if (project?.git) {
    const g = project.git;
    const gap = g.mainGap ? `, ${plural(g.mainGap.ahead, 'commit')} that ${g.mainGap.base} lacks${g.mainGap.behind ? ` (${g.mainGap.base} has ${g.mainGap.behind} the branch lacks)` : ''}, so whatever deploys from ${g.mainGap.base} runs older code` : '';
    const last = g.lastCommit ? `; last commit ${g.lastCommit.date.slice(0, 10)} "${g.lastCommit.subject.slice(0, 90)}"` : '';
    lines.push(`- Code: on branch ${g.branch ?? 'unknown'}${gap}; ${g.commits7d ?? '?'} commits in 7 days, ${g.commits30d} in 30${last}; ${plural(g.dirty, 'uncommitted file')}; ${project.activity.claudeSessions7d ?? '?'} Claude sessions in 7 days.`);
  }
  const plan = project?.planning[0];
  if (plan) {
    const next = plan.stoppedAt ? /Next:\s*([^.]+)\./.exec(plan.stoppedAt)?.[1] : undefined;
    lines.push(`- Planning (${plan.file}): ${[plan.milestone, plan.status, plan.percent !== undefined ? `${plan.percent}%` : ''].filter(Boolean).join(' · ')}${plan.lastActivity ? `; last activity ${plan.lastActivity}` : ''}${next ? `; next on file: ${next.trim()}` : ''}.`);
  }
  if (project) {
    const dates = plannedDates(project, insight.now);
    if (dates.length) {
      lines.push(`- Dates: ${dates.map((d) => `${d.label} ${d.date}${d.approximate ? ' (approx.)' : ''} — ${d.daysLeft < 0 ? `passed ${-d.daysLeft} days ago` : d.daysLeft === 0 ? 'today' : `in ${d.daysLeft} days`}`).join('; ')}.`);
    }
  }
  lines.push(...trendsText(insight.trends, names).split('\n').map((l) => `- ${l}`));
  if (insight.overdue.length) lines.push(`- Overdue promises: ${insight.overdue.map((c) => `"${c.text}" (due ${c.due})`).join('; ')}.`);
  if (insight.dueToday.length) lines.push(`- Due today: ${insight.dueToday.map((c) => `"${c.text}"`).join('; ')}.`);
  if (insight.repeated.length) {
    lines.push(`- Advice already given and not marked done: ${insight.repeated.map((c) => `"${c.text}" — given ${c.times} times since ${localDate(new Date(c.createdAt))}`).join('; ')}.`);
  }
  if (insight.calendar?.ok) {
    const upcoming = insight.calendar.events.filter((e) => isProspectMeeting(e) && e.start >= insight.now).slice(0, 3);
    lines.push(`- Calendar: ${upcoming.length ? `next prospect meetings ${upcoming.map((e) => localStamp(new Date(e.start))).join(', ')}` : 'no prospect meetings ahead'}.`);
  }
  return lines.join('\n');
}

/** "Jansen: no board posts, commits or CRM moves this week." — one founder's week, for the brief panel and prompts. */
export function memberWeek(id: string, insight: Insight, members: readonly TeamMember[]): string | null {
  const m = insight.trends.team[id];
  const member = members.find((x) => x.id === id);
  if (!m || !member) return null;
  const parts = [m.posts7d ? plural(m.posts7d, 'board post') : '', m.commits7d ? plural(m.commits7d, 'commit') : '', m.crmMoves ? plural(m.crmMoves, 'CRM stage move') : ''].filter(Boolean);
  return parts.length ? `${member.name}: ${parts.join(', ')} this week.` : `${member.name}: no board posts, commits or CRM moves this week.`;
}

/** The single most important slipped item, spoken: an overdue promise, else advice given three or more times. */
export function slippedSentence(insight: Insight): string {
  const overdue = insight.overdue[0];
  if (overdue?.due) {
    const more = insight.overdue.length > 1 ? `, and ${insight.overdue.length - 1} more ${insight.overdue.length === 2 ? 'promise is' : 'promises are'} overdue` : '';
    return `You said you'd ${lowerFirst(overdue.text)} by ${spokenDue(overdue.due, new Date(insight.now))}; it's still open${more}.`;
  }
  const nag = insight.repeated.find((c) => c.times >= 3);
  if (nag) return `${ordinalTimes(nag.times)} I've said it since ${monthDay(nag.createdAt)}: ${lowerFirst(nag.text)}.`;
  return '';
}

function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

function ordinalTimes(n: number): string {
  const words = ['', 'Once', 'Twice', 'Three times', 'Four times', 'Five times', 'Six times', 'Seven times', 'Eight times', 'Nine times', 'Ten times'];
  return words[n] ?? `${n} times`;
}

function monthDay(at: number): string {
  const d = new Date(at);
  return `${d.toLocaleString('en-US', { month: 'long' })} ${d.getDate()}`;
}

/** The momentum sentence for the brief (empty when nothing changed worth saying). */
export function momentumSentence(insight: Insight): string {
  return trendSentence(insight.trends);
}

/**
 * The morning digest: what a chief of staff would put in a text at 8am. `text` is for private
 * channels; `publicText` drops promise wording and meeting times for third-party channels.
 */
export function digest(insight: Insight, names: (id: string) => string, options: { me?: string | null } = {}): { title: string; text: string; publicText: string } {
  const venture = insight.venture;
  const name = venture ? names(venture) : 'AIOS';
  const date = new Date(insight.now).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const lines: string[] = [];
  const publicLines: string[] = [];
  const both = (line: string) => {
    lines.push(line);
    publicLines.push(line);
  };
  const s = insight.trends.sales;
  if (s) both(`• ${s.total}/${s.target} conversations, ${s.daysLeft} days left${s.remaining ? ` (${s.perDay}/day needed)` : ''}; paying ${s.paying}`);
  else both('• Sales link not connected: no conversation count');
  // Who to reach today, from the CRM's own Today view (firm names on private channels only).
  const feed = insight.snapshot?.feeds.sales?.ok ? insight.snapshot.feeds.sales.feed : null;
  const list = feed && feed.today === insight.today ? callList(feed, dailyQuota(feed, insight.row)) : null;
  if (list) {
    lines.push(...list.lines);
    publicLines.push(...list.publicLines);
  }
  const momentum = trendSentence(insight.trends);
  if (momentum) both(`• ${momentum}`);
  const code = insight.trends.code[0];
  if (code && code.mainAhead !== null && code.mainAhead > 0) both(`• ${code.branch ?? 'The branch'} is ${code.mainAhead} commits ahead of main`);
  if (insight.overdue.length) {
    lines.push(`• Overdue: ${insight.overdue.slice(0, 3).map((c) => `${c.text} (${c.due})`).join('; ')}`);
    publicLines.push(`• ${plural(insight.overdue.length, 'promise')} overdue`);
  }
  if (insight.dueToday.length) {
    lines.push(`• Due today: ${insight.dueToday.slice(0, 3).map((c) => c.text).join('; ')}`);
    publicLines.push(`• ${plural(insight.dueToday.length, 'promise')} due today`);
  }
  const nag = insight.repeated.find((c) => c.times >= 3);
  if (nag) {
    lines.push(`• Said ${nag.times}×, still open: ${nag.text}`);
    publicLines.push(`• Advice repeated ${nag.times}× and still open`);
  }
  if (insight.calendar?.ok) {
    const todays = insight.calendar.events.filter((e) => isProspectMeeting(e) && localDate(new Date(e.start)) === insight.today);
    if (todays.length) {
      lines.push(`• Today: ${todays.slice(0, 3).map((e) => `${new Date(e.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} ${e.title}`).join('; ')}`);
      publicLines.push(`• ${plural(todays.length, 'prospect meeting')} today`);
    }
  }
  for (const [id, m] of Object.entries(insight.trends.team)) {
    if (id === options.me) continue;
    if (m.posts7d === 0 && m.commits7d === 0 && m.crmMoves === 0) both(`• ${names(id)}: no board posts, commits or CRM moves this week`);
  }
  return { title: `${name} · ${date}`, text: lines.join('\n'), publicText: publicLines.join('\n') };
}
