import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Collection, MongoClient } from 'mongodb';
import { flushStateSync, startStateSync, stateDatabase, stopStateSync, storageReady, tailLines } from '@/server/state-sync';

describe('audit tail', () => {
  it('keeps newest whole lines within a byte cap, including multibyte text', () => {
    const lines = Array.from({ length: 50 }, (_, i) => JSON.stringify({ n: i, text: '🌲 AutoInherit' })).join('\n') + '\n';
    const kept = tailLines(lines, 120);
    expect(Buffer.byteLength(kept)).toBeLessThanOrEqual(120);
    expect(JSON.parse(kept.trim().split('\n').at(-1)!)).toEqual({ n: 49, text: '🌲 AutoInherit' });
    expect(() => kept.trim().split('\n').forEach((line) => JSON.parse(line))).not.toThrow();
    expect(tailLines('short\n', 60)).toBe('short\n');
  });
});

const uri = process.env.AIOS_TEST_MONGODB_URI;

describe.skipIf(!uri)('state sync with authoritative MongoDB', () => {
  const dirs: string[] = [];
  let databaseName = '';
  const directory = () => {
    const dir = mkdtempSync(join(tmpdir(), 'aios-sync-'));
    dirs.push(dir);
    return dir;
  };
  const setup = async (options: Parameters<typeof startStateSync>[0] = {}) => {
    const dir = directory();
    databaseName = `aios_test_sync_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    vi.stubEnv('AIOS_MONGODB_URI', uri!);
    vi.stubEnv('AIOS_MONGODB_DB', databaseName);
    vi.stubEnv('AIOS_DATA_DIR', dir);
    vi.stubEnv('AIOS_HOSTED', '1');
    await startStateSync(options);
    expect(storageReady()).toBe(true);
    return dir;
  };
  afterEach(async () => {
    await stopStateSync();
    if (databaseName) {
      const client = await new MongoClient(uri!).connect();
      await client.db(databaseName).dropDatabase();
      await client.close();
    }
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('acknowledges private memory and profile snapshots, then restores on an empty disk', async () => {
    const first = await setup();
    const memory = { version: 1, records: [{ id: 'roman-turn', tier: 'working', tags: ['actor:roman'], text: 'Private product priority' }] };
    const profiles = { version: 1, profiles: { roman: { focus: 'Product' }, jansen: { focus: 'Sales' } } };
    writeFileSync(join(first, 'memory.json'), JSON.stringify(memory));
    writeFileSync(join(first, 'profiles.json'), JSON.stringify(profiles));
    await flushStateSync();
    expect((await stateDatabase()!.collection<{ _id: string; body: string }>('aios_state').findOne({ _id: 'profiles.json' }))?.body).toBe(JSON.stringify(profiles));
    await stopStateSync();
    const second = directory();
    vi.stubEnv('AIOS_DATA_DIR', second);
    await startStateSync();
    expect(JSON.parse(readFileSync(join(second, 'memory.json'), 'utf8'))).toEqual(memory);
    expect(JSON.parse(readFileSync(join(second, 'profiles.json'), 'utf8'))).toEqual(profiles);
    expect(existsSync(join(second, 'team.json'))).toBe(true);
    expect(existsSync(join(second, 'audit.jsonl'))).toBe(false);
  });

  it('does not mirror a stale local board over authoritative messages', async () => {
    const dir = await setup();
    writeFileSync(join(dir, 'team.json'), JSON.stringify({ version: 1, messages: [{ id: 'local-only', text: 'Must not replace DB' }], reads: {} }));
    await flushStateSync();
    expect(await stateDatabase()!.collection<{ _id: string }>('aios_state').findOne({ _id: 'team.json' })).toBeNull();
    expect(await stateDatabase()!.collection('team_messages').countDocuments()).toBe(0);
  });

  it('refuses a stale personal snapshot during overlapping deploys', async () => {
    const dir = await setup();
    writeFileSync(join(dir, 'profiles.json'), '{"roman":"first"}');
    await flushStateSync();
    const collection = stateDatabase()!.collection<{ _id: string; body: string; revision: string; updatedAt: Date }>('aios_state');
    await collection.updateOne({ _id: 'profiles.json' }, { $set: { body: '{"roman":"newer server"}', revision: 'external-revision', updatedAt: new Date() } });
    writeFileSync(join(dir, 'profiles.json'), '{"roman":"stale server"}');
    await expect(flushStateSync()).rejects.toThrow(/another server/);
    expect(storageReady()).toBe(false);
    expect((await collection.findOne({ _id: 'profiles.json' }))?.body).toBe('{"roman":"newer server"}');
    await stopStateSync();
    await startStateSync();
    expect(storageReady()).toBe(true);
    expect(readFileSync(join(dir, 'profiles.json'), 'utf8')).toBe('{"roman":"newer server"}');
  });

  it.each(['revision mismatch', 'initial upsert race'] as const)('retires hosted production once after a %s without retrying stale writes', async (scenario) => {
    vi.stubEnv('NODE_ENV', 'production');
    const requestRestart = vi.fn();
    const dir = await setup({ requestRestart, restartDelayMs: 20 });
    const collection = stateDatabase()!.collection<{ _id: string; body: string; revision: string; updatedAt: Date }>('aios_state');
    if (scenario === 'revision mismatch') {
      writeFileSync(join(dir, 'profiles.json'), '{"roman":"first"}');
      await flushStateSync();
      await collection.updateOne({ _id: 'profiles.json' }, { $set: { body: '{"roman":"newer server"}', revision: 'external-revision', updatedAt: new Date() } });
    } else {
      // No snapshot was present during startup; another instance wins the first insert.
      await collection.insertOne({ _id: 'profiles.json', body: '{"roman":"newer server"}', revision: 'external-revision', updatedAt: new Date() });
    }
    writeFileSync(join(dir, 'profiles.json'), '{"roman":"stale server"}');
    const updates = vi.spyOn(Collection.prototype, 'updateOne');
    const first = flushStateSync();
    const queued = flushStateSync();
    const results = await Promise.allSettled([first, queued]);
    expect(results.every((result) => result.status === 'rejected' && /another server/.test(String(result.reason)))).toBe(true);
    expect(updates).toHaveBeenCalledTimes(1);
    expect(storageReady()).toBe(false);
    expect(requestRestart).not.toHaveBeenCalled();
    await expect(flushStateSync()).rejects.toThrow(/unavailable/);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(requestRestart).toHaveBeenCalledTimes(1);
    expect(updates).toHaveBeenCalledTimes(1);
    expect((await collection.findOne({ _id: 'profiles.json' }))?.body).toBe('{"roman":"newer server"}');
    // The supervisor's replacement process reloads the winning snapshot, not this stale disk.
    await stopStateSync();
    await startStateSync({ requestRestart });
    expect(storageReady()).toBe(true);
    expect(readFileSync(join(dir, 'profiles.json'), 'utf8')).toBe('{"roman":"newer server"}');
  });

  it('cancels a pending retirement when the process is explicitly stopped', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const requestRestart = vi.fn();
    const dir = await setup({ requestRestart, restartDelayMs: 20 });
    await stateDatabase()!.collection<{ _id: string; body: string; revision: string }>('aios_state').insertOne({ _id: 'profiles.json', body: '{}', revision: 'other-instance' });
    writeFileSync(join(dir, 'profiles.json'), '{"roman":"stale"}');
    await expect(flushStateSync()).rejects.toThrow(/another server/);
    await stopStateSync();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(requestRestart).not.toHaveBeenCalled();
  });

  it.each(['SIGTERM', 'SIGINT'] as const)('flushes then closes Mongo and removes signal handlers on %s', async (signal) => {
    const before = new Set(process.listeners(signal));
    const dir = await setup();
    const shutdown = process.listeners(signal).find((listener) => !before.has(listener));
    expect(shutdown).toBeDefined();
    writeFileSync(join(dir, 'memory.json'), '{"saved":"during shutdown"}');
    const close = vi.spyOn(MongoClient.prototype, 'close');
    // Invoke only our registered handler; do not signal Vitest or unrelated process listeners.
    shutdown!(signal);
    expect(storageReady()).toBe(false);
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(process.listeners('SIGTERM')).not.toContain(shutdown);
    expect(process.listeners('SIGINT')).not.toContain(shutdown);
    shutdown!(signal);
    await stopStateSync();
    expect(close).toHaveBeenCalledTimes(1);
    const verifier = await new MongoClient(uri!).connect();
    try {
      const saved = await verifier.db(databaseName).collection<{ _id: string; body: string }>('aios_state').findOne({ _id: 'memory.json' });
      expect(saved?.body).toBe('{"saved":"during shutdown"}');
    } finally { await verifier.close(); }
  });

  it('still closes Mongo if the final shutdown flush fails', async () => {
    const before = new Set(process.listeners('SIGTERM'));
    const dir = await setup();
    const shutdown = process.listeners('SIGTERM').find((listener) => !before.has(listener));
    writeFileSync(join(dir, 'profiles.json'), '{"pending":true}');
    vi.spyOn(Collection.prototype, 'updateOne').mockRejectedValueOnce(new Error('connection lost'));
    const close = vi.spyOn(MongoClient.prototype, 'close');
    shutdown!('SIGTERM');
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(storageReady()).toBe(false);
    expect(process.listeners('SIGTERM')).not.toContain(shutdown);
    expect(process.listeners('SIGINT')).not.toContain(shutdown);
  });
});
