import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TeamMember } from '@aios/portfolio';
import { TeamStore } from '@aios/agents';
import { TeamPostRequestSchema, asksFor } from '@aios/agents/team';
import { parseIntent, spokenMembers } from '@aios/agents/intents';
import { sharedDiscussionContext } from '../packages/agents/src/context';

const members: TeamMember[] = [
  { id: 'roman', name: 'Roman', role: 'Co-founder', callsign: 'Boss', aliases: [] },
  { id: 'jansen', name: 'Jansen', role: 'Co-founder', callsign: 'Jansen', aliases: [] },
];

describe('shared conversations', () => {
  it('does not acknowledge or announce a post when persistent disk writes fail', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aios-board-write-'));
    try {
      const blocker = join(dir, 'not-a-directory');
      writeFileSync(blocker, 'occupied');
      const team = new TeamStore(members, join(blocker, 'team.json'));
      const changes: unknown[] = [];
      team.subscribe((change) => changes.push(change));
      expect(() => team.post({ from: 'roman', kind: 'note', text: 'Must be saved first' })).toThrow(/could not be saved/);
      expect(team.list()).toEqual([]);
      expect(changes).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('keeps formatted ideas and validated replies across restarts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aios-conversations-'));
    try {
      const file = join(dir, 'team.json');
      const team = new TeamStore(members, file);
      const idea = team.post({ from: 'roman', kind: 'idea', text: '  Pilot   idea\r\n\r\n1. Demo first\n2. Follow up  ' });
      const reply = team.post({ from: 'jansen', kind: 'note', text: 'I can do Thursday.', replyTo: idea.id });
      expect(idea.text).toBe('Pilot idea\n\n1. Demo first\n2. Follow up');
      expect(reply.replyTo).toBe(idea.id);
      expect(() => team.post({ from: 'jansen', kind: 'note', text: 'Lost parent', replyTo: 'missing' })).toThrow(/replying to/);
      expect(TeamPostRequestSchema.parse({ kind: 'idea', text: 'New idea', replyTo: idea.id })).toMatchObject({ kind: 'idea', replyTo: idea.id });
      expect(new TeamStore(members, file).list()).toEqual([idea, reply]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not silently discard old asks, decisions or their replies', () => {
    const team = new TeamStore(members);
    const ask = team.post({ from: 'roman', to: 'jansen', kind: 'ask', text: 'Send the pilot terms' });
    const decision = team.post({ from: 'jansen', kind: 'decision', text: 'Pilot lasts sixty days' });
    for (let i = 0; i < 2_050; i += 1) team.post({ from: i % 2 ? 'roman' : 'jansen', kind: 'note', text: `Update ${i}` });
    expect(team.list()).toHaveLength(2_052);
    expect(asksFor(team.list(), 'jansen')).toEqual([ask]);
    expect(team.list(2)).toHaveLength(2);
    expect(team.list().some((message) => message.id === decision.id)).toBe(true);
    expect(team.post({ from: 'jansen', kind: 'note', text: 'Terms are ready', replyTo: ask.id }).replyTo).toBe(ask.id);
  });

  it('grounds Jarvis in the latest discussion and older unresolved commitments', () => {
    const team = new TeamStore(members);
    team.post({ from: 'roman', kind: 'ask', to: 'jansen', text: 'Send the pilot terms' });
    team.post({ from: 'jansen', kind: 'decision', text: 'Pilot lasts sixty days' });
    for (let i = 0; i < 20; i += 1) team.post({ from: 'roman', kind: 'note', text: `Recent discussion ${i}: ${'x'.repeat(1_800)}` });
    team.post({ from: 'jansen', kind: 'idea', text: 'Offer a Thursday demo' });
    const context = sharedDiscussionContext({ team });
    expect(context).toContain('Offer a Thursday demo');
    expect(context).toContain('Send the pilot terms');
    expect(context).toContain('Pilot lasts sixty days');
    expect(context).toContain('"author":"Jansen"');
    expect(context).toContain('quoted team data');
    expect(context.length).toBeLessThan(9_300);
    expect(sharedDiscussionContext({ team: new TeamStore(members) })).toBe('');
  });

  it('syncs changed completion authors and does not duplicate one incoming ID', () => {
    const team = new TeamStore(members);
    const ask = team.post({ from: 'roman', kind: 'ask', text: 'Send terms' });
    team.ingest([{ ...ask, done: { by: 'jansen', at: 1 } }]);
    team.ingest([{ ...ask, done: { by: 'roman', at: 2 } }]);
    expect(team.list()[0]?.done).toEqual({ by: 'roman', at: 2 });
    const fresh = { ...ask, id: 'new-message', kind: 'note' as const };
    team.ingest([fresh, fresh]);
    expect(team.list().filter((message) => message.id === fresh.id)).toHaveLength(1);
  });

  it('recalls an older idea relevant to the question even after a long conversation', () => {
    const team = new TeamStore(members);
    team.post({ from: 'jansen', kind: 'idea', text: 'Bundle the Reno outreach into a Thursday breakfast workshop.' });
    for (let i = 0; i < 30; i += 1) team.post({ from: 'roman', kind: 'note', text: `Unrelated update ${i}` });
    expect(sharedDiscussionContext({ team }, 9_000, 'What about the breakfast workshop?')).toContain('Reno outreach');
  });

  it('supports explicit idea commands without treating a question as a post', () => {
    const options = { members: spokenMembers(members) };
    expect(parseIntent('Share an idea: offer a Thursday demo', options)).toEqual({ kind: 'team_post', teamKind: 'idea', text: 'Offer a Thursday demo' });
    expect(parseIntent('Should we share an idea with Jansen?', options).kind).not.toBe('team_post');
  });
});
