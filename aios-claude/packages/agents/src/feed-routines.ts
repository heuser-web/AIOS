import { localDate, type PortfolioService, type SalesFeed, type SalesStage } from '@aios/portfolio';
import type { RoutineDefinition, RoutineInterrupt } from './routines';
import { money, percent, STAGE_LABEL } from './workers/feeds';

/** Stage moves worth an interruption: a firm getting closer to paying, or lost. */
const LOUD_STAGES: ReadonlySet<SalesStage> = new Set(['conversation', 'demo', 'pilot', 'paying', 'lost']);
const MAX_INTERRUPTS = 3;

export interface FeedRoutineDeps {
  portfolio: PortfolioService;
  callsign: string;
}

/** The brainstem's money watches, present only for the feeds configured in aios.config.json. */
export function feedRoutines({ portfolio, callsign }: FeedRoutineDeps): RoutineDefinition[] {
  const { investing, sales } = portfolio.config.feeds;
  const salesName = sales ? portfolio.project(sales.project)?.name ?? sales.project : '';
  const routines: RoutineDefinition[] = [];

  if (investing) {
    // Day moves worth an interruption, in percent (aios.config.json feeds.investing.dayMarks), largest first.
    const marks = [...(investing.dayMarks ?? [5, 3, 2])].sort((a, b) => b - a);
    routines.push({
      id: 'investing-watch', title: 'Investing watch', lobe: 'operations', intervalMs: 5 * 60_000, initialDelayMs: 9_000,
      description: `Reads the investor account from the Investor Council API every 5 minutes and speaks up when the day moves past ${[...marks].reverse().join(', ')}%.`,
      run: async () => {
        const inv = await portfolio.investing(true);
        if (!inv?.ok || inv.dayPlPct === null || inv.totalPlPct === null || inv.equity === null) {
          return { status: 'warn', summary: inv?.detail ?? 'Investor account unavailable' };
        }
        const day = inv.dayPlPct;
        const mark = marks.find((m) => Math.abs(day) >= m);
        const interrupts: RoutineInterrupt[] = mark
          ? [{
              key: `invest-day-${localDate()}-${day >= 0 ? 'up' : 'down'}-${mark}`,
              text: `${day >= 0 ? 'Good news' : 'Heads up'}, ${callsign}: the investor account is ${day >= 0 ? 'up' : 'down'} ${percent(day)} today, ${money(Math.abs(inv.dayPl ?? 0))}.`,
              severity: day <= -3 ? 'warn' : 'info',
              lobe: 'operations',
            }]
          : [];
        return {
          status: 'ok',
          summary: `${money(inv.equity)} · ${inv.totalPlPct >= 0 ? '+' : '-'}${percent(inv.totalPlPct)} since start · ${day >= 0 ? '+' : '-'}${percent(day)} today`,
          interrupts,
        };
      },
    });
  }

  if (sales) {
    // What the last read showed. The first read after boot only sets this, so a restart never replays old news.
    let seen: { moves: Set<number>; conversations: number; paying: number; leads: number } | null = null;
    routines.push({
      id: 'sales-watch', title: 'Sales watch', lobe: 'operations', intervalMs: 5 * 60_000, initialDelayMs: 15_000,
      description: `Reads ${salesName}'s private sales link every 5 minutes and announces stage moves, new conversations, paying firms and website leads.`,
      run: async () => {
        const snap = await portfolio.sales(true);
        if (!snap?.ok || !snap.feed) return { status: 'warn', summary: snap?.detail ?? 'Sales link unavailable' };
        const feed = snap.feed;
        const interrupts = seen ? salesInterrupts(feed, seen, salesName, callsign) : [];
        seen = {
          moves: new Set(feed.recentMoves.map((m) => m.id)),
          conversations: feed.killCriterion.conversations.total,
          paying: feed.killCriterion.paying.count,
          leads: feed.inbound.newLeads,
        };
        const k = feed.killCriterion;
        return {
          status: k.conversations.behindBy > 0 ? 'warn' : 'ok',
          summary: `${k.conversations.total}/${k.conversations.target} conversations · pilot ${k.pilot.best}/${k.pilot.target} · paying ${k.paying.count}/${k.paying.target} · ${k.daysLeft}d left`,
          interrupts,
        };
      },
    });
  }
  return routines;
}

export function salesInterrupts(
  feed: SalesFeed,
  seen: { moves: Set<number>; conversations: number; paying: number; leads: number },
  name: string,
  callsign: string,
): RoutineInterrupt[] {
  const out: RoutineInterrupt[] = [];
  const k = feed.killCriterion;
  if (k.paying.count > seen.paying) {
    const firm = k.paying.firms[k.paying.firms.length - 1];
    out.push({ key: `sales-paying-${k.paying.count}`, text: `${callsign}, ${name} has a paying firm${firm ? `: ${firm}` : ''}. That's ${k.paying.count} of ${k.paying.target}.`, publicText: `${name} has a new paying firm: ${k.paying.count} of ${k.paying.target}.`, severity: 'info', lobe: 'operations' });
  }
  const moves = feed.recentMoves.filter((m) => !seen.moves.has(m.id) && LOUD_STAGES.has(m.to) && m.to !== 'paying').reverse();
  for (const m of moves) {
    out.push({
      key: `sales-move-${m.id}`,
      text: m.to === 'lost' ? `${m.firm} was marked lost in ${name}.` : `${m.firm} just moved to ${STAGE_LABEL[m.to]} in ${name}${m.by ? `, logged by ${m.by}` : ''}.`,
      publicText: m.to === 'lost' ? `A firm was marked lost in ${name}.` : `A firm moved to ${STAGE_LABEL[m.to]} in ${name}.`,
      severity: 'info',
      lobe: 'operations',
    });
  }
  if (k.conversations.total > seen.conversations) {
    out.push({ key: `sales-conversations-${k.conversations.total}`, text: `That's conversation ${k.conversations.total} of ${k.conversations.target} toward the kill criterion, ${callsign}.`, severity: 'info', lobe: 'operations' });
  }
  if (feed.inbound.newLeads > seen.leads) {
    const fresh = feed.inbound.newLeads - seen.leads;
    out.push({ key: `sales-leads-${feed.today}-${feed.inbound.newLeads}`, text: `${fresh === 1 ? 'A new website lead is' : `${fresh} new website leads are`} waiting in the ${name} inbox.`, severity: 'info', lobe: 'operations' });
  }
  return out.slice(0, MAX_INTERRUPTS);
}
