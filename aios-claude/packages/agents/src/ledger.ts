import { daysUntil, isProspectMeeting, localDate, type CalendarSnapshot, type PortfolioSnapshot, type SalesFeed, type TeamMember } from '@aios/portfolio';
import { readJsonFile, writeJsonFile } from './json-file';
import type { TeamMessage } from './team';

/**
 * The ledger: one row per local day of the numbers that decide the company — conversations,
 * outreach, pilots, paying firms, commits, Claude sessions, meetings, and who on the team did
 * what. Without it AIOS only ever sees "now"; with it, it can say "no new conversations in
 * twelve days" and "nine commits this week against three outreach touches".
 *
 * Counts and dates only: no firm names, people, e-mail addresses or meeting titles.
 */

export interface LedgerSales {
  conversations: number;
  target: number;
  attorneys: number;
  advisors: number;
  pilotBest: number;
  pilotTarget: number;
  paying: number;
  payingTarget: number;
  monthlyUsd: number;
  touchesWeek: number;
  touchesTotal: number;
  newLeads: number;
  daysLeft: number;
  behindBy: number;
  pipeline: Record<string, number>;
  /** The link owner's week (CRM quota): when it started, touches logged, the weekly target. */
  mineWeekStart?: string;
  mineTouchesWeek?: number;
  mineTouchesTarget?: number;
  /** The link owner's touches today, as the CRM counts them (absent from older CRMs). */
  touchesToday?: number;
}

export interface LedgerCode {
  branch: string | null;
  commits7d: number | null;
  commits30d: number;
  lastCommitAt: string | null;
  dirty: number;
  /** Commits on the working branch that the default branch lacks. */
  mainAhead: number | null;
  claudeSessions: number;
  claudeSessions7d: number | null;
}

export interface LedgerMember {
  /** Board posts in the last 7 days. */
  posts7d: number;
  lastPostAt: number | null;
  /** Commits on the tracked branch in the last 7 days, matched by name. */
  commits7d: number;
  /** CRM stage moves logged by this member in the feed's recent window. */
  crmMoves: number;
  /**
   * Outreach touches this CRM week: the link owner's own count, and for a two-founder team the
   * other founder's as the team total minus it. Absent when it can't be told apart.
   */
  touchesWeek?: number;
}

export interface LedgerCalendar {
  /** Timed meetings with outsiders (or sales-sounding titles) today. */
  prospectToday: number;
  /** The same over the 7 days before today, and the 7 days from tomorrow. */
  prospectPast7d: number;
  prospectNext7d: number;
}

export interface LedgerRow {
  /** Local YYYY-MM-DD. */
  date: string;
  /** When the row was last updated. */
  at: number;
  sales?: LedgerSales;
  code?: Record<string, LedgerCode>;
  team?: Record<string, LedgerMember>;
  calendar?: LedgerCalendar;
  /** The first reading of the day, so "today" can be told from "this week". */
  dayStart?: LedgerDayStart;
  /** The link owner's outreach quota for the day and what was done (kept when done ≥ target). */
  quota?: { target: number; done: number };
}

export interface LedgerDayStart {
  mineWeekStart?: string;
  mineTouchesWeek?: number;
  /** Cumulative Claude session count per venture. */
  claudeSessions?: Record<string, number>;
}

function dayStartOf(row: LedgerRow): LedgerDayStart {
  const start: LedgerDayStart = {};
  if (row.sales?.mineWeekStart !== undefined) start.mineWeekStart = row.sales.mineWeekStart;
  if (row.sales?.mineTouchesWeek !== undefined) start.mineTouchesWeek = row.sales.mineTouchesWeek;
  if (row.code) start.claudeSessions = Object.fromEntries(Object.entries(row.code).map(([id, c]) => [id, c.claudeSessions]));
  return start;
}

const KEEP_ROWS = 400;

export class LedgerStore {
  private rows: LedgerRow[];

  constructor(private readonly file: string | null = null) {
    const data = readJsonFile<unknown>(file, []);
    this.rows = Array.isArray(data) ? (data.filter((r) => r && typeof r === 'object' && typeof (r as LedgerRow).date === 'string') as LedgerRow[]) : [];
    this.rows.sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Moves a renamed project's history to its new id (code and nothing else is keyed by project). Returns rows changed. */
  renameProject(from: string, to: string): number {
    let changed = 0;
    for (const row of this.rows) {
      if (!row.code?.[from]) continue;
      const { [from]: moved, ...rest } = row.code;
      row.code = { ...rest, [to]: rest[to] ?? (moved as LedgerCode) };
      changed += 1;
    }
    if (changed) writeJsonFile(this.file, this.rows);
    return changed;
  }

  /** Oldest first. */
  list(): LedgerRow[] {
    return this.rows.map((r) => ({ ...r }));
  }

  latest(): LedgerRow | undefined {
    return this.rows[this.rows.length - 1];
  }

  /**
   * Folds a reading into its day. A section missing from the reading (the sales link was down)
   * keeps what the day already had, so one failed read never blanks a day.
   */
  record(row: LedgerRow): LedgerRow {
    const index = this.rows.findIndex((r) => r.date === row.date);
    const prior = index >= 0 ? this.rows[index] : undefined;
    const merged: LedgerRow = prior ? { ...prior, ...stripUndefined(row) } as LedgerRow : { ...row };
    // The day's baseline is set by the first reading that has each part, and never moved after.
    const fresh = dayStartOf(merged);
    const kept = prior?.dayStart ?? {};
    const start: LedgerDayStart = { ...fresh, ...stripUndefined(kept) };
    if (fresh.claudeSessions || kept.claudeSessions) start.claudeSessions = { ...fresh.claudeSessions, ...kept.claudeSessions };
    if (Object.keys(start).length) merged.dayStart = start;
    if (index >= 0) this.rows[index] = merged;
    else {
      this.rows.push(merged);
      this.rows.sort((a, b) => a.date.localeCompare(b.date));
      if (this.rows.length > KEEP_ROWS) this.rows.splice(0, this.rows.length - KEEP_ROWS);
    }
    writeJsonFile(this.file, this.rows);
    return { ...merged };
  }
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Does a commit author or a CRM "by" name belong to this member? First names and aliases are enough. */
export function namesMember(name: string, member: Pick<TeamMember, 'name' | 'fullName' | 'aliases'>): boolean {
  const said = ` ${name.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
  return [member.name, member.fullName ?? '', ...(member.aliases ?? [])]
    .map((n) => n.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim())
    .filter((n) => n.length >= 3)
    .some((n) => said.includes(` ${n} `) || said.includes(` ${n.split(' ')[0]} `));
}

export interface LedgerInput {
  now: number;
  snapshot: PortfolioSnapshot | null;
  /** The venture(s) whose code is recorded. */
  ventures: readonly string[];
  members?: readonly TeamMember[];
  messages?: readonly TeamMessage[];
  calendar?: CalendarSnapshot | null;
}

/** The team member whose sales link this is ("mine" in the feed), matched by name. */
export function feedOwner(feed: SalesFeed, members: readonly TeamMember[]): TeamMember | undefined {
  return members.find((m) => namesMember(feed.member, m));
}

/** Today's reading from a portfolio snapshot, the board and the calendar. */
export function ledgerRow(input: LedgerInput): LedgerRow {
  const { now, snapshot } = input;
  const row: LedgerRow = { date: localDate(new Date(now)), at: now };
  const feed = snapshot?.feeds.sales?.ok ? snapshot.feeds.sales.feed : null;
  if (feed) row.sales = salesSection(feed);
  if (snapshot) {
    const code: Record<string, LedgerCode> = {};
    for (const p of snapshot.projects.filter((p) => input.ventures.includes(p.id))) {
      code[p.id] = {
        branch: p.git?.branch ?? null,
        commits7d: p.git?.commits7d ?? null,
        commits30d: p.git?.commits30d ?? 0,
        lastCommitAt: p.git?.lastCommit?.date ?? null,
        dirty: p.git?.dirty ?? 0,
        mainAhead: p.git?.mainGap ? p.git.mainGap.ahead : null,
        claudeSessions: p.activity.claudeSessions,
        claudeSessions7d: p.activity.claudeSessions7d ?? null,
      };
    }
    if (Object.keys(code).length) row.code = code;
  }
  if (input.members?.length) {
    const weekAgo = now - 7 * 86_400_000;
    const authors = snapshot?.projects.filter((p) => input.ventures.includes(p.id)).flatMap((p) => p.git?.authors7d ?? []) ?? [];
    const team: Record<string, LedgerMember> = {};
    const owner = feed ? feedOwner(feed, input.members) : undefined;
    for (const member of input.members) {
      const posts = (input.messages ?? []).filter((m) => m.from === member.id);
      team[member.id] = {
        posts7d: posts.filter((m) => m.at >= weekAgo).length,
        lastPostAt: posts.length ? Math.max(...posts.map((m) => m.at)) : null,
        commits7d: authors.filter((a) => namesMember(a.name, member)).reduce((sum, a) => sum + a.commits, 0),
        crmMoves: feed ? feed.recentMoves.filter((m) => m.by && namesMember(m.by, member)).length : 0,
      };
      if (feed && owner) {
        if (member.id === owner.id) team[member.id]!.touchesWeek = feed.mine.touches.done;
        else if (input.members.length === 2) team[member.id]!.touchesWeek = Math.max(0, feed.touches.thisWeek - feed.mine.touches.done);
      }
    }
    row.team = team;
  }
  if (input.calendar?.ok) row.calendar = calendarSection(input.calendar, now);
  return row;
}

function salesSection(feed: SalesFeed): LedgerSales {
  const k = feed.killCriterion;
  return {
    conversations: k.conversations.total,
    target: k.conversations.target,
    attorneys: k.conversations.attorneys,
    advisors: k.conversations.advisors,
    pilotBest: k.pilot.best,
    pilotTarget: k.pilot.target,
    paying: k.paying.count,
    payingTarget: k.paying.target,
    monthlyUsd: k.paying.monthlyUsd,
    touchesWeek: feed.touches.thisWeek,
    touchesTotal: feed.touches.total,
    newLeads: feed.inbound.newLeads,
    daysLeft: k.daysLeft,
    behindBy: k.conversations.behindBy,
    pipeline: { ...feed.pipeline },
    mineWeekStart: feed.mine.weekStart,
    mineTouchesWeek: feed.mine.touches.done,
    mineTouchesTarget: feed.mine.touches.target,
    ...(feed.plan ? { touchesToday: feed.plan.touchesToday } : {}),
  };
}

/**
 * The link owner's touches today: the CRM's own count when it sends one, else this week's count
 * minus the day's first reading (same CRM week), else this week's count on the week's first day.
 */
export function touchesTodayOf(row: LedgerRow | undefined): number | null {
  const s = row?.sales;
  if (!s) return null;
  if (s.touchesToday !== undefined) return s.touchesToday;
  if (s.mineTouchesWeek === undefined) return null;
  const start = row?.dayStart;
  if (start?.mineTouchesWeek !== undefined && start.mineWeekStart === s.mineWeekStart) return Math.max(0, s.mineTouchesWeek - start.mineTouchesWeek);
  return s.mineWeekStart === row?.date ? s.mineTouchesWeek : null;
}

/** Claude sessions on a venture since the day's first reading. */
export function sessionsTodayOf(row: LedgerRow | undefined, venture: string): number | null {
  const now = row?.code?.[venture]?.claudeSessions;
  const start = row?.dayStart?.claudeSessions?.[venture];
  return now === undefined || start === undefined ? null : Math.max(0, now - start);
}

function calendarSection(calendar: CalendarSnapshot, now: number): LedgerCalendar {
  const today = localDate(new Date(now));
  const startToday = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate()).getTime();
  const prospects = calendar.events.filter(isProspectMeeting);
  return {
    prospectToday: prospects.filter((e) => localDate(new Date(e.start)) === today).length,
    prospectPast7d: prospects.filter((e) => e.start < startToday && e.start >= startToday - 7 * 86_400_000).length,
    prospectNext7d: prospects.filter((e) => e.start >= startToday + 86_400_000 && e.start < startToday + 8 * 86_400_000).length,
  };
}

export interface SalesTrend {
  total: number;
  target: number;
  remaining: number;
  daysLeft: number;
  /** Conversations still needed per remaining day (0 once the target is met). */
  perDay: number;
  /** Last day the ledger saw the count go up, and how long ago. */
  lastIncrease: string | null;
  daysSinceIncrease: number | null;
  /** When the count never rose in the recorded window: how many days that window covers. */
  flatForAtLeast: number | null;
  /** Latest firm move into Conversation or beyond in the feed's own recent window (about 14 days). */
  lastAdvanceAt: string | null;
  /** Change since the reading closest to 7 days ago (null without a baseline). */
  weekConversations: number | null;
  weekTouches: number | null;
  touchesThisWeek: number;
  paying: number;
  pilotBest: number;
}

export interface CodeTrend {
  project: string;
  branch: string | null;
  commits7d: number | null;
  sessions7d: number | null;
  mainAhead: number | null;
  /** mainAhead at the reading closest to 7 days ago. */
  mainAheadWeekAgo: number | null;
}

export interface LedgerTrends {
  /** Days recorded, and the first one. */
  days: number;
  since: string | null;
  sales: SalesTrend | null;
  code: CodeTrend[];
  team: Record<string, LedgerMember>;
  calendar: LedgerCalendar | null;
  /**
   * Prospect meetings in the past week while the CRM's conversation count did not move:
   * conversations that probably happened and were never logged.
   */
  unloggedMeetings: number | null;
}

const ADVANCE_STAGES = new Set(['conversation', 'demo', 'pilot', 'paying']);

function baseline(rows: readonly LedgerRow[], today: string, days: number, has: (r: LedgerRow) => boolean): LedgerRow | undefined {
  // The newest row at least `days` old, else the oldest row we have that is at least 3 days old.
  const candidates = rows.filter((r) => has(r) && daysUntil(today, new Date(`${r.date}T12:00:00`)) >= days);
  if (candidates.length) return candidates[candidates.length - 1];
  const older = rows.filter((r) => has(r) && daysUntil(today, new Date(`${r.date}T12:00:00`)) >= 3);
  return older[0];
}

/** What changed: streaks, week-over-week deltas and pace, from the ledger plus the live feed. */
export function ledgerTrends(rows: readonly LedgerRow[], live: { now: number; snapshot: PortfolioSnapshot | null; ventures: readonly string[] }): LedgerTrends {
  const today = localDate(new Date(live.now));
  const feed = live.snapshot?.feeds.sales?.ok ? live.snapshot.feeds.sales.feed : null;
  const salesRows = rows.filter((r) => r.sales);
  let sales: SalesTrend | null = null;
  const current = feed ? salesSection(feed) : salesRows[salesRows.length - 1]?.sales;
  if (current) {
    let lastIncrease: string | null = null;
    for (let i = salesRows.length - 1; i > 0; i -= 1) {
      const now = salesRows[i]?.sales?.conversations ?? 0;
      const before = salesRows[i - 1]?.sales?.conversations ?? 0;
      if (now > before) {
        lastIncrease = salesRows[i]?.date ?? null;
        break;
      }
    }
    // A live count above the last recorded one is an increase today.
    const lastRecorded = salesRows[salesRows.length - 1]?.sales?.conversations;
    if (lastRecorded !== undefined && current.conversations > lastRecorded) lastIncrease = today;
    const first = salesRows[0];
    const covered = first ? daysUntil(today, new Date(`${first.date}T12:00:00`)) : null;
    const week = baseline(salesRows, today, 7, (r) => Boolean(r.sales));
    const advances = (feed?.recentMoves ?? []).filter((m) => ADVANCE_STAGES.has(m.to)).map((m) => m.at).sort();
    const remaining = Math.max(0, current.target - current.conversations);
    sales = {
      total: current.conversations,
      target: current.target,
      remaining,
      daysLeft: current.daysLeft,
      perDay: remaining === 0 ? 0 : Math.round((remaining / Math.max(1, current.daysLeft)) * 10) / 10,
      lastIncrease,
      daysSinceIncrease: lastIncrease ? daysUntil(today, new Date(`${lastIncrease}T12:00:00`)) : null,
      flatForAtLeast: !lastIncrease && covered !== null && covered >= 2 ? covered : null,
      lastAdvanceAt: advances[advances.length - 1] ?? null,
      weekConversations: week?.sales ? current.conversations - week.sales.conversations : null,
      weekTouches: week?.sales ? current.touchesTotal - week.sales.touchesTotal : null,
      touchesThisWeek: current.touchesWeek,
      paying: current.paying,
      pilotBest: current.pilotBest,
    };
  }
  const code: CodeTrend[] = [];
  for (const id of live.ventures) {
    const project = live.snapshot?.projects.find((p) => p.id === id);
    const latest = [...rows].reverse().find((r) => r.code?.[id])?.code?.[id];
    if (!project && !latest) continue;
    const week = baseline(rows, today, 7, (r) => Boolean(r.code?.[id]));
    code.push({
      project: id,
      branch: project?.git?.branch ?? latest?.branch ?? null,
      commits7d: project?.git?.commits7d ?? latest?.commits7d ?? null,
      sessions7d: project?.activity.claudeSessions7d ?? latest?.claudeSessions7d ?? null,
      mainAhead: project?.git?.mainGap ? project.git.mainGap.ahead : project?.git ? null : latest?.mainAhead ?? null,
      mainAheadWeekAgo: week?.code?.[id]?.mainAhead ?? null,
    });
  }
  const latestRow = rows[rows.length - 1];
  const calendar = latestRow?.date === today ? latestRow.calendar ?? null : null;
  const unloggedMeetings = calendar && sales && sales.weekConversations !== null && calendar.prospectPast7d > 0 && sales.weekConversations <= 0 ? calendar.prospectPast7d : null;
  return {
    days: rows.length,
    since: rows[0]?.date ?? null,
    sales,
    code,
    team: latestRow?.team ?? {},
    calendar,
    unloggedMeetings,
  };
}

function words(n: number): string {
  const names = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  return names[n] ?? String(n);
}

/**
 * One spoken sentence on momentum, or '' when there is nothing worth saying: a stall in
 * conversations, meetings that never reached the CRM, or a week of building without selling.
 */
export function trendSentence(trends: LedgerTrends): string {
  const s = trends.sales;
  const code = trends.code[0];
  if (s && s.remaining > 0) {
    if (trends.unloggedMeetings) {
      return `You had ${words(trends.unloggedMeetings)} outside meeting${trends.unloggedMeetings === 1 ? '' : 's'} this past week, yet the CRM logged no new conversations; log them.`;
    }
    const stall = s.daysSinceIncrease ?? s.flatForAtLeast;
    const building = code && (code.commits7d ?? 0) + (code.sessions7d ?? 0) > 0;
    const effort = building && code
      ? `, while ${[code.commits7d ? `${words(code.commits7d)} commit${code.commits7d === 1 ? '' : 's'}` : '', code.sessions7d ? `${words(code.sessions7d)} Claude session${code.sessions7d === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ')} went into the code this week`
      : '';
    if (stall !== null && stall >= 3) {
      return `No new conversations in ${s.daysSinceIncrease === null ? 'at least ' : ''}${words(stall)} days${effort}.`;
    }
    if (trends.days < 3 && !s.lastAdvanceAt && s.touchesThisWeek === 0) {
      return `No firm has reached Conversation in two weeks and no outreach is logged this week${effort}.`;
    }
    if (building && code && s.touchesThisWeek < (code.commits7d ?? 0)) {
      return `This week: ${words(s.touchesThisWeek)} outreach touch${s.touchesThisWeek === 1 ? '' : 'es'}${effort}.`;
    }
  }
  return '';
}

/** The ledger as a panel table, newest day first. */
export function ledgerTable(rows: readonly LedgerRow[], venture: string, limit = 21): string {
  const header = ['Date', 'Conversations', 'Touches (week)', 'Pilot', 'Paying', 'Commits 7d', 'Claude 7d', 'Ahead of main', 'Prospect mtgs'];
  const body = [...rows].reverse().slice(0, limit).map((r) => {
    const c = r.code?.[venture];
    return [
      r.date,
      r.sales ? `${r.sales.conversations}/${r.sales.target}` : '—',
      r.sales ? String(r.sales.touchesWeek) : '—',
      r.sales ? `${r.sales.pilotBest}/${r.sales.pilotTarget}` : '—',
      r.sales ? `${r.sales.paying}/${r.sales.payingTarget}` : '—',
      c?.commits7d !== undefined && c?.commits7d !== null ? String(c.commits7d) : '—',
      c?.claudeSessions7d !== undefined && c?.claudeSessions7d !== null ? String(c.claudeSessions7d) : '—',
      c?.mainAhead !== undefined && c?.mainAhead !== null ? String(c.mainAhead) : '—',
      r.calendar ? String(r.calendar.prospectToday) : '—',
    ];
  });
  return [header, ...body].map((r) => r.join('\t')).join('\n');
}

/** Compact text for model prompts and tools (counts only). */
export function trendsText(trends: LedgerTrends, names: (id: string) => string): string {
  const lines: string[] = [];
  lines.push(`Ledger: ${trends.days} day${trends.days === 1 ? '' : 's'} recorded${trends.since ? ` since ${trends.since}` : ''}.`);
  const s = trends.sales;
  if (s) {
    lines.push(`Conversations ${s.total}/${s.target}, ${s.remaining} to go in ${s.daysLeft} days (${s.perDay} a day needed); paying ${s.paying}; best pilot ${s.pilotBest}.`);
    if (s.lastIncrease) lines.push(`Conversation count last rose on ${s.lastIncrease} (${s.daysSinceIncrease} days ago).`);
    else if (s.flatForAtLeast) lines.push(`Conversation count has not risen in the ${s.flatForAtLeast} days recorded.`);
    lines.push(`Latest firm move into Conversation or beyond (feed, ~14 days): ${s.lastAdvanceAt ? s.lastAdvanceAt.slice(0, 10) : 'none'}.`);
    lines.push(`Outreach touches this week: ${s.touchesThisWeek}${s.weekTouches !== null ? `; ${s.weekTouches} over the last 7 days of ledger` : ''}${s.weekConversations !== null ? `; conversations +${s.weekConversations} over 7 days` : ''}.`);
  } else {
    lines.push('Conversations, outreach touches, pilots and paying firms are UNKNOWN — not zero: the sales link is not connected or has not answered. Say so rather than guessing.');
  }
  for (const c of trends.code) {
    lines.push(`${names(c.project)} code: branch ${c.branch ?? 'unknown'}; ${c.commits7d ?? '?'} commits and ${c.sessions7d ?? '?'} Claude sessions in 7 days${c.mainAhead !== null ? `; ${c.mainAhead} commits the default branch lacks${c.mainAheadWeekAgo !== null ? ` (was ${c.mainAheadWeekAgo} a week ago)` : ''}` : ''}.`);
  }
  for (const [id, m] of Object.entries(trends.team)) {
    lines.push(`${names(id)}: ${m.posts7d} board posts, ${m.commits7d} commits, ${m.crmMoves} CRM stage moves in the recent window${m.lastPostAt ? `; last post ${localDate(new Date(m.lastPostAt))}` : '; never posted'}.`);
  }
  if (trends.calendar) lines.push(`Prospect meetings: ${trends.calendar.prospectToday} today, ${trends.calendar.prospectPast7d} in the past 7 days, ${trends.calendar.prospectNext7d} in the next 7.`);
  if (trends.unloggedMeetings) lines.push(`${trends.unloggedMeetings} prospect meetings in the past week while the CRM count did not move: likely unlogged conversations.`);
  return lines.join('\n');
}
