import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@aios/portfolio';
import type { Collection, MongoClient } from 'mongodb';

/**
 * Durable state for a hosted HQ on a server without a disk (Render's free tier): AIOS keeps
 * writing its plain files (memory, the founders' channel, announced interrupts, the GitHub
 * cache, the audit log), and this copies each changed file into one MongoDB collection every
 * few seconds, and back onto the empty disk at boot, before the runtime reads them.
 *
 * Enabled by AIOS_MONGODB_URI. Use a database user that can reach only this database
 * (AIOS_MONGODB_DB, default "lifeswitch_hq"), never the production LifeSwitch data.
 */

const FILES = ['memory.json', 'team.json', 'announced.json', 'github-cache.json', 'audit.jsonl'] as const;
const AUDIT_KEEP_BYTES = 512 * 1024;
const EVERY_MS = 5_000;

interface StateDoc {
  _id: string;
  body: string;
  updatedAt: Date;
  bytes: number;
}

const holder = globalThis as typeof globalThis & { __aiosStateSync?: Promise<void> };

export function dataDir(): string {
  return process.env.AIOS_DATA_DIR ?? join(findRepoRoot(process.cwd()), '.aios');
}

/** Keeps the newest whole lines of a JSONL file within `max` bytes. */
export function tailLines(text: string, max: number): string {
  if (Buffer.byteLength(text) <= max) return text;
  const cut = text.slice(text.length - max);
  const newline = cut.indexOf('\n');
  return newline >= 0 ? cut.slice(newline + 1) : '';
}

/** Restores, then backs up on a timer. Idempotent across Next's module re-evaluation. */
export function startStateSync(): Promise<void> {
  holder.__aiosStateSync ??= run().catch((error: unknown) => {
    // The HQ still serves from its disk; only durability is lost, and the log says so.
    console.error('[aios] state sync disabled:', error instanceof Error ? error.message : error);
  });
  return holder.__aiosStateSync;
}

async function run(): Promise<void> {
  const uri = process.env.AIOS_MONGODB_URI;
  if (!uri) return;
  const { MongoClient } = await import('mongodb');
  const client: MongoClient = new MongoClient(uri, { appName: 'lifeswitch-hq', serverSelectionTimeoutMS: 10_000 });
  await client.connect();
  const collection: Collection<StateDoc> = client.db(process.env.AIOS_MONGODB_DB ?? 'lifeswitch_hq').collection<StateDoc>('aios_state');
  const dir = dataDir();
  mkdirSync(dir, { recursive: true });

  const pushed = new Map<string, string>();
  const signature = (file: string) => {
    try {
      const s = statSync(file);
      return `${s.size}:${s.mtimeMs}`;
    } catch {
      return null;
    }
  };

  // Restore: a file on disk newer than its copy wins (a warm restart on the same disk).
  let restored = 0;
  for (const doc of await collection.find({ _id: { $in: [...FILES] } }).toArray()) {
    const file = join(dir, doc._id);
    const local = existsSync(file) ? statSync(file).mtimeMs : 0;
    if (local >= doc.updatedAt.getTime()) continue;
    writeFileSync(file, doc.body, 'utf8');
    restored += 1;
  }
  for (const name of FILES) {
    const sig = signature(join(dir, name));
    if (sig) pushed.set(name, sig);
  }
  console.log(`[aios] state sync: ${restored} file${restored === 1 ? '' : 's'} restored from MongoDB into ${dir}`);

  let busy = false;
  const flush = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const name of FILES) {
        const file = join(dir, name);
        const sig = signature(file);
        if (!sig || pushed.get(name) === sig) continue;
        let body = readFileSync(file, 'utf8');
        if (name === 'audit.jsonl') body = tailLines(body, AUDIT_KEEP_BYTES);
        await collection.updateOne({ _id: name }, { $set: { body, updatedAt: new Date(), bytes: Buffer.byteLength(body) } }, { upsert: true });
        pushed.set(name, sig);
      }
    } catch (error) {
      console.error('[aios] state sync push failed:', error instanceof Error ? error.message : error);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void flush(), EVERY_MS);
  timer.unref?.();
  // Render sends SIGTERM before a deploy or a spin-down: one last push.
  process.once('SIGTERM', () => void flush());
}
