import { isProspectMeeting, localDate, type PortfolioSnapshot, type ProjectSnapshot, type ServiceHealth } from '@aios/portfolio';
import { trackAdvice } from '../answer-context';
import { ago, nextStepOf, projectName, sinceMonth, soleVenture, spokenDate, spokenLabel, teammates, type RunEnv } from '../context';
import { spokenDue } from '../due';
import { gatherInsight, memberWeek, momentumSentence, slippedSentence, type Insight } from '../insight';
import { trendsText } from '../ledger';
import { capitalize, humanList, pick, relativeDays, spokenCount } from '../jarvis-persona';
import { asksFor, unreadFor, type TeamMessage } from '../team';
import { feedsSentence, investorPositionSummary, salesClause, STAGE_LABEL } from './feeds';
import { gist } from './team';

export async function readSnapshot(env: RunEnv, parentId: string | null, force = false): Promise<PortfolioSnapshot | null> {
  const { scope } = env;
  scope.route('orchestrator', 'operations');
  scope.lobe('operations', 0.9, 'Portfolio scan');
  const { result } = await scope.tool<PortfolioSnapshot>('operations', 'Read portfolio state (git · planning · services)', { tool: 'portfolio.snapshot', args: { force } }, { parentId });
  if (result.status !== 'ok') {
    scope.say(`I couldn't read the portfolio, ${env.callsign}: ${result.status === 'denied' ? result.reason : result.status === 'error' ? result.error : 'awaiting approval'}.`);
    return null;
  }
  return result.result;
}

/** "Roblox Claude proxy" → "the Roblox Claude proxy"; "Ollama" stays bare. */
export function serviceNoun(name: string): string {
  return /\b(?:API|proxy|server|daemon|service)\b/i.test(name) ? `the ${name}` : name;
}

export function servicesSentence(services: ServiceHealth[]): string {
  const watched = services.filter((s) => s.alertOnDown);
  const down = watched.filter((s) => !s.ok);
  const up = watched.filter((s) => s.ok);
  if (watched.length === 0) return '';
  if (down.length === 0) {
    const names = humanList(up.map((s) => serviceNoun(s.name)));
    return up.length === 1 ? `${capitalize(names)} is answering.` : `${capitalize(names)} are all answering.`;
  }
  if (up.length === 0) return `None of your services are answering — ${humanList(down.map((s) => serviceNoun(s.name)))} included.`;
  return `${capitalize(humanList(down.map((s) => serviceNoun(s.name))))} ${down.length === 1 ? "isn't" : "aren't"} answering; the rest are fine.`;
}

/** Commit subjects read aloud without conventional-commit prefixes ("feat(crm): ") or [TAGS]; "CRM: …" stays. */
export function speakableSubject(subject: string, max = 80): string {
  const clean = subject.replace(/^(?:feat|fix|chore|docs|refactor|perf|test|tests|build|ci|style|revert|wip)(?:\([^)]*\))?!?:\s*/i, '').replace(/\[[^\]]+\]\s*/g, '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).replace(/[\s,;:—-]+$/, '')}…`;
}

function projectTable(snapshot: PortfolioSnapshot): string {
  const header = ['#', 'Project', 'Claude', 'Cursor', 'Commits 30d', 'Branch', 'Uncommitted', 'Last commit', 'Planning'];
  const rows = snapshot.projects.map((p) => [
    String(p.activity.rank),
    p.name,
    String(p.activity.claudeSessions),
    String(p.activity.cursorSessions),
    p.git ? String(p.git.commits30d) : '—',
    p.git?.branch ?? 'no git',
    p.git ? String(p.git.dirty) : '—',
    p.git?.lastCommit ? `${p.git.lastCommit.date.slice(0, 10)} ${p.git.lastCommit.subject.slice(0, 48)}` : '—',
    p.planning[0] ? `${p.planning[0].milestone ?? ''} ${p.planning[0].status ?? ''}`.trim() : '—',
  ]);
  return [header, ...rows].map((r) => r.join('\t')).join('\n');
}

/** What the founders' channel holds for the speaker: unread messages and open asks. */
function channelFor(env: RunEnv): { unread: TeamMessage[]; asks: TeamMessage[] } {
  if (!env.team || !env.actor) return { unread: [], asks: [] };
  const messages = env.team.list(200);
  return { unread: unreadFor(messages, env.actor.id, env.team.lastRead(env.actor.id)), asks: asksFor(messages, env.actor.id) };
}

/**
 * The brief for a team running one venture: the number that decides the company, what the
 * other founder left, then leads or code. Three sentences; the full picture on the panel.
 */
async function ventureBrief(env: RunEnv, id: string): Promise<void> {
  const { scope, callsign } = env;
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Plan briefing');
  const name = projectName(env, id);
  const plan = scope.step('orchestrator', `Plan: ${name} briefing`, { detail: 'Kill criterion → founders\' channel → leads → code → three sentences' });
  const snapshot = await readSnapshot(env, plan.id);
  const project = snapshot?.projects.find((p) => p.id === id);
  if (!snapshot || !project) return plan.fail('Portfolio unavailable');
  plan.done();
  scope.route('operations', 'orchestrator');
  scope.lobe('orchestrator', 0.8, 'Compose');
  const sales = snapshot.feeds.sales?.ok ? snapshot.feeds.sales.feed : null;
  const dates = snapshot.deadlines.filter((d) => d.project === id && d.daysLeft >= 0);
  const kill = dates.find((d) => /kill/i.test(d.label));
  const next = dates.find((d) => !/kill/i.test(d.label)) ?? null;
  const { unread, asks } = channelFor(env);
  const mates = teammates(env).map((m) => m.name);

  // What AIOS remembers over time: the ledger, promises and advice, the calendar, the team's week.
  const insight = await gatherInsight(env, snapshot, { owner: env.actor?.id ?? null, record: true });
  const pace = sales ? (sales.killCriterion.conversations.behindBy > 0 ? `, ${sales.killCriterion.conversations.behindBy} behind pace` : ', on pace') : '';
  const first = sales
    ? `${callsign}, ${name} has ${salesClause(sales)}${pace}.`
    : kill
      ? `${callsign}, ${spokenCount(kill.daysLeft, 'day')} to ${name}'s kill criterion, and I can't count conversations until the sales link is connected.`
      : `${callsign}, ${name} has no sales numbers or kill-criterion date on file.`;

  // An unread open ask is counted once, as an ask.
  const notes = unread.filter((m) => !(m.kind === 'ask' && !m.done));
  let teammate = '';
  if (notes.length || asks.length) {
    const from = humanList([...new Set([...notes, ...asks].map((m) => env.team?.member(m.from)?.name ?? m.from))]);
    const parts = [notes.length ? spokenCount(notes.length, 'new message') : '', asks.length ? spokenCount(asks.length, 'open ask') : ''].filter(Boolean);
    const latest = (notes[notes.length - 1] ?? asks[0]) as TeamMessage;
    teammate = `${from} left you ${parts.join(' and ')}; the latest: ${gist(latest.text, 80)}.`;
  }
  const nextDate = next ? `The ${spokenLabel(next.label)} is due ${relativeDays(next.daysLeft)}.` : '';
  const slipped = slippedSentence(insight);
  const momentum = momentumSentence(insight);
  const meetings = todaysMeetingsSentence(insight);

  const leads = sales?.inbound.newLeads ?? 0;
  const move = sales?.recentMoves[0];
  const commit = project.git?.lastCommit;
  const latestNews = leads > 0
    ? `${capitalize(spokenCount(leads, 'new website lead'))} ${leads === 1 ? 'is' : 'are'} waiting in the CRM inbox.`
    : move && Date.now() - Date.parse(move.at) < 3 * 86_400_000
      ? `Latest move: ${move.firm} to ${STAGE_LABEL[move.to]}${move.by ? `, by ${move.by}` : ''}, ${ago(move.at)}.`
      : '';
  const lastCommit = commit ? `The last commit landed ${ago(commit.date)}: “${speakableSubject(commit.subject, 60)}”.` : '';
  // Second: what slipped, else momentum, else who is waiting on you, else the next date.
  // Third: whoever is waiting (if not said yet), then today's meetings, news, the date, the code.
  const second = slipped || momentum || teammate || nextDate;
  const third = [teammate, slipped ? momentum : '', meetings, latestNews, nextDate, lastCommit].find((sentence) => sentence && sentence !== second) ?? '';

  const detail = [
    `${name} — ${project.tagline}`,
    sales ? `Kill criterion ${sales.killCriterion.deadline}: ${sales.killCriterion.conversations.total}/${sales.killCriterion.conversations.target} conversations · pilot ${sales.killCriterion.pilot.best}/${sales.killCriterion.pilot.target} · paying ${sales.killCriterion.paying.count}/${sales.killCriterion.paying.target} · ${sales.killCriterion.conversations.pace}` : 'Sales link: not connected (no live CRM numbers)',
    sales ? `Pipeline: ${Object.entries(sales.pipeline).filter(([, n]) => n > 0).map(([stage, n]) => `${STAGE_LABEL[stage as keyof typeof STAGE_LABEL] ?? stage} ${n}`).join(' · ') || 'empty'} · ${leads} new website leads` : '',
    ...dates.map((d) => `Date: ${d.label} — ${d.date}${d.approximate ? ' (approx.)' : ''}, ${d.daysLeft} days`),
    env.team && env.actor ? `Channel: ${notes.length} unread, ${asks.length} open asks waiting on you${mates.length ? ` (from ${humanList(mates)})` : ''}` : '',
    project.git ? `Code: ${project.git.branch}${project.github ? ` on GitHub (${project.github.repo})` : ''} · ${project.git.commits30d} commits in 30 days · last ${commit ? `${commit.date.slice(0, 10)} “${commit.subject}”` : 'none'}${project.git.dirty ? ` · ${project.git.dirty} uncommitted` : ''}` : '',
    project.github?.pulls.length ? `Open pull requests: ${project.github.pulls.map((p) => `#${p.number} ${p.title}`).join('; ')}` : '',
    ...snapshot.services.filter((s) => s.alertOnDown && !s.ok).map((s) => `Service down: ${s.name}`),
    ...briefInsightLines(env, insight),
  ].filter(Boolean).join('\n');
  scope.artifact({ kind: 'report', title: `${env.config.team?.name ?? name} — brief`, project: id, body: detail });
  scope.say([first, second, third].filter(Boolean).join(' '));
}

/** Today's ladder for one venture: what the other founder is waiting on, then leads, pace, dates and the plan. */
async function ventureFocus(env: RunEnv, id: string): Promise<void> {
  const { scope, callsign } = env;
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Prioritise');
  const name = projectName(env, id);
  const plan = scope.step('orchestrator', 'Plan: today\'s ladder', { detail: 'Asks waiting on you → new leads → pace → dates → next step on file' });
  const snapshot = await readSnapshot(env, plan.id);
  const project = snapshot?.projects.find((p) => p.id === id);
  if (!snapshot || !project) return plan.fail('Portfolio unavailable');
  const sales = snapshot.feeds.sales?.ok ? snapshot.feeds.sales.feed : null;
  const { asks } = channelFor(env);
  const insight = await gatherInsight(env, snapshot, { owner: env.actor?.id ?? null, record: true });
  const ladder: string[] = [];
  const oldest = asks[0];
  if (oldest) ladder.push(`Answer ${env.team?.member(oldest.from)?.name ?? oldest.from}'s ask from ${ago(oldest.at)}: ${gist(oldest.text, 90)}`);
  for (const promised of insight.overdue.slice(0, 2)) ladder.push(`Keep your promise: ${promised.text} (was due ${spokenDue(promised.due ?? insight.today)})`);
  for (const promised of insight.dueToday.slice(0, 2)) ladder.push(`Due today: ${promised.text}`);
  const meetings = todaysMeetingsSentence(insight);
  if (meetings) ladder.push(`Prepare: ${meetings.replace(/\.$/, '')}`);
  if (insight.trends.unloggedMeetings) ladder.push(`Log ${spokenCount(insight.trends.unloggedMeetings, 'recent prospect meeting')} in the CRM: the conversation count has not moved`);
  if (sales && sales.inbound.newLeads > 0) ladder.push(`Work the CRM inbox: ${spokenCount(sales.inbound.newLeads, 'new website lead')} waiting`);
  if (sales && sales.killCriterion.conversations.behindBy > 0) {
    const k = sales.killCriterion.conversations;
    ladder.push(`Book conversations: ${k.behindBy} behind pace, ${k.neededPerWeek} a week needed against ${k.recentPerWeek} lately`);
  }
  if (!sales) ladder.push('Connect the sales link so the conversation count is live (CRM ▸ Settings ▸ Team ▸ Sales link)');
  const soon = snapshot.deadlines.find((d) => d.project === id && d.daysLeft >= 0 && d.daysLeft <= 14);
  if (soon) ladder.push(`The ${spokenLabel(soon.label)} is due ${relativeDays(soon.daysLeft)}`);
  const step = nextStepOf(project);
  if (step) ladder.push(`Next on file: ${step}`);
  plan.done(`${ladder.length} items`);
  scope.artifact({ kind: 'checklist', title: `Today · ${name}`, project: id, body: ladder.map((item, i) => `${i + 1}. ${item}`).join('\n') || 'Nothing pressing on file.' });
  if (!ladder.length) {
    scope.say(`Nothing on file is pressing, ${callsign}. Sell: book one conversation before you open an editor.`);
    return;
  }
  const [top, then] = ladder;
  const nag = insight.repeated.find((c) => c.times >= 3 && top && !top.toLowerCase().includes(c.text.toLowerCase().slice(0, 20)));
  scope.say(`Today, ${callsign}: ${top}.${then ? ` Then: ${then.charAt(0).toLowerCase()}${then.slice(1)}.` : ''}${nag ? ` And still open after ${spokenCount(nag.times, 'reminder')}: ${nag.text.charAt(0).toLowerCase()}${nag.text.slice(1)}.` : ''}`);
  // The top of the ladder is advice: if it is still the top tomorrow, that is worth saying.
  // Promises, asks and meetings are tracked where they live; only AIOS's own recommendation is advice.
  if (top && !/^(?:Keep your promise|Due today|Answer |Prepare:|Log )/.test(top)) trackAdvice(env, `${top}.`, 'focus', top);
}

/** "You have two prospect meetings today, the first at 10:00 AM." (empty without a calendar or meetings). */
function todaysMeetingsSentence(insight: Insight): string {
  if (!insight.calendar?.ok) return '';
  const todays = insight.calendar.events.filter((e) => isProspectMeeting(e) && localDate(new Date(e.start)) === insight.today && e.start >= insight.now - 30 * 60_000);
  if (!todays.length) return '';
  const first = todays[0] as (typeof todays)[number];
  return `You have ${spokenCount(todays.length, 'prospect meeting')} today, the first at ${new Date(first.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.`;
}

/** The brief panel's memory: trends, promises, repeated advice, the team's week. */
function briefInsightLines(env: RunEnv, insight: Insight): string[] {
  const names = (id: string) => env.portfolio.project(id)?.name ?? env.config.team?.members.find((m) => m.id === id)?.name ?? id;
  const lines = ['', 'Trends:', ...trendsText(insight.trends, names).split('\n').map((l) => `  ${l}`)];
  if (insight.overdue.length) lines.push(`Overdue promises: ${insight.overdue.map((c) => `${c.text} (due ${c.due})`).join('; ')}`);
  if (insight.dueToday.length) lines.push(`Due today: ${insight.dueToday.map((c) => c.text).join('; ')}`);
  if (insight.repeated.length) lines.push(`Advice given more than once, still open: ${insight.repeated.slice(0, 3).map((c) => `${c.text} (${c.times}×)`).join('; ')}`);
  for (const m of env.config.team?.members ?? []) {
    if (m.id === env.actor?.id) continue;
    const week = memberWeek(m.id, insight, env.config.team?.members ?? []);
    if (week) lines.push(week);
  }
  return lines;
}

export async function brief(env: RunEnv): Promise<void> {
  const sole = soleVenture(env);
  if (sole) return ventureBrief(env, sole);
  const { scope, callsign } = env;
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Plan briefing');
  const plan = scope.step('orchestrator', 'Plan: portfolio briefing', { detail: 'Snapshot → deadlines → money → services → three sentences' });
  const snapshot = await readSnapshot(env, plan.id);
  if (!snapshot) return plan.fail('Portfolio unavailable');
  plan.done(`${snapshot.projects.length} projects, ${snapshot.deadlines.length} dates, ${snapshot.services.length} services`);
  scope.route('operations', 'orchestrator');
  scope.lobe('orchestrator', 0.8, 'Compose');
  const top = snapshot.projects[0] as ProjectSnapshot;
  const next = snapshot.deadlines.find((d) => d.daysLeft >= 0);
  const commits = top.git?.commits30d ? ` and ${spokenCount(top.git.commits30d, 'commit')} this month` : '';
  const deadline = next ? `; ${next.project === top.id ? 'its' : `${next.projectName}'s`} ${spokenLabel(next.label)} is due ${relativeDays(next.daysLeft)}` : '';
  const first = `${callsign}, ${top.name} leads the board with ${top.activity.claudeSessions} Claude sessions${commits}${deadline}.`;
  const services = servicesSentence(snapshot.services);
  const heavy = [...snapshot.projects].filter((p) => (p.git?.dirty ?? 0) >= 20).sort((a, b) => (b.git?.dirty ?? 0) - (a.git?.dirty ?? 0))[0];
  const wit = pick(scope.runId, ['which is either ambition or a cry for help', 'which I admire from a safe distance', 'a monument to optimism']);
  const third = heavy?.git ? `${heavy.name} is carrying ${heavy.git.dirty} uncommitted files${sinceMonth(heavy.git.lastCommit?.date)}, ${wit}.` : '';
  const money = feedsSentence(snapshot.feeds, projectName(env, snapshot.feeds.sales?.project));
  // Add enhanced investor position information to the money sentence if available
  let enhancedMoney = money;
  if (snapshot.feeds.investing?.ok && snapshot.feeds.investing.positions.length > 0) {
    const positionSummary = investorPositionSummary(snapshot.feeds.investing);
    if (positionSummary) {
      enhancedMoney = `${money} ${positionSummary}`;
    }
  }
  // Three sentences at most: a service outage outranks the uncommitted-work aside.
  const down = snapshot.services.some((s) => s.alertOnDown && !s.ok);
  scope.artifact({ kind: 'table', title: 'Portfolio — ranked by activity', body: projectTable(snapshot), meta: { columns: 9 } });
  const sentences = enhancedMoney ? [first, enhancedMoney, down ? services : third || services] : [first, services, third];
  scope.say(sentences.filter(Boolean).join(' '));
}

function priority(project: ProjectSnapshot, snapshot: PortfolioSnapshot): number {
  const nearest = snapshot.deadlines.filter((d) => d.project === project.id && d.daysLeft >= 0).sort((a, b) => a.daysLeft - b.daysLeft)[0];
  const urgency = !nearest ? 0 : nearest.daysLeft <= 7 ? 50 : nearest.daysLeft <= 14 ? 30 : nearest.daysLeft <= 30 ? 15 : 5;
  return urgency + project.activity.score / 4 + (nextStepOf(project) ? 5 : 0);
}

export async function focus(env: RunEnv): Promise<void> {
  const sole = soleVenture(env);
  if (sole) return ventureFocus(env, sole);
  const { scope, callsign } = env;
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Prioritise');
  const plan = scope.step('orchestrator', 'Plan: rank priorities', { detail: 'Deadline urgency + activity + next step on file' });
  const snapshot = await readSnapshot(env, plan.id);
  if (!snapshot) return plan.fail('Portfolio unavailable');
  const ranked = [...snapshot.projects].sort((a, b) => priority(b, snapshot) - priority(a, snapshot));
  const top = ranked[0] as ProjectSnapshot;
  plan.done(`Top: ${top.name} (${Math.round(priority(top, snapshot))} pts)`);
  const nearest = snapshot.deadlines.filter((d) => d.project === top.id && d.daysLeft >= 0).sort((a, b) => a.daysLeft - b.daysLeft)[0];
  const step = nextStepOf(top);
  const why = nearest ? `the ${spokenLabel(nearest.label)} is due ${relativeDays(nearest.daysLeft)}` : `it is your most active project`;
  const first = `Focus on ${top.name}, ${callsign}: ${why}${step ? `, and the next step on file is that ${step}` : ''}.`;
  const parked = ranked.find((p) => p.id !== top.id && (p.git?.dirty ?? 0) >= 20);
  const second = parked?.git ? `Everything else can wait — ${parked.name}'s ${parked.git.dirty} uncommitted files have waited${sinceMonth(parked.git.lastCommit?.date) || ' this long'} already.` : '';
  const config = env.portfolio.project(top.id);
  const third = config?.env ? `Shall I check ${top.name}'s env template for the keys that step needs?` : '';
  const ladder = ranked.map((p, i) => `${i + 1}. ${p.name} — ${Math.round(priority(p, snapshot))} pts`).join('\n');
  scope.artifact({ kind: 'checklist', title: 'Priority ladder', body: ladder });
  scope.say([first, second, third].filter(Boolean).join(' '));
}

export async function projectStatus(env: RunEnv, projectId: string): Promise<void> {
  const { scope, callsign } = env;
  const name = projectName(env, projectId);
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, `Status · ${name}`);
  const plan = scope.step('orchestrator', `Plan: status report on ${name}`);
  const snapshot = await readSnapshot(env, plan.id);
  const project = snapshot?.projects.find((p) => p.id === projectId);
  if (!snapshot || !project) return plan.fail('Project unavailable');
  plan.done();
  if (!project.exists && !project.github) {
    scope.say(`I can't find ${name} at ${project.path}, ${callsign}. Check the path in aios.config.json.`);
    return;
  }
  const sentences: string[] = [];
  if (project.github && project.git) {
    // Read through GitHub: there is no working tree here, so nothing is "uncommitted".
    const g = project.git;
    const last = g.lastCommit ? `; the last commit landed ${ago(g.lastCommit.date)}: “${speakableSubject(g.lastCommit.subject)}”` : '';
    const pulls = project.github.pulls.length ? `, with ${spokenCount(project.github.pulls.length, 'open pull request')}` : '';
    sentences.push(`${name} is on ${g.branch} on GitHub${pulls}${last}.`);
  } else if (project.github) {
    sentences.push(`I can't read ${name} on GitHub right now, ${callsign}: ${project.github.detail ?? 'no answer'}.`);
  } else if (project.git) {
    const g = project.git;
    const last = g.lastCommit ? `; the last commit landed ${ago(g.lastCommit.date)}: “${speakableSubject(g.lastCommit.subject)}”` : '';
    sentences.push(`${name} is on ${g.branch ?? 'a detached head'} with ${spokenCount(g.dirty, 'uncommitted file')}${last}.`);
  } else {
    sentences.push(`${name} isn't under version control, ${callsign} — last touched ${ago(project.activity.lastTouchedAt)}, so this disk is its only copy.`);
  }
  const planning = project.planning[0];
  if (planning) {
    const pct = planning.percent !== undefined ? ` at ${planning.percent}%` : '';
    const step = nextStepOf(project);
    const next = step ? `; next on file, ${step}` : '';
    if (planning.milestone && planning.status) sentences.push(`${planning.milestone} is ${planning.status}${pct}${next}.`);
    else if (planning.currentFocus) sentences.push(`Planning says: ${planning.currentFocus.replace(/\s*\([0-9a-f]{7,}\)/g, '').replace(/&/g, 'and')}${next}.`);
    else if (step) sentences.push(`Next on file: ${step}.`);
  }
  const nearest = snapshot.deadlines.find((d) => d.project === projectId && d.daysLeft >= 0);
  if (nearest) sentences.push(`The ${spokenLabel(nearest.label)} is due ${relativeDays(nearest.daysLeft)}.`);
  const files = project.git?.files.slice(0, 40).map((f) => `${f.kind.padEnd(10)} ${f.path}`).join('\n') ?? '';
  const detail = [
    `${project.name} — ${project.tagline}`,
    `Path: ${project.path}`,
    project.git ? `Branch: ${project.git.branch} · upstream ${project.git.upstream ?? 'none'} · ahead ${project.git.ahead} / behind ${project.git.behind}` : 'Not a git repository',
    project.git?.remote ? `Remote: ${project.git.remote}` : '',
    `Activity: rank #${project.activity.rank}, ${project.activity.claudeSessions} Claude sessions, ${project.git?.commits30d ?? 0} commits in 30 days`,
    ...project.planning.map((p) => `Planning ${p.file}: ${p.milestone ?? ''} · ${p.status ?? ''} · ${p.percent ?? '?'}% · ${p.phase ?? ''}`),
    ...project.planning.flatMap((p) => p.openQuestions.slice(0, 6).map((q) => `Open question (${p.file}:${q.line}): ${q.text}`)),
    files ? `\nUncommitted:\n${files}` : '',
  ].filter(Boolean).join('\n');
  scope.artifact({ kind: 'report', title: `${project.name} — status`, project: projectId, body: detail });
  scope.say(sentences.join(' '));
}

export async function deadlines(env: RunEnv, projectId?: string): Promise<void> {
  const { scope, callsign } = env;
  scope.lobe('orchestrator', 0.9, 'Deadlines');
  const plan = scope.step('orchestrator', 'Plan: read key dates from planning files');
  const snapshot = await readSnapshot(env, plan.id);
  if (!snapshot) return plan.fail('Portfolio unavailable');
  const list = snapshot.deadlines.filter((d) => d.daysLeft >= 0 && (!projectId || d.project === projectId));
  plan.done(`${list.length} upcoming`);
  if (list.length === 0) {
    scope.say(`No dated milestones on file${projectId ? ` for ${projectName(env, projectId)}` : ''}, ${callsign}. Bliss, or an oversight.`);
    return;
  }
  const spoken = list.slice(0, 3).map((d, i) => {
    const when = d.daysLeft <= 1 ? relativeDays(d.daysLeft) : i === 0 ? `in ${d.daysLeft} days` : `on ${spokenDate(d.date)}, ${d.daysLeft} days out`;
    return `the ${spokenLabel(d.label)} ${when}`;
  });
  const owner = new Set(list.slice(0, 3).map((d) => d.projectName));
  const scopeName = owner.size === 1 ? `${[...owner][0]} has` : 'You have';
  // Items carry their own commas, so the list is joined with semicolons.
  const joined = spoken.length > 1 ? `${spoken.slice(0, -1).join('; ')}; and ${spoken[spoken.length - 1]}` : (spoken[0] ?? '');
  scope.artifact({ kind: 'table', title: 'Key dates', body: ['Project\tMilestone\tDate\tDays\tSource', ...list.map((d) => `${d.projectName}\t${d.label}\t${d.date}${d.approximate ? ' (approx.)' : ''}\t${d.daysLeft}\t${d.source ?? 'aios.config.json'}`)].join('\n') });
  scope.say(`${scopeName} ${spokenCount(list.length, 'date')} on the board, ${callsign}: ${joined}.`);
}

export async function services(env: RunEnv): Promise<void> {
  const { scope, callsign } = env;
  scope.route('orchestrator', 'operations');
  scope.lobe('operations', 1, 'Health probes');
  const { result } = await scope.tool<ServiceHealth[]>('operations', 'Probe local services', { tool: 'services.check', args: {} });
  if (result.status !== 'ok') {
    scope.say(`The health probes didn't run, ${callsign}.`);
    return;
  }
  const list = result.result;
  const idle = list.filter((s) => !s.alertOnDown && !s.ok).map((s) => s.name);
  const fastest = [...list].filter((s) => s.ok && s.latencyMs !== null).sort((a, b) => (a.latencyMs ?? 0) - (b.latencyMs ?? 0))[0];
  const latency = fastest ? ` ${fastest.name} answered in ${fastest.latencyMs} ms.` : '';
  const idleText = idle.length ? ` ${humanList(idle)} ${idle.length === 1 ? 'is' : 'are'} idle, as expected.` : '';
  scope.artifact({ kind: 'table', title: 'Service health', body: ['Service\tStatus\tLatency\tDetail\tURL', ...list.map((s) => `${s.name}\t${s.ok ? 'up' : s.alertOnDown ? 'DOWN' : 'idle'}\t${s.latencyMs ?? '—'} ms\t${s.detail ?? ''}\t${s.url}`)].join('\n') });
  scope.say(`${servicesSentence(list) || 'No services are registered.'}${latency}${idleText}`);
}
