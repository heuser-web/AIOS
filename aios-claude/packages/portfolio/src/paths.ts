import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return path;
}

/** Display form: `/Users/x/Foo` → `~/Foo`. */
export function tildify(path: string): string {
  const home = homedir();
  return path === home ? '~' : path.startsWith(home + sep) ? `~${path.slice(home.length)}` : path;
}

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** True when `target` (after resolving symlinks) is `root` or inside it. */
export function isInside(root: string, target: string): boolean {
  const r = real(root);
  const t = real(target);
  const rel = relative(r, t);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Resolves a project-relative path and refuses anything that escapes the project. */
export function resolveInside(root: string, relPath: string): string {
  const target = resolve(root, relPath);
  if (!isInside(root, target)) throw new Error(`Path escapes project root: ${relPath}`);
  return target;
}
