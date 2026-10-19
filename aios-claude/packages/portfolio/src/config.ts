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

/** How speech matching squashes a name; collisions at this level are collisions at the microphone. */
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Validates a raw config object: schema, unique ids, and unambiguous spoken names. */
export function parseConfig(raw: unknown, file = CONFIG_FILE): AiosConfig {
  const parsed = AiosConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`).join('\n');
    throw new Error(`${file} is invalid:\n${issues}`);
  }
  const ids = new Set<string>();
  for (const project of parsed.data.projects) {
    if (ids.has(project.id)) throw new Error(`${file}: duplicate project id "${project.id}"`);
    ids.add(project.id);
  }
  // A name or alias heard by the grammar must resolve to exactly one active project.
  const spoken = new Map<string, string>();
  for (const project of parsed.data.projects) {
    if (project.archived) continue;
    for (const name of [project.name, project.id, ...project.aliases]) {
      const key = squash(name);
      if (!key) continue;
      const owner = spoken.get(key);
      if (owner && owner !== project.id) {
        throw new Error(`${file}: "${name}" on project "${project.id}" collides with project "${owner}" — spoken names must be unambiguous`);
      }
      spoken.set(key, project.id);
    }
  }
  return parsed.data;
}

export function loadConfig(repoRoot: string): AiosConfig {
  const file = join(repoRoot, CONFIG_FILE);
  const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  return parseConfig(raw);
}
