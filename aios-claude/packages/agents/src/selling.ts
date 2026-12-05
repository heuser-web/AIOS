import type { SalesFeed, SalesPlanFirm } from '@aios/portfolio';
import { sessionsTodayOf, touchesTodayOf, type LedgerRow } from './ledger';

/**
 * Selling: the part of AIOS that turns the CRM's numbers into the day's work. The CRM already
 * decides who to reach (its Today view, dealt between the founders); this module decides how much
 * is enough today, says so in the morning, checks at five, objects when the day goes into code
 * instead, and writes the verdict when the kill criterion's date comes.
 *
 * Firm names appear only in private text; every `publicText` is counts.
 */

const DAY_MS = 86_400_000;

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Monday–Friday, for a YYYY-MM-DD date. */
export function isWeekday(date: string): boolean {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day >= 1 && day <= 5;
}

/** Weekdays from `today` through the end of the CRM week that began on `weekStart`, today included (at least 1). */
export function workdaysLeft(today: string, weekStart: string): number {
  const end = addDays(weekStart, 6);
  let n = 0;
  for (let d = today; d <= end; d = addDays(d, 1)) if (isWeekday(d)) n += 1;
  return Math.max(1, n);
}

/** Weekdays of the CRM week already behind `today` (today excluded). */
function workdaysElapsed(today: string, weekStart: string): number {
  let n = 0;
  for (let d = weekStart; d < today; d = addDays(d, 1)) if (isWeekday(d)) n += 1;
  return n;
}

export interface Quota {
  date: string;
  /** Touches to log today. */
  target: number;
  /** Touches logged today. */
  done: number;
  /** The CRM's weekly touch target for the link owner, and what they have logged this week. */
  weekTarget: number;
  weekDone: number;
  /** The even split would have asked for more than twice the normal day; capped there. */
  capped: boolean;
}

/**
 * Today's outreach quota: what is left of the CRM's weekly target, spread over the weekdays left
 * (capped at twice a normal day, so a lost Monday doesn't turn Friday into an impossible number).
 * Without a weekly target, the CRM's new-firm deal per day. Null when neither exists.
 */
export function dailyQuota(feed: SalesFeed, row?: LedgerRow): Quota | null {
  const today = feed.today;
  const weekTarget = feed.mine.touches.target;
  const weekDone = feed.mine.touches.done;
  const done = feed.plan?.touchesToday ?? (row?.date === today ? touchesTodayOf(row) : null) ?? 0;
  if (weekTarget <= 0) {
    const perDay = feed.plan?.outreachPerDay ?? 0;
    return perDay > 0 ? { date: today, target: perDay, done, weekTarget, weekDone, capped: false } : null;
  }
  const left = Math.max(0, weekTarget - Math.max(0, weekDone - done));
  const normal = Math.ceil(weekTarget / 5);
  const even = Math.ceil(left / workdaysLeft(today, feed.mine.weekStart));
  const capped = even > normal * 2;
  return { date: today, target: capped ? normal * 2 : even, done, weekTarget, weekDone, capped };
}

function place(f: SalesPlanFirm): string {
  return [f.city, f.state].filter(Boolean).join(', ');
}

function absoluteUrl(url: string): string | null {
  return /^https?:\/\//.test(url) ? url : null;
}

/** "Fabrikam Trust — Reno, NV (A)" */
export function firmLine(f: SalesPlanFirm, links: boolean): string {
  const url = links ? absoluteUrl(f.url) : null;
  return `${f.firm}${place(f) ? ` — ${place(f)}` : ''} (${f.band})${f.overdue ? ', overdue' : ''}${url ? ` ${url}` : ''}`;
}

/** The CRM's address, from the plan's links (null for a laptop dev server nobody else can open). */
export function crmOrigin(feed: SalesFeed): string | null {
  const url = feed.plan?.outreach[0]?.url ?? feed.plan?.due[0]?.url;
  const origin = url ? /^https?:\/\/[^/]+/.exec(url)?.[0] ?? null : null;
  return origin && !/\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::|$)/.test(origin) ? origin : null;
}

/**
 * The morning call list for the digest: follow-ups first, then the new firms the CRM dealt today.
 * `lines` names firms (private channels); `publicLines` is counts only.
 */
export function callList(feed: SalesFeed, quota: Quota | null, options: { links?: boolean; max?: number } = {}): { lines: string[]; publicLines: string[] } | null {
  const plan = feed.plan;
  if (!plan) return null;
  const links = options.links ?? true;
  const max = options.max ?? 5;
  const need = quota && quota.target > 0 ? `${quota.target} touches today${quota.weekTarget ? ` (${quota.weekDone}/${quota.weekTarget} this week)` : ''}` : '';
  const lines: string[] = [];
  const firms = plan.outreach.length + plan.dueCount;
  lines.push(`• Today's list${need ? `: ${need}` : ''}${firms ? '' : ' is empty: no follow-ups due and no new firms dealt'}`);
  for (const f of plan.due.slice(0, max)) lines.push(`  ↻ ${firmLine(f, links)}`);
  if (plan.dueCount > max) lines.push(`  …and ${plan.dueCount - max} more follow-ups in the CRM`);
  for (const f of plan.outreach.slice(0, max)) lines.push(`  → ${firmLine(f, links)}`);
  if (plan.drafts) lines.push(`  ${plan.drafts} touch${plan.drafts === 1 ? '' : 'es'} started and never logged: log ${plan.drafts === 1 ? 'it' : 'them'} first`);
  const publicLines = [
    `• Today: ${plan.dueCount} follow-up${plan.dueCount === 1 ? '' : 's'} and ${plan.outreach.length} new firm${plan.outreach.length === 1 ? '' : 's'} on your CRM list${need ? `; ${need}` : ''}`,
  ];
  return { lines, publicLines };
}

/** The 5pm check, or null when the quota is met (or there is none). */
export function quotaCheck(feed: SalesFeed, quota: Quota | null, callsign: string): { text: string; publicText: string } | null {
  if (!quota || quota.target <= 0 || quota.done >= quota.target) return null;
  const k = feed.killCriterion;
  const left = quota.target - quota.done;
  const next = feed.plan?.due[0] ?? feed.plan?.outreach[0];
  const days = k.daysLeft > 0 ? ` with ${k.daysLeft} day${k.daysLeft === 1 ? '' : 's'} to ${k.deadline}` : '';
  return {
    text: `${callsign}, ${quota.done} of ${quota.target} outreach touches today${days}. ${left} more before you stop${next ? `; start with ${next.firm}${next.city ? ` in ${next.city}` : ''}` : ''}.`,
    publicText: `${quota.done}/${quota.target} outreach touches today${days}.`,
  };
}

/** Building today: Claude sessions since the day's first reading, and whether a commit landed today. */
export function buildingToday(row: LedgerRow | undefined, venture: string, today: string): { sessions: number; commit: boolean } {
  const sessions = sessionsTodayOf(row, venture) ?? 0;
  const commit = (row?.code?.[venture]?.lastCommitAt ?? '').slice(0, 10) === today;
  return { sessions, commit };
}

/** The building-instead-of-selling alarm: worth saying once a day when the code got the hours and outreach got none. */
export function buildVsSell(feed: SalesFeed, quota: Quota | null, building: { sessions: number; commit: boolean }, ventureName: string, callsign: string): { text: string; publicText: string } | null {
  if (!quota || quota.target <= 0 || quota.done > 0) return null;
  if (building.sessions < 2 && !building.commit) return null;
  const work = [building.sessions ? `${building.sessions} Claude session${building.sessions === 1 ? '' : 's'}` : '', building.commit ? 'a commit' : ''].filter(Boolean).join(' and ');
  const k = feed.killCriterion;
  return {
    text: `${callsign}, ${work} on ${ventureName} today and no outreach logged. ${k.conversations.total} of ${k.conversations.target} conversations, ${k.daysLeft} days left: log ${quota.target} touches before more code.`,
    publicText: `Code work today, no outreach logged; ${quota.target} touches needed.`,
  };
}

/** For a teammate: their touches this week against the link owner's weekly pace, by today. */
export function teammateBehind(feed: SalesFeed, touchesWeek: number | undefined): { expected: number; done: number } | null {
  if (touchesWeek === undefined || feed.mine.touches.target <= 0 || !isWeekday(feed.today)) return null;
  const expected = Math.round((feed.mine.touches.target * (workdaysElapsed(feed.today, feed.mine.weekStart) + 1)) / 5);
  return touchesWeek < expected ? { expected, done: touchesWeek } : null;
}

export type KillVerdict = 'met' | 'paying' | 'revisit' | 'untested';

export interface KillReview {
  verdict: KillVerdict;
  deadline: string;
  headline: string;
  /** Two or three sentences for the voice and the push. */
  spoken: string;
  /** The full write-up, markdown. */
  report: string;
  publicText: string;
}

/** Extension the review proposes when the test was never run. */
export const EXTENSION_WEEKS = 4;

function longDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/**
 * The kill-criterion review: the founders' own rule ("no paying customer after 20 conversations
 * plus one pilot means revisit in 90 days") applied to the CRM's numbers, with the ledger's record
 * of how the time was spent. When the conversations never happened the rule can't fire, and the
 * review says so instead of pretending it was a verdict on the product.
 */
export function killReview(feed: SalesFeed, rows: readonly LedgerRow[], ventureName: string, venture: string | null, partner: string | null = null): KillReview {
  const k = feed.killCriterion;
  const c = k.conversations;
  const convOk = c.total >= c.target;
  const pilotOk = k.pilot.best >= k.pilot.target;
  const payingOk = k.paying.count >= Math.max(1, k.paying.target);
  const inWindow = rows.filter((r) => r.date >= k.startDate && r.date <= k.deadline);
  const quotaDays = inWindow.filter((r) => r.quota && r.quota.target > 0);
  const kept = quotaDays.filter((r) => (r.quota?.done ?? 0) >= (r.quota?.target ?? 1)).length;
  const first = inWindow.find((r) => venture && r.code?.[venture]);
  const last = [...inWindow].reverse().find((r) => venture && r.code?.[venture]);
  const sessions = venture && first && last ? (last.code?.[venture]?.claudeSessions ?? 0) - (first.code?.[venture]?.claudeSessions ?? 0) : null;
  const remaining = Math.max(0, c.target - c.total);
  const extendTo = addDays(k.deadline, EXTENSION_WEEKS * 7);
  const perWeek = Math.ceil(remaining / EXTENSION_WEEKS);
  const revisit = addDays(k.deadline, 90);

  let verdict: KillVerdict;
  let headline: string;
  let decision: string[];
  if (payingOk && convOk && pilotOk) {
    verdict = 'met';
    headline = 'The kill criterion is met: continue.';
    decision = ['Continue. Set the next milestone (paying firms and monthly revenue) with a date, the same way.'];
  } else if (payingOk) {
    verdict = 'paying';
    headline = `A firm pays, so the rule does not fire: continue.`;
    decision = [`Continue, and finish what the criterion asked for: ${convOk ? '' : `${remaining} more conversations`}${!convOk && !pilotOk ? ' and ' : ''}${pilotOk ? '' : `a ${k.pilot.target}-client pilot`}.`];
  } else if (convOk && pilotOk) {
    verdict = 'revisit';
    headline = `No paying firm after ${c.total} conversations and a ${k.pilot.best}-client pilot: the rule says revisit.`;
    decision = [`Your rule: revisit in 90 days, on ${longDate(revisit)}. Stop new building now; keep only what serves the pilot firms.`];
  } else {
    verdict = 'untested';
    headline = `The test was not run: ${c.total} of ${c.target} conversations${pilotOk ? '' : `, best pilot ${k.pilot.best} of ${k.pilot.target} clients`}.`;
    decision = [
      `This is a verdict on the selling, not on ${ventureName}. Decide it together today, one of two ways:`,
      `1. Extend ${EXTENSION_WEEKS} weeks to ${longDate(extendTo)}, only with both founders on the daily touch quota: ${perWeek} conversations a week from now on.`,
      `2. Stop, and say so plainly.`,
      `Do not extend without the quota: an extension without the quota just repeats the last ${Math.max(1, Math.round((Date.parse(`${k.deadline}T12:00:00Z`) - Date.parse(`${k.startDate}T12:00:00Z`)) / DAY_MS))} days.`,
    ];
  }

  const evidence = [
    `Conversations: ${c.total}/${c.target} (attorneys/executors ${c.attorneys}, advisors ${c.advisors}); ${c.pace}`,
    `Pilot: best ${k.pilot.best}/${k.pilot.target} clients${k.pilot.firms.length ? ` (${k.pilot.firms.map((f) => `${f.name}, ${f.status}`).join('; ')})` : ''}`,
    `Paying: ${k.paying.count}/${k.paying.target}${k.paying.monthlyUsd ? `, $${k.paying.monthlyUsd}/month` : ''}`,
    `Pipeline: ${Object.entries(feed.pipeline).filter(([, n]) => n > 0).map(([s, n]) => `${s} ${n}`).join(', ') || 'empty'}`,
    `Outreach touches logged: ${feed.touches.total} in all`,
    quotaDays.length ? `Daily touch quota kept on ${kept} of ${quotaDays.length} weekdays AIOS recorded` : 'No daily quota was recorded in the window',
    sessions !== null && sessions > 0 ? `${sessions} Claude sessions on ${ventureName} in the window` : '',
  ].filter(Boolean);

  const report = [
    `# ${ventureName}: kill-criterion review, ${k.deadline}`,
    '',
    `**${headline}**`,
    '',
    `The rule: 20 professional conversations, one ${k.pilot.target}-client attorney pilot and a first paying firm by ${k.deadline}; no paying customer after 20 conversations plus one pilot means revisit in 90 days.`,
    '',
    '## The numbers',
    ...evidence.map((e) => `- ${e}`),
    '',
    '## Decision',
    ...decision,
    '',
    `_Written by AIOS from the CRM's sales link (read ${feed.generatedAt.slice(0, 16).replace('T', ' ')} UTC) and ${inWindow.length} day${inWindow.length === 1 ? '' : 's'} of ledger._`,
  ].join('\n');

  const spoken = verdict === 'untested'
    ? `${headline} Extend ${EXTENSION_WEEKS} weeks with both of you on the daily quota, or stop; decide it${partner ? ` with ${partner}` : ''} today.`
    : `${headline} ${decision[0]}`;
  return {
    verdict,
    deadline: k.deadline,
    headline,
    spoken,
    report,
    publicText: `Kill-criterion review for ${k.deadline}: ${c.total}/${c.target} conversations, pilot ${k.pilot.best}/${k.pilot.target}, paying ${k.paying.count}/${k.paying.target}. Verdict: ${verdict}.`,
  };
}

/** The countdown line, three days and one day out. */
export function killCountdown(feed: SalesFeed, callsign: string): { text: string; publicText: string } | null {
  const k = feed.killCriterion;
  if (k.daysLeft !== 3 && k.daysLeft !== 1) return null;
  const c = k.conversations;
  const when = k.daysLeft === 1 ? 'Tomorrow is' : 'Three days to';
  const text = `${callsign}, ${when} ${k.deadline}: ${c.total} of ${c.target} conversations, pilot ${k.pilot.best} of ${k.pilot.target}, ${k.paying.count} paying. On the day I'll write the review against your rule; ${c.total < c.target ? 'as it stands, the test will not have been run.' : 'the numbers decide it.'}`;
  return { text, publicText: `${when} the kill criterion (${k.deadline}): ${c.total}/${c.target} conversations, ${k.paying.count} paying.` };
}
