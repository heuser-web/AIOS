import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localDate, type AiosConfig, type PortfolioService, type SalesFeed } from '@aios/portfolio';
import type { CommitmentStore } from './commitments';
import { ventureIds } from './insight';
import { feedOwner, type LedgerStore } from './ledger';
import type { TeamNotifier } from './notify';
import type { RoutineDefinition, RoutineInterrupt } from './routines';
import { buildingToday, buildVsSell, crmOrigin, dailyQuota, isWeekday, killCountdown, killReview, quotaCheck, teammateBehind, type Quota } from './selling';

export interface SellingRoutineDeps {
  config: AiosConfig;
  portfolio: PortfolioService;
  ledger: LedgerStore;
  commitments?: CommitmentStore;
  team?: TeamNotifier;
  callsign: string;
  /** Whose quota promises these are: the Mac's local founder; null on a shared server. */
  owner: string | null;
  /** The morning hour (the digest's); teammate morning texts and the review wait for it. */
  morningHour?: number;
  /** Local hour of the quota check (default 17) and of the earliest building-instead-of-selling alarm (default 11). */
  checkHour?: number;
  alarmHour?: number;
  /** Where the kill-criterion review is written (null: not written to disk). */
  reviewsDir?: string | null;
  now?: () => number;
}

/** AIOS_SELL_CHECK_AT ("17", "17:30", "off") → an hour, or null for no check. */
export function parseCheckHour(raw: string | undefined, fallback = 17): number | null {
  if (raw === undefined || raw.trim() === '') return fallback;
  if (/^(?:off|none|no)$/i.test(raw.trim())) return null;
  const hour = Number(/^(\d{1,2})/.exec(raw.trim())?.[1]);
  return Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : fallback;
}

export const QUOTA_SOURCE = 'quota';

/** "Log 7 outreach touches today" */
export function quotaText(target: number): string {
  return `Log ${target} outreach touch${target === 1 ? '' : 'es'} today`;
}

/** Yesterday's (and older) quota promises close as kept or missed by the ledger, so they never nag as "overdue". */
export function settleQuotaPromises(store: CommitmentStore, ledger: LedgerStore, owner: string | null, today: string): number {
  const rows = new Map(ledger.list().map((r) => [r.date, r]));
  let closed = 0;
  for (const c of store.list({ owner, kind: 'promise' })) {
    if (c.source !== QUOTA_SOURCE || !c.due || c.due >= today) continue;
    const q = rows.get(c.due)?.quota;
    store.close(c.id, q && q.done >= q.target ? 'done' : 'dropped');
    closed += 1;
  }
  return closed;
}

/** Today's quota as a promise: opened while it is short, closed as done when it is met. */
export function syncQuotaPromise(store: CommitmentStore, owner: string | null, quota: Quota): void {
  const existing = store.list({ owner, kind: 'promise' }).find((c) => c.source === QUOTA_SOURCE && c.due === quota.date);
  if (quota.target <= 0) return;
  if (existing) {
    if (quota.done >= quota.target) store.close(existing.id, 'done');
  } else if (quota.done < quota.target) {
    store.promise({ text: quotaText(quota.target), due: quota.date, owner, source: QUOTA_SOURCE });
  }
}

function salesFeedOf(snapshot: Awaited<ReturnType<PortfolioService['snapshot']>>): SalesFeed | null {
  return snapshot.feeds.sales?.ok ? snapshot.feeds.sales.feed : null;
}

/**
 * The selling routines: the sell-watch (the day's quota as a promise, the building-instead-of-
 * selling alarm, the five o'clock check, the teammate's morning and evening texts) and the kill
 * review (countdown three days and one day out, the written verdict on the day).
 */
export function sellingRoutines(deps: SellingRoutineDeps): RoutineDefinition[] {
  const now = () => deps.now?.() ?? Date.now();
  const checkHour = deps.checkHour ?? 17;
  const alarmHour = deps.alarmHour ?? 11;
  const morningHour = deps.morningHour ?? 8;
  const members = deps.config.team?.members ?? [];
  const ventureName = (id: string | null) => (id ? deps.portfolio.project(id)?.name ?? id : 'The venture');

  const sellWatch: RoutineDefinition = {
    id: 'sell-watch', title: 'Sell watch', lobe: 'operations', intervalMs: 15 * 60_000, initialDelayMs: 15_000,
    description: `Turns the CRM's weekly touch target into today's quota and tracks it as a promise; objects from ${alarmHour}:00 when the day goes into code and no outreach; checks the quota at ${checkHour}:00; texts the other founder their numbers when a channel is set.`,
    run: async () => {
      const at = new Date(now());
      const today = localDate(at);
      const hour = at.getHours();
      if (deps.commitments) settleQuotaPromises(deps.commitments, deps.ledger, deps.owner, today);
      const snapshot = await deps.portfolio.snapshot();
      const feed = salesFeedOf(snapshot);
      if (!feed) return { status: 'ok', summary: 'No sales link: no quota to watch', interrupts: [] };
      if (feed.today !== today) return { status: 'ok', summary: `The sales link still reads ${feed.today}`, interrupts: [] };
      const venture = ventureIds(deps.config, snapshot)[0] ?? null;
      const name = ventureName(venture);
      const row = deps.ledger.list().find((r) => r.date === today);
      const quota = dailyQuota(feed, row);
      const weekday = isWeekday(today);
      const interrupts: RoutineInterrupt[] = [];

      if (quota && weekday) {
        deps.ledger.record({ date: today, at: now(), quota: { target: quota.target, done: quota.done } });
        if (deps.commitments) syncQuotaPromise(deps.commitments, deps.owner, quota);
        if (venture && hour >= alarmHour && hour < checkHour) {
          const alarm = buildVsSell(feed, quota, buildingToday(row, venture, today), name, deps.callsign);
          if (alarm) interrupts.push({ key: `build-vs-sell-${today}`, text: alarm.text, publicText: alarm.publicText, severity: 'warn', lobe: 'operations', push: { kind: 'interrupt', title: 'Selling, not building' } });
        }
        if (hour >= checkHour && hour < 22) {
          const check = quotaCheck(feed, quota, deps.callsign);
          if (check) interrupts.push({ key: `quota-${today}`, text: check.text, publicText: check.publicText, severity: 'warn', lobe: 'operations', push: { kind: 'interrupt', title: 'Outreach today' } });
        }
      }

      const sentTo: string[] = [];
      if (deps.team && weekday) {
        const owner = feedOwner(feed, members);
        const k = feed.killCriterion;
        const origin = crmOrigin(feed);
        for (const member of members) {
          if (member.id === owner?.id || !deps.team.has(member.id)) continue;
          const touchesWeek = owner && members.length === 2 ? Math.max(0, feed.touches.thisWeek - feed.mine.touches.done) : undefined;
          const title = `AIOS · ${name}`;
          if (hour >= morningHour && hour < 12) {
            const text = `${member.name}, ${k.conversations.total} of ${k.conversations.target} conversations with ${k.daysLeft} days to ${k.deadline}. Your firms for today are in the CRM under Today${origin ? `: ${origin}/crm` : ''}.${touchesWeek !== undefined ? ` Your touches this week: ${touchesWeek}.` : ''}`;
            if ((await deps.team.send(member.id, `team-morning-${member.id}-${today}`, title, text)) === 'sent') sentTo.push(member.name);
          }
          if (hour >= checkHour && hour < 21) {
            const behind = teammateBehind(feed, touchesWeek);
            if (behind) {
              const text = `${member.name}, ${behind.done} outreach touch${behind.done === 1 ? '' : 'es'} from you this week; the pace is ${behind.expected} by tonight. ${k.daysLeft} days to ${k.deadline}.${origin ? ` ${origin}/crm` : ''}`;
              if ((await deps.team.send(member.id, `team-evening-${member.id}-${today}`, title, text)) === 'sent') sentTo.push(member.name);
            }
          }
        }
      }

      const summary = quota ? `${quota.done}/${quota.target} touches today${quota.capped ? ' (capped)' : ''}` : 'No touch target in the CRM';
      return {
        status: interrupts.length ? 'warn' : 'ok',
        summary: `${summary}${weekday ? '' : ' · weekend'}${sentTo.length ? ` · texted ${sentTo.join(', ')}` : ''}`,
        interrupts,
      };
    },
  };

  const killWatch: RoutineDefinition = {
    id: 'kill-review', title: 'Kill-criterion review', lobe: 'orchestrator', intervalMs: 30 * 60_000, initialDelayMs: 50_000,
    description: 'Counts down three days and one day before the kill criterion, and on the day writes the review against your own rule and sends it to your phone.',
    run: async () => {
      const at = new Date(now());
      const snapshot = await deps.portfolio.snapshot();
      const feed = salesFeedOf(snapshot);
      if (!feed) return { status: 'ok', summary: 'No sales link: no kill criterion to watch', interrupts: [] };
      const k = feed.killCriterion;
      const summary = k.daysLeft >= 0 ? `${k.daysLeft} days to ${k.deadline}` : `${-k.daysLeft} days past ${k.deadline}`;
      if (at.getHours() < morningHour || at.getHours() >= 21) return { status: 'ok', summary, interrupts: [] };
      const interrupts: RoutineInterrupt[] = [];
      const countdown = killCountdown(feed, deps.callsign);
      if (countdown) {
        interrupts.push({
          key: `kill-countdown-${k.deadline}-${k.daysLeft}`, text: countdown.text, publicText: countdown.publicText, severity: 'warn', lobe: 'orchestrator',
          push: { kind: 'digest', title: 'Kill criterion', text: countdown.text, publicText: countdown.publicText },
        });
      }
      if (k.daysLeft <= 0 && k.daysLeft >= -7) {
        const venture = ventureIds(deps.config, snapshot)[0] ?? null;
        const owner = feedOwner(feed, members);
        const partner = members.filter((m) => m.id !== (owner?.id ?? deps.owner)).map((m) => m.name)[0] ?? null;
        const review = killReview(feed, deps.ledger.list(), ventureName(venture), venture, partner);
        let where = '';
        if (deps.reviewsDir) {
          const file = join(deps.reviewsDir, `kill-criterion-${k.deadline}.md`);
          if (!existsSync(file)) {
            await mkdir(deps.reviewsDir, { recursive: true });
            await writeFile(file, review.report, 'utf8');
          }
          where = `\nFull review: ${file}`;
        }
        interrupts.push({
          key: `kill-review-${k.deadline}`, text: `${deps.callsign}, ${review.spoken}`, publicText: review.publicText, severity: 'critical', lobe: 'orchestrator',
          push: { kind: 'digest', title: `${ventureName(venture)}: kill-criterion review`, text: `${review.spoken}${where}`, publicText: review.publicText },
        });
      }
      return { status: interrupts.length ? 'warn' : 'ok', summary, interrupts };
    },
  };

  return [sellWatch, killWatch];
}
