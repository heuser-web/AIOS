import { ago, type RunEnv } from '../context';
import { capitalize, humanList, spokenCount } from '../jarvis-persona';
import { asksBy, asksFor, TEAM_KIND_LABEL, unreadFor, type TeamKind, type TeamMessage } from '../team';

interface ChannelRead {
  messages: TeamMessage[];
  lastRead: number;
  online: string[];
}

/** First sentence of a message, short enough to say aloud. */
export function gist(text: string, max = 110): string {
  const first = text.split(/(?<=[.!?])\s+/)[0] ?? text;
  const clean = first.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean.replace(/[.!?]+$/, '');
  return `${clean.slice(0, clean.lastIndexOf(' ', max)).replace(/[\s,;:—-]+$/, '')}…`;
}

/** One row of the thread for a panel: when, who → whom, kind, text. */
export function threadLine(m: TeamMessage, name: (id: string) => string): string {
  const when = new Date(m.at).toISOString().slice(0, 16).replace('T', ' ');
  const to = m.to ? ` → ${name(m.to)}` : '';
  const done = m.done ? ` ✓ done by ${name(m.done.by)}` : '';
  return `${when}\t${name(m.from)}${to}\t${TEAM_KIND_LABEL[m.kind]}${done}\t${m.text}`;
}

function noTeam(env: RunEnv): boolean {
  if (env.team && env.actor) return false;
  env.scope.say(`There's no founders' channel on this AIOS, ${env.callsign}. Add a team to aios.config.json to share one.`);
  return true;
}

async function readChannel(env: RunEnv, markRead: boolean): Promise<ChannelRead | null> {
  const { scope, actor } = env;
  const { result } = await scope.tool<ChannelRead>('operations', "Read the founders' channel", { tool: 'team.read', args: { member: actor?.id, markRead } });
  if (result.status !== 'ok') {
    scope.say(`I couldn't read the channel, ${env.callsign}.`);
    return null;
  }
  return result.result;
}

/** "Tell Jansen…", "ask Roman to…", "log a decision…": one post, said back in a sentence. */
export async function teamPost(env: RunEnv, text: string, kind: TeamKind, to: string | undefined, via: 'voice' | 'text'): Promise<void> {
  if (noTeam(env)) return;
  const { scope, callsign, team, actor } = env;
  const store = team as NonNullable<RunEnv['team']>;
  const me = actor as NonNullable<RunEnv['actor']>;
  scope.route('orchestrator', 'operations');
  scope.lobe('operations', 1, "Founders' channel");
  const target = to && to !== me.id ? store.member(to) : undefined;
  const { result } = await scope.tool<TeamMessage>('operations', `${TEAM_KIND_LABEL[kind]} ${target ? `for ${target.name}` : 'to the team'}`, {
    tool: 'team.post',
    args: { from: me.id, kind, text, ...(target ? { to: target.id } : {}), via },
  });
  if (result.status !== 'ok') {
    scope.say(`That didn't post, ${callsign}${result.status === 'error' ? `: ${result.error}` : ''}.`);
    return;
  }
  const others = store.members.filter((m) => m.id !== me.id);
  const audience = target ? [target] : others;
  const online = audience.filter((m) => store.online().includes(m.id));
  const names = humanList(audience.map((m) => m.name));
  const reach = !audience.length
    ? ''
    : online.length === audience.length
      ? ` ${names} ${audience.length === 1 ? 'is' : 'are'} online, so it's on screen now.`
      : ` It'll be waiting on the board for ${names}.`;
  if (kind === 'decision') scope.say(`Filed as a decision, ${callsign}: ${gist(text)}.${reach}`);
  else if (kind === 'idea') scope.say(`Shared your idea with ${names || 'the team'}, ${callsign}.${reach}`);
  else if (kind === 'ask') scope.say(`Asked ${target ? target.name : 'the team'}, ${callsign}; it stays open until someone marks it done.${reach}`);
  else scope.say(`Sent${target ? ` to ${target.name}` : ' to the team'}, ${callsign}.${reach}`);
}

/** "Any messages?" / "What did Jansen say?": unread first, else the last thing they said. */
export async function teamRead(env: RunEnv, from?: string): Promise<void> {
  if (noTeam(env)) return;
  const { scope, callsign, team, actor } = env;
  const store = team as NonNullable<RunEnv['team']>;
  const me = actor as NonNullable<RunEnv['actor']>;
  scope.lobe('operations', 1, "Founders' channel");
  const channel = await readChannel(env, true);
  if (!channel) return;
  const name = (id: string) => store.member(id)?.name ?? id;
  const unread = unreadFor(channel.messages, me.id, channel.lastRead).filter((m) => !from || m.from === from);
  const recent = channel.messages.slice(-20);
  if (recent.length) scope.artifact({ kind: 'table', title: "Founders' channel", body: ['When (UTC)\tFrom\tKind\tMessage', ...recent.map((m) => threadLine(m, name))].join('\n') });
  if (!unread.length) {
    const last = [...channel.messages].reverse().find((m) => m.from !== me.id && (!from || m.from === from));
    const who = from ? name(from) : 'anyone';
    if (!last) {
      scope.say(`Nothing from ${who} on the board yet, ${callsign}.`);
      return;
    }
    scope.say(`Nothing new from ${who}, ${callsign}. The last ${TEAM_KIND_LABEL[last.kind].toLowerCase()}, ${ago(last.at)}${from ? '' : ` from ${name(last.from)}`}: ${gist(last.text)}.`);
    return;
  }
  const authors = [...new Set(unread.map((m) => name(m.from)))];
  const first = unread[0] as TeamMessage;
  const lead = `${capitalize(spokenCount(unread.length, 'new message'))} from ${humanList(authors)}, ${callsign}.`;
  const body = `${unread.length > 1 ? 'The first' : capitalize(name(first.from))}${first.kind === 'ask' ? ' asks' : first.kind === 'decision' ? ' logged a decision' : ' says'}: ${gist(first.text)}.`;
  const more = unread.length > 1 ? `The latest: ${gist((unread[unread.length - 1] as TeamMessage).text, 80)}.` : '';
  scope.say([lead, body, more].filter(Boolean).join(' '));
}

/** "What does Jansen need from me?": asks waiting on me, and asks I'm waiting on. */
export async function teamAsks(env: RunEnv, of?: string): Promise<void> {
  if (noTeam(env)) return;
  const { scope, callsign, team, actor } = env;
  const store = team as NonNullable<RunEnv['team']>;
  const me = actor as NonNullable<RunEnv['actor']>;
  scope.lobe('operations', 1, 'Open asks');
  const channel = await readChannel(env, false);
  if (!channel) return;
  const name = (id: string) => store.member(id)?.name ?? id;
  const waiting = asksFor(channel.messages, me.id).filter((m) => !of || m.from === of);
  const mine = asksBy(channel.messages, me.id);
  const rows = [
    ...waiting.map((m) => `Waiting on you · from ${name(m.from)} ${ago(m.at)}: ${m.text}`),
    ...mine.map((m) => `You asked${m.to ? ` ${name(m.to)}` : ' the team'} ${ago(m.at)}: ${m.text}`),
  ];
  scope.artifact({ kind: 'checklist', title: 'Open asks', body: rows.length ? rows.join('\n') : 'Nothing open in either direction.' });
  if (!waiting.length) {
    const theirs = of ? ` from ${name(of)}` : '';
    const yours = mine.length ? ` You're waiting on ${spokenCount(mine.length, 'ask')} of your own.` : '';
    scope.say(`Nothing is waiting on you${theirs}, ${callsign}.${yours}`);
    return;
  }
  const oldest = waiting[0] as TeamMessage;
  const lead = `${capitalize(spokenCount(waiting.length, 'ask'))} waiting on you, ${callsign}.`;
  const first = `The oldest, from ${name(oldest.from)} ${ago(oldest.at)}: ${gist(oldest.text)}.`;
  scope.say(`${lead} ${first} Mark them done on the board when they are.`);
}
