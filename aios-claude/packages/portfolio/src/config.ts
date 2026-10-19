import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { AiosConfigSchema, type AiosConfig } from './schemas';

export const CONFIG_FILE = 'aios.config.json';

/** Walks up from `start` to the directory holding aios.config.json. */
export function findRepoRoot(start = process.cwd()): string {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, CONFIG_FILE))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`Could not find ${CONFIG_FILE} above ${start}`);
    dir = parent;
  }
}

export function loadConfig(repoRoot: string): AiosConfig {
  const file = join(repoRoot, CONFIG_FILE);
  const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  const parsed = AiosConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`).join('\n');
    throw new Error(`${CONFIG_FILE} is invalid:\n${issues}`);
  }
  const ids = new Set<string>();
  for (const project of parsed.data.projects) {
    if (ids.has(project.id)) throw new Error(`${CONFIG_FILE}: duplicate project id "${project.id}"`);
    ids.add(project.id);
  }
  return parsed.data;
}
