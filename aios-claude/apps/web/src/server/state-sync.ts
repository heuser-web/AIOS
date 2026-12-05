import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { findRepoRoot } from '@aios/portfolio';
import type { Collection, Db, MongoClient } from 'mongodb';

/** Personal memory/profile snapshots. The shared board has authoritative collections. */
const FILES = ['memory.json', 'profiles.json', 'announced.json', 'github-cache.json', 'audit.jsonl', 'ledger.json', 'commitments.json', 'dossier-overrides.json'] as const;
const AUDIT_KEEP_BYTES = 512 * 1024;
interface StateDoc { _id: string; body: string; updatedAt: Date; bytes: number; revision?: string }
interface SyncState {
  ready: boolean;
  db?: Db;
  flush?: () => Promise<void>;
  stop?: () => Promise<void>;
}
interface StateSyncOptions {
  /** Server-internal injection for lifecycle tests; never supplied from a request. */
  requestRestart?: () => void;
  restartDelayMs?: number;
}
class SnapshotConflict extends Error {
  constructor() { super('Storage changed on another server. Reload after the deploy completes.'); }
}
const holder = globalThis as typeof globalThis & { __aiosStateSync?: Promise<void>; __aiosStorage?: SyncState };

export function dataDir(): string {
  return process.env.AIOS_DATA_DIR ?? join(findRepoRoot(process.cwd()), '.aios');
}
export function storageReady(): boolean {
  if (process.env.AIOS_HOSTED !== '1') return true;
  return process.env.AIOS_MONGODB_URI ? holder.__aiosStorage?.ready === true : process.env.AIOS_PERSISTENT_DISK === '1';
}
export function stateDatabase(): Db | undefined { return holder.__aiosStorage?.db; }

/** Bound bytes, not UTF-16 code units; preserve whole JSONL records. */
export function tailLines(text: string, max: number): string {
  const bytes = Buffer.from(text);
  if (bytes.length <= max) return text;
  const cut = bytes.subarray(bytes.length - max);
  const newline = cut.indexOf(10);
  return newline >= 0 ? cut.subarray(newline + 1).toString('utf8') : '';
}

/** Names the likely cause from the error's class and code only: driver messages can echo the URI. */
export function storageFailureHint(error: unknown): string {
  const e = (error ?? {}) as { name?: string; code?: unknown; codeName?: string };
  const name = typeof e.name === 'string' ? e.name : 'Error';
  const tag = `${name}${e.code !== undefined ? ` code ${String(e.code)}` : ''}`;
  if (name === 'MongoParseError' || name === 'MongoAPIError') return `${tag}. AIOS_MONGODB_URI is malformed: remove < >, URL-encode @ / : # in the password, and check the mongodb:// or mongodb+srv:// prefix.`;
  if (e.code === 18 || e.code === 8000 || e.codeName === 'AuthenticationFailed' || e.codeName === 'AtlasError' || /Auth/i.test(name)) return `${tag}. Wrong database username or password in AIOS_MONGODB_URI (Atlas ▸ Database Access).`;
  if (e.code === 13 || e.codeName === 'Unauthorized') return `${tag}. The database user lacks readWrite on AIOS_MONGODB_DB (Atlas ▸ Database Access ▸ privileges).`;
  if (name === 'MongoServerSelectionError' || /Network|Timeout|DNS|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(`${name} ${String(e.code ?? '')}`)) return `${tag}. Cannot reach the cluster: allow 0.0.0.0/0 in Atlas ▸ Network Access, and check the hostnames in AIOS_MONGODB_URI.`;
  return `${tag}. Check AIOS_MONGODB_URI, AIOS_MONGODB_DB, and Atlas Network Access.`;
}

/** Errors leave readiness false. Hosted routes refuse an empty replacement database. */
export function startStateSync(options: StateSyncOptions = {}): Promise<void> {
  holder.__aiosStateSync ??= run(options).catch((error: unknown) => {
    if (holder.__aiosStorage) holder.__aiosStorage.ready = false;
    console.error(`[aios] Durable storage unavailable: ${storageFailureHint(error)}`);
  });
  return holder.__aiosStateSync;
}
export async function flushStateSync(): Promise<void> {
  if (process.env.AIOS_MONGODB_URI) {
    if (!holder.__aiosStorage?.ready || !holder.__aiosStorage.flush) throw new Error('Storage is unavailable. Your changes could not be saved.');
    await holder.__aiosStorage.flush();
  } else if (!storageReady()) throw new Error('Durable storage must be connected before using the hosted workspace.');
}
export async function stopStateSync(): Promise<void> {
  await holder.__aiosStorage?.stop?.();
  delete holder.__aiosStateSync;
  delete holder.__aiosStorage;
}

async function run(options: StateSyncOptions): Promise<void> {
  const uri = process.env.AIOS_MONGODB_URI;
  if (!uri) return;
  await holder.__aiosStorage?.stop?.();
  const state: SyncState = { ready: false };
  holder.__aiosStorage = state;
  const { MongoClient } = await import('mongodb');
  const client: MongoClient = new MongoClient(uri, { appName: 'autoinherit-hq', serverSelectionTimeoutMS: 8_000 });
  try {
    await client.connect();
    const db = client.db(process.env.AIOS_MONGODB_DB ?? 'autoinherit_hq');
    const collection: Collection<StateDoc> = db.collection<StateDoc>('aios_state');
    const dir = dataDir();
    mkdirSync(dir, { recursive: true });
    const pushed = new Map<string, string>();
    const revisions = new Map<string, string | undefined>();
    const hash = (body: string) => createHash('sha256').update(body).digest('hex');
    // Mongo is authoritative; a leftover temporary disk cannot replace newer server data.
    for (const doc of await collection.find({ _id: { $in: [...FILES] } }).toArray()) {
      const file = join(dir, doc._id);
      writeFileSync(`${file}.restore`, doc.body, 'utf8');
      renameSync(`${file}.restore`, file);
      pushed.set(doc._id, hash(doc.body));
      revisions.set(doc._id, doc.revision);
    }
    const { restoreTeam } = await import('./team-database');
    await restoreTeam(db, dir);
    state.db = db;
    let queue: Promise<void> = Promise.resolve();
    let conflict: SnapshotConflict | null = null;
    let timer: NodeJS.Timeout | null = null;
    let restartTimer: NodeJS.Timeout | null = null;
    let shuttingDown = false;
    let stopping: Promise<void> | null = null;
    const retire = (error: SnapshotConflict) => {
      if (conflict) return;
      conflict = error;
      state.ready = false;
      if (timer) clearInterval(timer);
      if (shuttingDown) return;
      if (process.env.AIOS_HOSTED === '1' && process.env.NODE_ENV === 'production') {
        console.error('[aios] A newer server changed durable state. Writes are paused; restarting this instance to restore the latest snapshot.');
        // Give in-flight responses time to report failure, then let Render supervise the restart.
        // Do not flush during retirement: this process owns an obsolete snapshot.
        restartTimer = setTimeout(options.requestRestart ?? (() => process.exit(1)), options.restartDelayMs ?? 3_000);
        restartTimer.unref?.();
      } else {
        console.error('[aios] A newer server changed durable state. Writes are paused; restart this process to restore the latest snapshot.');
      }
    };
    const flush = () => {
      const next = queue.then(async () => {
        // Flushes already queued before the conflict must not write any more stale files.
        if (conflict) throw conflict;
        for (const name of FILES) {
          const file = join(dir, name);
          if (!existsSync(file)) continue;
          let body = readFileSync(file, 'utf8');
          if (name === 'audit.jsonl') body = tailLines(body, AUDIT_KEEP_BYTES);
          const revision = hash(body);
          if (pushed.get(name) === revision) continue;
          const previousRevision = revisions.get(name);
          // Compare-and-swap refuses to overwrite a snapshot changed by an overlapping deploy.
          const result = await collection.updateOne(
            { _id: name, revision: previousRevision ?? { $exists: false } },
            { $set: { body, updatedAt: new Date(), bytes: Buffer.byteLength(body), revision } },
            { upsert: !revisions.has(name) },
          ).catch((error: unknown) => {
            // Another instance may create the initial snapshot after our restore read.
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) throw new SnapshotConflict();
            throw error;
          });
          if (result.matchedCount === 0 && result.upsertedCount === 0) throw new SnapshotConflict();
          pushed.set(name, revision);
          revisions.set(name, revision);
        }
      });
      queue = next.catch((error: unknown) => {
        state.ready = false;
        if (error instanceof SnapshotConflict) retire(error);
      });
      return next;
    };
    state.flush = flush;
    state.ready = true;
    timer = setInterval(() => {
      void flush().then(() => { if (!conflict && !shuttingDown) state.ready = true; }).catch(() => {
        if (!conflict) console.error('[aios] State backup failed; hosted writes paused.');
      });
    }, 5_000);
    timer.unref?.();
    const shutdown = () => {
      if (shuttingDown) return;
      shuttingDown = true;
      state.ready = false;
      if (timer) clearInterval(timer);
      if (restartTimer) clearTimeout(restartTimer);
      void flush()
        .catch(() => console.error('[aios] Final state backup failed; closing storage.'))
        .finally(() => state.stop?.())
        .catch(() => console.error('[aios] Storage cleanup failed during shutdown.'));
    };
    state.stop = () => {
      if (stopping) return stopping;
      shuttingDown = true;
      state.ready = false;
      if (timer) clearInterval(timer);
      if (restartTimer) clearTimeout(restartTimer);
      process.removeListener('SIGTERM', shutdown);
      process.removeListener('SIGINT', shutdown);
      stopping = (async () => {
        await queue;
        await client.close();
      })();
      return stopping;
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  } catch (error) {
    await client.close();
    throw error;
  }
}
