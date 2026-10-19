import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SEED_MEMORIES } from '@aios/agents';
import { expandHome, loadConfig } from '@aios/portfolio';

/**
 * Live check against this Mac: every curated memory's quote must still appear in the file it
 * was learned from. Seeds whose project is not checked out here are skipped, never failed,
 * so the suite stays green on another machine.
 */
const repoRoot = new URL('..', import.meta.url).pathname;
const config = loadConfig(repoRoot);

function resolve(path: string, project?: string): string | null {
  if (path.startsWith('~') || isAbsolute(path)) return expandHome(path);
  const owner = project ? config.projects.find((p) => p.id === project) : undefined;
  return owner ? join(expandHome(owner.path), path) : null;
}

describe('seed memories (live)', () => {
  it('has unique ids and a source quote for every seed', () => {
    const ids = SEED_MEMORIES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const seed of SEED_MEMORIES) expect(seed.source.quote.length).toBeGreaterThan(8);
  });

  it.each(SEED_MEMORIES.map((s) => [s.id, s] as const))('%s verifies against its source line', (_id, seed) => {
    const abs = resolve(seed.source.path, seed.project);
    if (!abs || !existsSync(abs)) return; // project not on this machine
    const text = readFileSync(abs, 'utf8');
    expect(text.includes(seed.source.quote), `${seed.id}: quote not found in ${abs}`).toBe(true);
  });
});
