import type { FeedsSnapshot, InvestorSnapshot, SalesFeed, SalesSnapshot, SalesStage } from '@aios/portfolio';
import { ago, projectName, type RunEnv } from '../context';
import { capitalize, spokenCount } from '../jarvis-persona';

/** "$118,961" — whole dollars read cleanly; cents only under $100. */
export function money(n: number): string {
  const abs = Math.abs(n);
  const text = abs < 100 ? abs.toFixed(2) : Math.round(abs).toLocaleString('en-US');
  return `${n < 0 ? '-' : ''}$${text}`;
}

/** "18.96%" / "0.05%" — two decimals, sign carried by the words around it. */
export function percent(n: number): string {
  return `${Math.abs(n).toFixed(2)}%`;
}

const upDown = (n: number) => (n >= 0 ? 'up' : 'down');

export const STAGE_LABEL: Record<SalesStage, string> = {
  lead: 'Lead', contacted: 'Contacted', conversation: 'Conversation', demo: '/pro demo', pilot: 'Pilot', paying: 'Paying', parked: 'Parked', lost: 'Lost',
};

/** One sentence on the investor account, for the brief and the routines. */
export function investingSentence(inv: InvestorSnapshot): string {
  if (!inv.ok || inv.totalPlPct === null || inv.dayPlPct === null) return '';
  return `The investor account is ${upDown(inv.totalPlPct)} ${percent(inv.totalPlPct)} since the ${money(inv.startingEquity)} start, and ${upDown(inv.dayPlPct)} ${percent(inv.dayPlPct)} today.`;
}

/** "4 of 20 conversations with 57 days to the kill criterion" */
export function salesClause(feed: SalesFeed): string {
  const k = feed.killCriterion;
  const days = k.daysLeft >= 0 ? `with ${spokenCount(k.daysLeft, 'day')} to the kill criterion` : `${Math.abs(k.daysLeft)} days past the kill criterion`;
  return `${k.conversations.total} of ${k.conversations.target} conversations ${days}`;
}

/** The brief's money sentence: whichever feeds answered, in one line. */
export function feedsSentence(feeds: FeedsSnapshot, salesName: string): string {
  const inv = feeds.investing?.ok ? investingSentence(feeds.investing).replace(/\.$/, '') : '';
  const sales = feeds.sales?.ok && feeds.sales.feed ? `${salesName} has ${salesClause(feeds.sales.feed)}` : '';
  if (inv && sales) return `${inv}; ${sales}.`;
  return inv ? `${inv}.` : sales ? `${sales}.` : '';
}

function positionsTable(inv: InvestorSnapshot): string {
  const rows = inv.positions.map((p) => [p.symbol, money(p.marketValue), `${p.unrealizedPl >= 0 ? '+' : ''}${money(p.unrealizedPl)}`, `${p.unrealizedPlPct >= 0 ? '+' : ''}${p.unrealizedPlPct.toFixed(2)}%`, `${p.changeTodayPct >= 0 ? '+' : ''}${p.changeTodayPct.toFixed(2)}%`]);
  return [['Symbol', 'Value', 'Unrealized', 'Unrealized %', 'Today %'], ...rows].map((r) => r.join('\t')).join('\n');
}

/** Enhanced investor position summary for detailed brief information */
export function investorPositionSummary(inv: InvestorSnapshot): string {
  if (!inv.ok || inv.positions.length === 0) return '';
  
  // Calculate total portfolio value
  const totalValue = inv.positions.reduce((sum, pos) => sum + pos.marketValue, 0);
  
  // Find top performing positions (by unrealized P&L)
  const topGainers = [...inv.positions]
    .filter(pos => pos.unrealizedPl > 0)
    .sort((a, b) => b.unrealizedPl - a.unrealizedPl)
    .slice(0, 3);
  
  const topLosers = [...inv.positions]
    .filter(pos => pos.unrealizedPl < 0)
    .sort((a, b) => a.unrealizedPl - b.unrealizedPl)
    .slice(0, 3);
  
  // Calculate position concentrations
  const topPositions = [...inv.positions]
    .sort((a, b) => b.marketValue - a.marketValue)
    .slice(0, 5);
  
  const concentration = topPositions.reduce((sum, pos) => sum + (pos.marketValue / totalValue), 0);
  
  let summary = `Portfolio breakdown: ${topPositions.length} positions, `;
  if (concentration > 0.7) {
    summary += `high concentration (${(concentration * 100).toFixed(0)}% in top 5), `;
  } else if (concentration > 0.5) {
    summary += `moderate concentration (${(concentration * 100).toFixed(0)}% in top 5), `;
  } else {
    summary += `well diversified (${(concentration * 100).toFixed(0)}% in top 5), `;
  }
  
  if (topGainers.length > 0) {
    const gainers = topGainers.map(g => `${g.symbol} (+${money(g.unrealizedPl)})`).join(', ');
    summary += `top gainers: ${gainers}. `;
  }
  
  if (topLosers.length > 0) {
    const losers = topLosers.map(l => `${l.symbol} (${money(l.unrealizedPl)})`).join(', ');
    summary += `top losers: ${losers}. `;
  }
  
  return summary;
}

export async function investing(env: RunEnv): Promise<void> {
  const { scope, callsign, portfolio } = env;
  scope.route('orchestrator', 'operations');
  scope.lobe('operations', 1, 'Investor account');
  const { result } = await scope.tool<InvestorSnapshot | null>('operations', 'Read the investor account', { tool: 'investing.account', args: { force: true } });
  if (result.status !== 'ok') {
    scope.say(`I couldn't read the investor account, ${callsign}.`);
    return;
  }
  const inv = result.result;
  if (!inv) {
    scope.say(`No investor account is wired up, ${callsign}. Add feeds.investing to aios.config.json and I'll keep an eye on it.`);
    return;
  }
  const name = projectName(env, inv.project);
  if (!inv.ok || inv.equity === null || inv.dayPl === null || inv.totalPl === null) {
    const detail = (inv.detail ?? 'no answer').replace(/\.$/, '');
    scope.say(`I can't reach the investor account, ${callsign}: ${detail.charAt(0).toLowerCase()}${detail.slice(1)}. Is ${name} running?`);
    return;
  }
  const first = `${callsign}, the investor account stands at ${money(inv.equity)}, ${upDown(inv.totalPl)} ${percent(inv.totalPlPct ?? 0)} since the ${money(inv.startingEquity)} start.`;
  const second = `Today it's ${upDown(inv.dayPl)} ${percent(inv.dayPlPct ?? 0)}, ${money(Math.abs(inv.dayPl))}.`;
  const mover = [...inv.positions].sort((a, b) => Math.abs(b.changeTodayPct) - Math.abs(a.changeTodayPct))[0];
  const third = mover && Math.abs(mover.changeTodayPct) >= 0.5 ? `Biggest mover: ${mover.symbol}, ${upDown(mover.changeTodayPct)} ${percent(mover.changeTodayPct)} today.` : '';
  const detail = [
    `${name} — paper account (read from ${portfolio.config.feeds.investing?.url ?? 'the Investor Council API'})`,
    `Equity ${money(inv.equity)} · cash ${money(inv.cash ?? 0)} · ${spokenCount(inv.positions.length, 'position')}`,
    `Since start (${money(inv.startingEquity)}): ${inv.totalPl >= 0 ? '+' : ''}${money(inv.totalPl)} (${inv.totalPl >= 0 ? '+' : '-'}${percent(inv.totalPlPct ?? 0)})`,
    `Today: ${inv.dayPl >= 0 ? '+' : ''}${money(inv.dayPl)} (${inv.dayPl >= 0 ? '+' : '-'}${percent(inv.dayPlPct ?? 0)}) against yesterday's ${money(inv.lastEquity ?? 0)}`,
  ].join('\n');
  scope.artifact({ kind: 'report', title: 'Investor account', project: inv.project, body: detail });
  if (inv.positions.length) scope.artifact({ kind: 'table', title: 'Positions', project: inv.project, body: positionsTable(inv) });
  scope.say([first, second, third].filter(Boolean).join(' '));
}

function salesReport(feed: SalesFeed, name: string): string {
  const k = feed.killCriterion;
  const pipeline = (Object.keys(STAGE_LABEL) as SalesStage[]).map((s) => `${STAGE_LABEL[s]} ${feed.pipeline[s] ?? 0}`).join(' · ');
  return [
    `${name} CRM — read ${feed.generatedAt.slice(0, 16).replace('T', ' ')} UTC through ${feed.member}'s sales link`,
    `Kill criterion ${k.deadline} (${k.daysLeft} days): ${k.conversations.total}/${k.conversations.target} conversations (attorneys/executors ${k.conversations.attorneys}, advisors ${k.conversations.advisors}) · ${k.conversations.pace}`,
    `Pace: ${k.conversations.recentPerWeek}/week lately, ${k.conversations.neededPerWeek}/week needed`,
    `Pilot: best ${k.pilot.best}/${k.pilot.target} clients${k.pilot.firms.length ? ` — ${k.pilot.firms.map((f) => `${f.name} ${f.clientsConnected}/${f.targetClients} (${f.status})`).join('; ')}` : ' — none recorded'}`,
    `Paying: ${k.paying.count}/${k.paying.target}${k.paying.firms.length ? ` — ${k.paying.firms.join(', ')}, ${money(k.paying.monthlyUsd)}/month` : ''}`,
    `Pipeline: ${pipeline}`,
    `Touches: ${feed.touches.thisWeek} this week, ${feed.touches.total} in all · your week: ${feed.mine.conversations.done}/${feed.mine.conversations.target} conversations, ${feed.mine.touches.done}/${feed.mine.touches.target} touches`,
    `New website leads waiting: ${feed.inbound.newLeads}`,
  ].join('\n');
}

function movesTable(feed: SalesFeed): string {
  return [['When', 'Firm', 'From', 'To', 'By'], ...feed.recentMoves.map((m) => [m.at.slice(0, 10), m.firm, m.from ? STAGE_LABEL[m.from] : '—', STAGE_LABEL[m.to], m.by ?? '—'])]
    .map((r) => r.join('\t'))
    .join('\n');
}

export async function sales(env: RunEnv): Promise<void> {
  const { scope, callsign } = env;
  scope.route('orchestrator', 'operations');
  scope.lobe('operations', 1, 'Sales numbers');
  const { result } = await scope.tool<SalesSnapshot | null>('operations', 'Read the AutoInherit sales link', { tool: 'sales.snapshot', args: { force: true } });
  if (result.status !== 'ok') {
    scope.say(`I couldn't read the sales numbers, ${callsign}.`);
    return;
  }
  const snap = result.result;
  if (!snap) {
    scope.say(`No sales feed is wired up, ${callsign}. Add feeds.sales to aios.config.json and I'll watch the CRM for you.`);
    return;
  }
  const name = projectName(env, snap.project);
  const urlEnv = env.portfolio.config.feeds.sales?.urlEnv ?? 'AUTOINHERIT_SALES_FEED_URL';
  if (!snap.ok && !env.portfolio.salesLinkSet()) {
    // Variable names read badly aloud: the steps go on screen.
    scope.artifact({
      kind: 'checklist',
      title: `Connect ${name} sales`,
      project: snap.project,
      body: [
        `Open the ${name} CRM ▸ Settings ▸ Team ▸ Sales link and press “Make my sales link” (it is shown once).`,
        `Add it to apps/web/.env.local in AIOS: ${urlEnv}=<the link>`,
        'Restart AIOS (Ctrl+C, then npm run jarvis).',
        `Ask “How are ${name} sales?” — the Sales watch routine starts announcing moves on its own.`,
      ].join('\n'),
    });
    scope.say(`${name} isn't connected yet, ${callsign}. Make a sales link in the CRM under Settings, Team, and paste it where the steps on screen say.`);
    return;
  }
  if (!snap.ok || !snap.feed) {
    const detail = (snap.detail ?? 'no answer').replace(/\.$/, '');
    scope.say(`I can't read ${name}'s sales numbers, ${callsign}: ${detail.charAt(0).toLowerCase()}${detail.slice(1)}.`);
    return;
  }
  const feed = snap.feed;
  const k = feed.killCriterion;
  const pace = k.conversations.behindBy > 0 ? `, ${k.conversations.behindBy} behind pace` : ', on pace';
  const first = `${callsign}, ${name} has ${salesClause(feed)}${pace}.`;
  const pilot = k.pilot.firms[0];
  const paying = k.paying.count > 0 ? `${spokenCount(k.paying.count, 'paying firm')}, ${money(k.paying.monthlyUsd)} a month` : 'no paying firm yet';
  const second = pilot ? `${capitalize(pilot.name)} leads the pilots at ${pilot.clientsConnected} of ${pilot.targetClients} clients; ${paying}.` : `No pilot is running, and ${paying}.`;
  const latest = feed.recentMoves[0];
  const leads = feed.inbound.newLeads > 0 ? `${spokenCount(feed.inbound.newLeads, 'new website lead')} waiting` : '';
  const move = latest ? `Latest move: ${latest.firm} to ${STAGE_LABEL[latest.to]}, ${ago(latest.at)}` : '';
  const third = [move, leads].filter(Boolean).join('; ');
  scope.artifact({ kind: 'report', title: `${name} sales`, project: snap.project, body: salesReport(feed, name) });
  if (feed.recentMoves.length) scope.artifact({ kind: 'table', title: 'Stage moves, last 14 days', project: snap.project, body: movesTable(feed) });
  scope.say([first, second, third ? `${capitalize(third)}.` : ''].filter(Boolean).join(' '));
}
