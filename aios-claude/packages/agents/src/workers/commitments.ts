import { localDate } from '@aios/portfolio';
import type { Commitment } from '../commitments';
import type { RunEnv } from '../context';
import { spokenDue } from '../due';
import { capitalize, humanList, spokenCount } from '../jarvis-persona';

const owner = (env: RunEnv) => env.actor?.id ?? null;

function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

function timesWord(n: number): string {
  return ['', 'once', 'twice', 'three times', 'four times', 'five times', 'six times', 'seven times', 'eight times', 'nine times', 'ten times'][n] ?? `${n} times`;
}

/** "I'll call the Reno firm by Friday": filed, and chased when the date passes. */
export async function promise(env: RunEnv, text: string, due: string | null, via: 'voice' | 'text'): Promise<void> {
  const { scope, callsign } = env;
  scope.lobe('memory', 1, 'File a promise');
  if (!env.commitments) {
    scope.say(`Commitment tracking isn't available here, ${callsign}.`);
    return;
  }
  const { result } = await scope.tool<{ item: Commitment; restated: boolean }>('memory', `Promise: ${text.slice(0, 70)}`, {
    tool: 'commitments.write',
    args: { action: 'promise', owner: owner(env), text, due, source: via },
  });
  if (result.status !== 'ok') {
    scope.say(`I couldn't file that, ${callsign}.`);
    return;
  }
  const { item, restated } = result.result;
  const when = item.due ? spokenDue(item.due) : null;
  if (restated) {
    scope.say(`That one's already on your list, ${callsign}${when ? `; now due ${when}` : ''}. You've said it ${timesWord(item.times)}.`);
    return;
  }
  scope.say(when
    ? `Holding you to it, ${callsign}: ${lowerFirst(item.text)}, ${when === 'today' || when === 'tomorrow' ? when : `by ${when}`}. If it slips, it opens your brief.`
    : `Noted as a commitment, ${callsign}: ${lowerFirst(item.text)}. Give it a date and I'll chase it.`);
}

/** "What did I commit to?": promises first (overdue, due, the rest), then advice given more than once. */
export async function listCommitments(env: RunEnv): Promise<void> {
  const { scope, callsign } = env;
  scope.lobe('memory', 1, 'Commitments');
  if (!env.commitments) {
    scope.say(`Commitment tracking isn't available here, ${callsign}.`);
    return;
  }
  const { result } = await scope.tool<Commitment[]>('memory', 'Read commitments', { tool: 'commitments.list', args: { owner: owner(env), status: 'open' } });
  if (result.status !== 'ok') {
    scope.say(`I couldn't read your commitments, ${callsign}.`);
    return;
  }
  const today = localDate();
  const promises = result.result.filter((c) => c.kind === 'promise').sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  const advice = result.result.filter((c) => c.kind === 'advice' && c.times >= 2).sort((a, b) => b.times - a.times);
  const overdue = promises.filter((c) => c.due && c.due < today);
  const rows = [
    ...promises.map((c) => `${c.due && c.due < today ? '⚠ OVERDUE ' : ''}${c.text}${c.due ? ` — due ${c.due}` : ' — no date'}${c.times > 1 ? ` (said ${c.times}×)` : ''}`),
    ...advice.map((c) => `Advice given ${c.times}× since ${localDate(new Date(c.createdAt))}: ${c.text}`),
  ];
  scope.artifact({ kind: 'checklist', title: 'Commitments', body: rows.length ? rows.map((r, i) => `${i + 1}. ${r}`).join('\n') : 'Nothing open.' });
  if (!promises.length && !advice.length) {
    scope.say(`Nothing open, ${callsign}. Make a promise with a date — “I'll call the Reno firm by Friday” — and I'll hold you to it.`);
    return;
  }
  const first = overdue[0] ?? promises[0];
  const lead = promises.length
    ? `${capitalize(spokenCount(promises.length, 'promise'))} open${overdue.length ? `, ${spokenCount(overdue.length, 'overdue', 'overdue')}` : ''}, ${callsign}${first ? `: ${lowerFirst(first.text)}${first.due ? `, due ${spokenDue(first.due)}` : ''}` : ''}.`
    : `No promises open, ${callsign}.`;
  const nag = advice[0];
  const second = nag ? ` I've also told you to ${lowerFirst(nag.text)} ${timesWord(nag.times)}.` : '';
  scope.say(`${lead}${second}`);
}

/**
 * "Done with the Reno call" / "drop the pilot email": closes the open item it most likely
 * means. Returns false when nothing matches, so a plain statement ("I've finished the calendar
 * redesign") can be answered as an open question instead.
 */
export async function closeCommitment(env: RunEnv, query: string, status: 'done' | 'dropped', quiet = false): Promise<boolean> {
  const { scope, callsign } = env;
  if (!env.commitments) return false;
  const match = env.commitments.match(query, owner(env));
  if (!match) {
    if (!quiet) {
      const open = env.commitments.list({ owner: owner(env), status: 'open' }).filter((c) => c.kind === 'promise' || c.times >= 2);
      scope.say(open.length
        ? `I can't tell which one you mean, ${callsign}. Open: ${humanList(open.slice(0, 3).map((c) => lowerFirst(c.text)))}.`
        : `Nothing open matches that, ${callsign}.`);
    }
    return false;
  }
  scope.lobe('memory', 1, status === 'done' ? 'Close a commitment' : 'Drop a commitment');
  const { result } = await scope.tool('memory', `${status === 'done' ? 'Done' : 'Dropped'}: ${match.text.slice(0, 70)}`, {
    tool: 'commitments.write',
    args: { action: status, owner: owner(env), id: match.id },
  });
  if (result.status !== 'ok') {
    scope.say(`I couldn't update that, ${callsign}.`);
    return true;
  }
  const late = match.kind === 'promise' && match.due && match.due < localDate() ? `, ${spokenCount(Math.round((Date.now() - new Date(`${match.due}T23:59:59`).getTime()) / 86_400_000) || 1, 'day')} late` : '';
  scope.say(status === 'done'
    ? `Closed, ${callsign}: ${lowerFirst(match.text)}${late}.${match.kind === 'advice' ? ' I will stop raising it.' : ''}`
    : `Dropped, ${callsign}: ${lowerFirst(match.text)}.`);
  return true;
}
