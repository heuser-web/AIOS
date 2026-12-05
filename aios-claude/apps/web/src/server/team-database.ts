import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from 'mongodb';
import type { TeamOps, TeamStore } from '@aios/agents';
import { TeamMessageSchema, type TeamMessage } from '@aios/agents/team';

interface MessageDoc { _id: string; message: TeamMessage }
interface ReadDoc { _id: string; at: number }
const MESSAGES = 'team_messages';
const READS = 'team_reads';

/** One-time migration from the old file backup; upserts never replace existing messages. */
export async function restoreTeam(db: Db, dir: string): Promise<void> {
  const legacy = await db.collection<{ _id: string; body: string }>('aios_state').findOne({ _id: 'team.json' });
  const file = join(dir, 'team.json');
  const raw = legacy?.body ?? (existsSync(file) ? readFileSync(file, 'utf8') : null);
  if (raw) {
    // Refuse startup on corrupt legacy state instead of silently replacing it with an empty board.
    const prior = JSON.parse(raw) as { messages?: unknown[]; reads?: Record<string, number> };
    for (const entry of prior.messages ?? []) {
      const message = TeamMessageSchema.parse(entry);
      await db.collection<MessageDoc>(MESSAGES).updateOne({ _id: message.id }, { $setOnInsert: { message } }, { upsert: true });
    }
    for (const [member, at] of Object.entries(prior.reads ?? {})) {
      if (Number.isFinite(at)) await db.collection<ReadDoc>(READS).updateOne({ _id: member }, { $max: { at } }, { upsert: true });
    }
  }
  await db.collection<MessageDoc>(MESSAGES).createIndex({ 'message.at': 1 });
  const snapshot = await readTeam(db);
  writeFileSync(`${file}.restore`, JSON.stringify({ version: 1, ...snapshot }), 'utf8');
  renameSync(`${file}.restore`, file);
}

export async function readTeam(db: Db): Promise<{ messages: TeamMessage[]; reads: Record<string, number> }> {
  const [messages, reads] = await Promise.all([
    db.collection<MessageDoc>(MESSAGES).find({}).sort({ 'message.at': 1 }).toArray(),
    db.collection<ReadDoc>(READS).find({}).toArray(),
  ]);
  return { messages: messages.map((doc) => TeamMessageSchema.parse(doc.message)), reads: Object.fromEntries(reads.map((doc) => [doc._id, doc.at])) };
}

/** Individual records are authoritative: overlapping Render deploys cannot overwrite a whole thread. */
export function databaseTeamOps(store: TeamStore, db: Db): TeamOps {
  const messages = db.collection<MessageDoc>(MESSAGES);
  const reads = db.collection<ReadDoc>(READS);
  const requireMember = (id: string) => { if (!store.member(id)) throw new Error('Unknown team member.'); };
  return {
    async post(input) {
      requireMember(input.from);
      if (input.to) requireMember(input.to);
      if (input.replyTo && !await messages.findOne({ _id: input.replyTo })) throw new Error('The message you are replying to no longer exists.');
      const at = Math.max(Date.now(), (store.list().at(-1)?.at ?? 0) + 1);
      const message = TeamMessageSchema.parse({
        id: `tm_${randomUUID()}`, at, from: input.from, kind: input.kind,
        text: input.text.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim(),
        via: input.via ?? 'board',
        ...(input.to && input.to !== input.from ? { to: input.to } : {}),
        ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      });
      await messages.insertOne({ _id: message.id, message });
      store.ingest([message], {}, false);
      return message;
    },
    async setDone(id, by, done) {
      requireMember(by);
      const doc = await messages.findOneAndUpdate(
        { _id: id, 'message.kind': 'ask' },
        done ? { $set: { 'message.done': { by, at: Date.now() } } } : { $unset: { 'message.done': '' } },
        { returnDocument: 'after' },
      );
      if (!doc) return null;
      const message = TeamMessageSchema.parse(doc.message);
      store.ingest([message], {}, false);
      return message;
    },
    async markRead(member, at) {
      requireMember(member);
      const capped = Math.min(at, Date.now());
      const doc = await reads.findOneAndUpdate({ _id: member }, { $max: { at: capped } }, { upsert: true, returnDocument: 'after' });
      const lastRead = doc?.at ?? capped;
      store.ingest([], { [member]: lastRead }, false);
      return lastRead;
    },
  };
}

/** Keeps a second process during a rolling deploy up to date, including ask state changes. */
export function followTeam(store: TeamStore, db: Db): () => void {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { const state = await readTeam(db); store.ingest(state.messages, state.reads, false); }
    catch { console.error('[aios] Could not refresh the shared board.'); }
    finally { busy = false; }
  }, 3_000);
  timer.unref?.();
  return () => clearInterval(timer);
}
