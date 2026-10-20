import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { tailLines } from '@/server/state-sync';

/**
 * Durable state for a hosted HQ without a disk: files are backed up to MongoDB and restored
 * onto an empty disk at boot. Needs a real database, so the round trip runs only when
 * AIOS_TEST_MONGODB_URI points at a throwaway one (e.g. mongodb-memory-server).
 */

describe('audit tail', () => {
  it('keeps the newest whole lines within the cap', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `{"n":${i}}`).join('\n') + '\n';
    const kept = tailLines(lines, 60);
    expect(Buffer.byteLength(kept)).toBeLessThanOrEqual(60);
    expect(kept.endsWith('{"n":49}\n')).toBe(true);
    expect(kept.split('\n')[0]).toMatch(/^\{"n":\d+\}$/);
    expect(tailLines('short\n', 60)).toBe('short\n');
  });
});

const uri = process.env.AIOS_TEST_MONGODB_URI;

describe.skipIf(!uri)('state sync round trip (real MongoDB)', () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('backs up changed files and restores them onto an empty disk', async () => {
    const first = mkdtempSync(join(tmpdir(), 'aios-sync-a-'));
    dirs.push(first);
    process.env.AIOS_MONGODB_URI = uri;
    process.env.AIOS_MONGODB_DB = `aios_test_${Date.now()}`;
    process.env.AIOS_DATA_DIR = first;
    const holder = globalThis as typeof globalThis & { __aiosStateSync?: Promise<void> };

    const sync = await import('@/server/state-sync');
    await sync.startStateSync();
    writeFileSync(join(first, 'team.json'), JSON.stringify({ version: 1, messages: [{ id: 'tm_1', at: 1, from: 'jansen', kind: 'note', text: 'kept', via: 'board' }], reads: {} }));
    writeFileSync(join(first, 'memory.json'), JSON.stringify({ version: 1, records: [] }));
    await new Promise((resolve) => setTimeout(resolve, 6_500));

    // A fresh server: empty disk, same database.
    const second = mkdtempSync(join(tmpdir(), 'aios-sync-b-'));
    dirs.push(second);
    process.env.AIOS_DATA_DIR = second;
    holder.__aiosStateSync = undefined;
    await sync.startStateSync();
    expect(existsSync(join(second, 'team.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(second, 'team.json'), 'utf8')).messages[0].text).toBe('kept');
    expect(existsSync(join(second, 'memory.json'))).toBe(true);
    expect(existsSync(join(second, 'audit.jsonl'))).toBe(false);
  }, 30_000);
});
