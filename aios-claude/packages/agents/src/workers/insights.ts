import { isProspectMeeting, localDate, type CalendarSnapshot } from '@aios/portfolio';
import { toApprovalCard } from './coding';
import { projectName, soleVenture, type RunEnv } from '../context';
import { digest, gatherInsight, memberWeek } from '../insight';
import { capitalize, spokenCount } from '../jarvis-persona';
import { ledgerTable, trendSentence, trendsText } from '../ledger';
import { readSnapshot } from './briefing';

function names(env: RunEnv): (id: string) => string {
  return (id) => env.portfolio.project(id)?.name ?? env.config.team?.members.find((m) => m.id === id)?.name ?? id;
}

/** "How am I trending?": the ledger on the panel, and the one change that matters, spoken. */
export async function trends(env: RunEnv, project?: string): Promise<void> {
  const { scope, callsign } = env;
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Trends');
  const plan = scope.step('orchestrator', 'Plan: what changed', { detail: 'Live snapshot → ledger → streaks, deltas, pace' });
  const snapshot = await readSnapshot(env, plan.id);
  if (!snapshot) return plan.fail('Portfolio unavailable');
  const ventures = project ? [project] : undefined;
  const insight = await gatherInsight(env, snapshot, { owner: env.actor?.id ?? null, record: true, ...(ventures ? { ventures } : {}) });
  plan.done(`${spokenCount(insight.trends.days, 'day')} recorded`);
  const venture = insight.venture;
  const name = venture ? projectName(env, venture) : 'the portfolio';
  scope.artifact({ kind: 'report', title: `${name} — trends`, ...(venture ? { project: venture } : {}), body: trendsText(insight.trends, names(env)) });
  if (venture && env.ledger) scope.artifact({ kind: 'table', title: `${name} — ledger`, project: venture, body: ledgerTable(env.ledger.list(), venture), meta: { columns: 9 } });
  const s = insight.trends.sales;
  const first = s
    ? `${s.total} of ${s.target} conversations with ${spokenCount(s.daysLeft, 'day')} left, ${callsign}${s.remaining ? `: ${s.remaining} to go, about ${s.perDay < 1 ? 'one every couple of days' : `${Math.ceil(s.perDay)} a day`}` : ', target met'}.`
    : `I can't count conversations until the sales link is connected, ${callsign}.`;
  const second = trendSentence(insight.trends);
  const mates = (env.config.team?.members ?? []).filter((m) => m.id !== env.actor?.id);
  const third = mates.map((m) => memberWeek(m.id, insight, env.config.team?.members ?? [])).find(Boolean) ?? '';
  const young = insight.trends.days < 7 ? ` I've only recorded ${spokenCount(insight.trends.days, 'day')} so far; week-on-week comparisons sharpen from here.` : '';
  scope.say([first, second, third].filter(Boolean).join(' ') + young);
}

function when(at: number): string {
  return new Date(at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

const CONNECT_HINT = 'In the aios-claude folder, run “npm run calendar:connect”: it signs in to Google once, creates the shared calendar and shares it with your co-founder.';

/** "What's on my calendar?": prospect meetings first, the rest on the panel. */
export async function calendar(env: RunEnv): Promise<void> {
  const { scope, callsign } = env;
  scope.lobe('operations', 1, 'Calendar');
  if (!env.calendar?.configured) {
    scope.say(`No calendar is connected, ${callsign}. ${CONNECT_HINT}`);
    return;
  }
  const { result } = await scope.tool<CalendarSnapshot>('operations', 'Read the calendar', { tool: 'calendar.read', args: { daysBack: 7, daysAhead: 7, force: true } });
  if (result.status !== 'ok' || !result.result.ok) {
    scope.say(`I couldn't read your calendar, ${callsign}${result.status === 'ok' && result.result.detail ? `: ${result.result.detail}` : ''}.`);
    return;
  }
  const events = result.result.events;
  const now = Date.now();
  const today = localDate();
  const prospects = events.filter(isProspectMeeting);
  const ahead = prospects.filter((e) => e.start >= now);
  const todays = prospects.filter((e) => localDate(new Date(e.start)) === today && e.start >= now);
  const past = prospects.filter((e) => e.start < now);
  scope.artifact({
    kind: 'table',
    title: 'Calendar — 7 days either side',
    body: ['When\tWhat\tCalendar\tKind\tOutside invitees', ...events.map((e) => `${e.allDay ? `${localDate(new Date(e.start))} all day` : when(e.start)}\t${e.title}\t${e.calendar ?? 'iCal'}\t${e.kind}\t${e.externalAttendees}`)].join('\n'),
  });
  const next = todays[0] ?? ahead[0];
  const lead = todays.length
    ? `${capitalize(spokenCount(todays.length, 'prospect meeting'))} left today, ${callsign}; next at ${new Date(next?.start ?? now).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}: ${next?.title}.`
    : next
      ? `Nothing with prospects today, ${callsign}; the next is ${when(next.start)}: ${next.title}.`
      : `No prospect meetings on the calendar this week, ${callsign}. That's the problem to solve before the kill criterion.`;
  const behind = past.length ? ` ${capitalize(spokenCount(past.length, 'prospect meeting'))} in the past week; make sure each is logged in the CRM.` : '';
  scope.say(`${lead}${behind}`);
}

/** "Send me the digest": the morning digest now, on the panel and through the configured push channels. */
export async function digestNow(env: RunEnv): Promise<void> {
  const { scope, callsign } = env;
  scope.lobe('operations', 1, 'Digest');
  const plan = scope.step('orchestrator', 'Compose the digest', { detail: 'Ledger · commitments · calendar · team' });
  const snapshot = await readSnapshot(env, plan.id);
  const insight = await gatherInsight(env, snapshot, { owner: env.actor?.id ?? null, record: true });
  const d = digest(insight, names(env), { me: env.actor?.id ?? env.config.team?.local ?? null });
  plan.done();
  scope.artifact({ kind: 'report', title: d.title, body: d.text });
  if (!env.notifier?.configured) {
    scope.say(`The digest is on your panel, ${callsign}. No phone channel is set up yet: set AIOS_NOTIFY_IMESSAGE to your own number, or AIOS_NOTIFY_NTFY_URL, and restart.`);
    return;
  }
  const step = scope.step('operations', 'Push the digest', { detail: env.notifier.describe().map((c) => c.label).join(', ') });
  const sent = await env.notifier.push({ key: `digest-manual-${Date.now()}`, title: d.title, text: d.text, publicText: d.publicText, severity: 'info', kind: 'digest' }, { hudOpen: false });
  if (sent.sent.length) step.done(`Sent via ${sent.sent.join(', ')}${sent.failed.length ? ` · failed: ${sent.failed.join(', ')}` : ''}`);
  else step.fail(sent.skipped ?? `Failed: ${sent.failed.join(', ')}`);
  scope.say(sent.sent.length
    ? `Sent, ${callsign}: the digest is on your panel and on its way through ${sent.sent.length === 1 ? 'your one channel' : `${sent.sent.length} channels`}.${sent.failed.length ? ` ${sent.failed.join(' and ')} failed; check the server log.` : ''}`
    : `The digest is on your panel, but the push didn't go out, ${callsign}${sent.failed.length ? `: ${sent.failed.join(' and ')} failed` : ''}.`);
}

/** The venture an insight command should talk about. */
export function focusVenture(env: RunEnv): string | undefined {
  return soleVenture(env) ?? env.portfolio.projects[0]?.id;
}

function spokenTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2000, 0, 1, h ?? 0, m ?? 0).toLocaleTimeString('en-US', { hour: 'numeric', minute: m ? '2-digit' : undefined });
}

/**
 * "Add my date on Thursday at 7 to my calendar" / "put the Reno demo on the shared calendar":
 * the event is shown on an approval card exactly as it will be written, and lands in Google
 * Calendar only when the founder authorizes it.
 */
export async function addToCalendar(env: RunEnv, request: { title: string; date: string | null; start: string | null; end: string | null; calendar: 'personal' | 'shared' | null }): Promise<void> {
  const { scope, callsign } = env;
  scope.lobe('operations', 1, 'Calendar');
  const google = env.calendar?.google;
  if (!google) {
    scope.say(`Your Google Calendar isn't connected yet, ${callsign}. ${CONNECT_HINT}`);
    return;
  }
  const owner = google.client.config.owner ?? env.config.team?.local ?? null;
  const me = env.actor?.id ?? owner;
  const mine = !owner || me === owner;
  const ownerName = env.config.team?.members.find((m) => m.id === owner)?.name ?? 'the owner';
  const hasShared = google.calendars.some((c) => c.label === 'shared');
  const which = request.calendar ?? (mine ? 'personal' : 'shared');
  if (which === 'personal' && !mine) {
    scope.say(`Only ${ownerName}'s personal calendar is connected, ${callsign}. Say “put it on the shared calendar” and I'll add it there.`);
    return;
  }
  if (which === 'shared' && !hasShared) {
    scope.say(`There's no shared calendar yet, ${callsign}. ${CONNECT_HINT}`);
    return;
  }
  if (!request.date) {
    scope.say(`Which day, ${callsign}? Say it again with a day, for example “on Friday at 2”.`);
    return;
  }
  const gate = await scope.tool('operations', `Policy gate · add “${request.title.slice(0, 60)}” to the ${which} calendar`, {
    tool: 'calendar.add',
    args: { calendar: which, title: request.title, date: request.date, start: request.start, end: request.end, by: me },
  });
  if (gate.result.status !== 'pending_approval') {
    scope.say(gate.result.status === 'denied' ? gate.result.reason : `I couldn't open the approval, ${callsign}.`);
    return;
  }
  const card = toApprovalCard(gate.result.approval, 'Jarvis, authorize');
  const gateStep = gate.step.snapshot();
  const day = spokenDueDay(request.date);
  const time = request.start ? ` at ${spokenTime(request.start)}` : ', all day';
  const sharedName = google.client.config.shared?.name ?? 'shared';
  const label = which === 'personal' ? 'your personal calendar' : `the ${sharedName} calendar`;
  scope.approval(card);
  env.awaitDecision(card, {
    label: `adding “${request.title}” to ${label}`,
    onApprove: async (next, approval) => {
      next.scope.resumeStep(gateStep).done('Authorized by owner');
      const step = next.scope.step('operations', `Google Calendar · add “${request.title.slice(0, 60)}”`, { tool: 'calendar.add', tier: 'APPROVAL_REQUIRED' });
      const added = await next.gateway.decide(approval.id, 'approve', approval.argsHash, { signal: next.scope.signal });
      if (added.status === 'ok') {
        step.done('Added');
        next.scope.say(`Added to ${label}, ${next.callsign}: ${request.title}, ${day}${time}.`);
      } else {
        const why = added.status === 'error' ? added.error : added.status === 'denied' ? added.reason : 'no answer';
        step.fail(why.slice(0, 200));
        next.scope.say(`Google didn't take it, ${next.callsign}: ${why.slice(0, 140)}.`);
      }
    },
    onDeny: async (next) => {
      next.scope.resumeStep(gateStep).skip('Denied by owner — nothing added');
      next.scope.say(`Not added, ${next.callsign}.`);
    },
  });
  scope.say(`${request.title}, ${day}${time}, on ${label}, ${callsign}? Say “authorize” to add it.`);
}

function spokenDueDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  const today = new Date();
  const days = Math.round((target.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  const weekday = target.toLocaleDateString('en-US', { weekday: 'long' });
  if (days > 1 && days < 7) return weekday;
  return `${weekday}, ${target.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`;
}
