import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MongoClient, type Db } from 'mongodb';
import { TeamStore } from '@aios/agents';
import type { TeamMember } from '@aios/portfolio';
import { databaseTeamOps, readTeam, restoreTeam } from '@/server/team-database';

const uri = process.env.AIOS_TEST_MONGODB_URI;
const members: TeamMember[] = [
  { id: 'roman', name: 'Roman', role: 'Co-founder', callsign: 'Boss', aliases: [] },
  { id: 'jansen', name: 'Jansen', role: 'Co-founder', callsign: 'Jansen', aliases: [] },
];

describe.skipIf(!uri)('authoritative collaboration database', () => {
  let client: MongoClient;
  let db: Db;
  const dirs: string[] = [];
  beforeAll(async () => {
    client = await new MongoClient(uri!).connect();
    db = client.db(`aios_test_team_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  });
  afterAll(async () => {
    await db?.dropDatabase();
    await client?.close();
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('migrates legacy backup once without reverting newer completion state', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aios-team-db-'));
    dirs.push(dir);
    const message = { id: 'legacy-ask', at: 1, from: 'roman', to: 'jansen', kind: 'ask', text: 'Send terms', via: 'board' };
    await db.collection<{ _id: string; body: string }>('aios_state').insertOne({ _id: 'team.json', body: JSON.stringify({ version: 1, messages: [message], reads: { roman: 1 } }) });
    await restoreTeam(db, dir);
    expect(JSON.parse(readFileSync(join(dir, 'team.json'), 'utf8')).messages).toContainEqual(message);
    const store = new TeamStore(members, join(dir, 'team.json'));
    await databaseTeamOps(store, db).setDone('legacy-ask', 'jansen', true);
    await restoreTeam(db, dir);
    expect((await readTeam(db)).messages.find((item) => item.id === message.id)?.done?.by).toBe('jansen');
  });

  it('preserves both writers during concurrent deploys, including replies and formatting', async () => {
    const roman = new TeamStore(members);
    const jansen = new TeamStore(members);
    const a = databaseTeamOps(roman, db);
    const b = databaseTeamOps(jansen, db);
    const [idea, note] = await Promise.all([
      a.post({ from: 'roman', kind: 'idea', text: 'Workshop idea\n\nDemo first' }),
      b.post({ from: 'jansen', kind: 'note', text: 'I can arrange the introductions' }),
    ]);
    const reply = await b.post({ from: 'jansen', kind: 'note', text: 'Thursday works', replyTo: idea.id });
    const saved = await readTeam(db);
    expect(saved.messages).toEqual(expect.arrayContaining([idea, note, reply]));
    expect(idea.text).toBe('Workshop idea\n\nDemo first');
    roman.ingest(saved.messages, saved.reads);
    expect(roman.list()).toEqual(expect.arrayContaining([idea, note, reply]));
    await expect(a.post({ from: 'roman', kind: 'note', text: 'Missing parent', replyTo: 'missing' })).rejects.toThrow(/replying to/);
  });

  it('does not announce or cache an unacknowledged message', async () => {
    await db.command({ collMod: 'team_messages', validator: { 'message.text': { $ne: 'reject-this-write' } } });
    const store = new TeamStore(members);
    const heard: string[] = [];
    store.subscribe((event) => { if (event.change === 'posted') heard.push(event.message.id); });
    await expect(databaseTeamOps(store, db).post({ from: 'roman', kind: 'note', text: 'reject-this-write' })).rejects.toThrow();
    expect(store.list()).toEqual([]);
    expect(heard).toEqual([]);
    await db.command({ collMod: 'team_messages', validator: {} });
  });

  it('persists done/reopen and monotonic account-specific read markers', async () => {
    const store = new TeamStore(members);
    const ops = databaseTeamOps(store, db);
    const ask = await ops.post({ from: 'roman', to: 'jansen', kind: 'ask', text: 'Prepare pilot details' });
    expect((await ops.setDone(ask.id, 'jansen', true))?.done?.by).toBe('jansen');
    expect((await ops.setDone(ask.id, 'roman', false))?.done).toBeUndefined();
    const readAt = await ops.markRead('jansen', Date.now());
    expect(await ops.markRead('jansen', 1)).toBe(readAt);
    expect((await readTeam(db)).reads.jansen).toBe(readAt);
    expect(store.lastRead('roman')).toBe(0);
    await expect(ops.markRead('unknown', Date.now())).rejects.toThrow(/Unknown/);
  });
});
