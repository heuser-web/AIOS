import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseIntent, spokenMembers } from '@aios/agents/intents';
import { asksBy, asksFor, unreadFor } from '@aios/agents/team';
import { TeamStore, type TeamChange } from '@aios/agents';
import type { TeamMember } from '@aios/portfolio';

/**
 * The founders' channel: what "tell Jansen…" means to the grammar, and how the board
 * keeps messages, asks, read markers and presence for two people.
 */

const MEMBERS: TeamMember[] = [
  { id: 'roman', name: 'Roman', fullName: 'Roman Heuser', callsign: 'Boss', role: 'Co-founder', aliases: ['boss'] },
  { id: 'jansen', name: 'Jansen', fullName: 'Jansen Whistler', callsign: 'Jansen', role: 'Co-founder', aliases: ['jensen', 'janssen'] },
];
const members = spokenMembers(MEMBERS);
const parse = (text: string) => parseIntent(text, { members, findProject: (t) => (/auto ?inherit|\bcrm\b/i.test(t) ? 'autoinherit' : undefined) });

describe('team grammar', () => {
  it.each([
    ['Tell Jansen the Reno firm wants a demo Thursday', 'note', 'jansen', 'The Reno firm wants a demo Thursday'],
    ['Jarvis, tell Jansen that the bar terms are read', 'note', 'jansen', 'The bar terms are read'],
    ['Let Roman know the pilot contract is signed', 'note', 'roman', 'The pilot contract is signed'],
    ['Tell Jansen to run the tests before the demo', 'ask', 'jansen', 'Run the tests before the demo'],
    ['Ask Jansen to send the pilot terms', 'ask', 'jansen', 'Send the pilot terms'],
    ['ask jensen whether the pilot is paid', 'ask', 'jansen', 'Whether the pilot is paid'],
    ["Remind Roman to log yesterday's call", 'ask', 'roman', "Log yesterday's call"],
    ['Note for Jansen: the Henderson firm called back', 'note', 'jansen', 'The Henderson firm called back'],
    ['Leave Jansen a note: call me after the demo', 'note', 'jansen', 'Call me after the demo'],
    ['Post to the team: the bar directory terms are read', 'note', undefined, 'The bar directory terms are read'],
    ['Log a decision: the attorney pilot is free for sixty days', 'decision', undefined, 'The attorney pilot is free for sixty days'],
    ['We decided the pilot is ten clients', 'decision', undefined, 'The pilot is ten clients'],
    ['Decision: Nevada before California', 'decision', undefined, 'Nevada before California'],
  ])('“%s” → %s', (said, teamKind, to, text) => {
    const intent = parse(said);
    expect(intent).toEqual({ kind: 'team_post', teamKind, text, ...(to ? { to } : {}) });
  });

  it.each([
    ['Any messages?', { kind: 'team_read' }],
    ['Any new messages from Jansen?', { kind: 'team_read', from: 'jansen' }],
    ['What did Jansen say?', { kind: 'team_read', from: 'jansen' }],
    ['Has Roman replied?', { kind: 'team_read', from: 'roman' }],
    ['Read the team channel', { kind: 'team_read' }],
    ['What does Jansen need from me?', { kind: 'team_asks', of: 'jansen' }],
    ['What do I owe Roman?', { kind: 'team_asks', of: 'roman' }],
    ['Any open asks?', { kind: 'team_asks' }],
    ["Who's waiting on me?", { kind: 'team_asks' }],
  ])('“%s” reads the board', (said, expected) => {
    expect(parse(said)).toEqual(expected);
  });

  it('never mistakes ordinary commands for messages', () => {
    expect(parse('Tell me about AutoInherit').kind).toBe('project_status');
    expect(parse('Let me know the deadlines').kind).toBe('deadlines');
    expect(parse('Any new leads?').kind).toBe('sales');
    expect(parse('What did we decide about the attorney pilot?').kind).toBe('research');
    expect(parse('We decided to make the pilot paid, should we raise the price?').kind).not.toBe('team_post');
    expect(parse('What does a law firm need from AutoInherit?').kind).toBe('ask');
    expect(parse('Remember that the Reno firm prefers mornings').kind).toBe('remember');
    expect(parse('Ask about the pilot').kind).not.toBe('team_post');
  });

  it('routes code questions to GitHub activity, not to a diff review', () => {
    expect(parse('What shipped this week?').kind).toBe('code_activity');
    expect(parse('Any open pull requests?').kind).toBe('code_activity');
    expect(parse('Latest commits on AutoInherit')).toEqual({ kind: 'code_activity', project: 'autoinherit' });
    expect(parse('What did Jansen push?').kind).toBe('code_activity');
    expect(parse("What's changed in AutoInherit?").kind).toBe('review_changes');
  });

  it('is off when no team is configured', () => {
    expect(parseIntent('Tell Jansen the demo went well').kind).toBe('ask');
  });
});

describe('team store', () => {
  const at = (() => {
    let t = 1_760_000_000_000;
    return () => (t += 60_000);
  })();

  it('keeps the thread, read markers and asks, and survives a restart', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'aios-team-')), 'team.json');
    const store = new TeamStore(MEMBERS, file, at);
    const changes: TeamChange[] = [];
    store.subscribe((c) => changes.push(c));
    const note = store.post({ from: 'roman', kind: 'note', text: '  The Reno firm   wants a demo  ', to: 'jansen', via: 'voice' });
    const ask = store.post({ from: 'roman', kind: 'ask', text: 'Send the pilot terms', to: 'jansen' });
    const team = store.post({ from: 'jansen', kind: 'decision', text: 'Pilot is free for 60 days' });
    expect(note.text).toBe('The Reno firm wants a demo');
    expect(changes.map((c) => c.change)).toEqual(['posted', 'posted', 'posted']);

    const messages = store.list();
    expect(unreadFor(messages, 'jansen', store.lastRead('jansen')).map((m) => m.id)).toEqual([note.id, ask.id]);
    expect(unreadFor(messages, 'roman', store.lastRead('roman')).map((m) => m.id)).toEqual([team.id]);
    expect(asksFor(messages, 'jansen').map((m) => m.id)).toEqual([ask.id]);
    expect(asksBy(messages, 'roman').map((m) => m.id)).toEqual([ask.id]);

    // Posting never marks anything read; reading does.
    expect(store.lastRead('jansen')).toBe(0);
    expect(store.markRead('jansen', team.at)).toBe(team.at);
    expect(unreadFor(store.list(), 'jansen', store.lastRead('jansen'))).toEqual([]);
    expect(store.setDone(ask.id, 'jansen', true)?.done?.by).toBe('jansen');
    expect(store.setDone(note.id, 'jansen', true)).toBeNull();
    expect(asksFor(store.list(), 'jansen')).toEqual([]);

    const reopened = new TeamStore(MEMBERS, file, at);
    expect(reopened.list().map((m) => m.id)).toEqual([note.id, ask.id, team.id]);
    expect(reopened.list()[1]?.done?.by).toBe('jansen');
    expect(reopened.lastRead('jansen')).toBe(team.at);
    expect(JSON.parse(readFileSync(file, 'utf8')).version).toBe(1);
  });

  it('refuses strangers and empty messages', () => {
    const store = new TeamStore(MEMBERS, null, at);
    expect(() => store.post({ from: 'mallory', kind: 'note', text: 'hi' })).toThrow(/Unknown team member/);
    expect(() => store.post({ from: 'roman', kind: 'note', text: 'hi', to: 'mallory' })).toThrow(/Unknown team member/);
    expect(() => store.post({ from: 'roman', kind: 'note', text: '   ' })).toThrow(/Empty/);
    // A note to yourself is a note to the team.
    expect(store.post({ from: 'roman', kind: 'note', text: 'self', to: 'roman' }).to).toBeUndefined();
  });

  it('counts presence per member across tabs', () => {
    const store = new TeamStore(MEMBERS, null, at);
    const seen: string[][] = [];
    store.subscribe((c) => c.change === 'presence' && seen.push(c.online));
    const tabA = store.join('jansen');
    const tabB = store.join('jansen');
    expect(store.online()).toEqual(['jansen']);
    tabA();
    tabA();
    expect(store.online()).toEqual(['jansen']);
    tabB();
    expect(store.online()).toEqual([]);
    expect(seen).toEqual([['jansen'], []]);
  });
});

describe('parked ventures', () => {
  it('says an archived venture is parked instead of answering about AutoInherit', async () => {
    const { mkdtempSync: mk, rmSync: rm } = await import('node:fs');
    const { createRuntime, BrainEventSchema } = await import('@aios/agents');
    const dataDir = mk(join(tmpdir(), 'aios-parked-'));
    try {
      const runtime = createRuntime({ repoRoot: join(__dirname, '..'), dataDir, env: { PATH: process.env.PATH, OLLAMA_HOST: 'http://127.0.0.1:9', AIOS_EMBED_MODEL: 'off' } });
      const said: string[] = [];
      const run = async (text: string) => {
        said.length = 0;
        await runtime.orchestrator.run({ text, source: 'text' }, (e) => {
          const event = BrainEventSchema.parse(e);
          if (event.type === 'say') said.push(event.text);
        }, new AbortController().signal);
        return said.join(' ');
      };
      expect(await run('Status on GoMojo')).toBe('GoMojo is parked, Boss: this AIOS runs AutoInherit only until you un-archive it in aios.config.json.');
      expect(await run('Review the uncommitted changes in the Roblox kit')).toMatch(/^Roblox NPC Kit is parked, Boss/);
      // A message that mentions a parked venture is still a message.
      expect(await run('Tell Jansen GoMojo is on hold')).toMatch(/^Sent to Jansen, Boss\./);
    } finally {
      rm(dataDir, { recursive: true, force: true });
    }
  }, 30_000);
});
