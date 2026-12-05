import { existsSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { CursorWorkspace } from './cursor';
import { readProjectText } from './files';
import { expandHome, isInside } from './paths';
import type { AiosConfig, ProjectConfig } from './schemas';

/**
 * Turns the folders opened in Cursor into read-only projects. Configured
 * projects always win: a discovered folder that is, contains or sits inside a
 * configured project is skipped, so its hand-written entry (tests, env checks,
 * services) is the only one. Discovered projects get git, docs and planning,
 * never a test script or a patch target.
 */

const ACCENTS = ['#60A5FA', '#F472B6', '#FBBF24', '#2DD4BF', '#C084FC', '#FB7185', '#4ADE80', '#F59E0B', '#22D3EE', '#A3E635'];
const DOCS = ['README.md', 'CLAUDE.md', 'AGENTS.md', '.planning/PROJECT.md', '.planning/STATE.md'];
const PLANNING = ['.planning/STATE.md'];

/** Never projects: system folders, synced caches (iCloud would download on read) and temp space. */
function defaultExcludes(home: string): string[] {
  return [join(home, 'Library'), join(home, 'Applications'), join(home, '.Trash'), '/Applications', '/Library', '/System', '/Volumes', '/private', '/var', '/tmp', tmpdir()];
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

const isRepoRoot = (path: string) => existsSync(join(path, '.git'));

/** UTF-16 files (a NUL in the first bytes) read as noise through a UTF-8 decoder: skip them. */
function readText(root: string, rel: string, maxBytes: number): string | null {
  const file = readProjectText(root, rel, maxBytes);
  return file && !file.text.slice(0, 4096).includes('\u0000') && !file.text.startsWith('\uFFFD') ? file.text : null;
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
}

/** "GoRealestate-1" → "go realestate 1"; "TagData2.0" → "tag data 2 0". */
function spokenName(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .toLowerCase();
}

function hash(text: string): number {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

/** One line about the project: package.json description, else the README's first paragraph. */
function taglineOf(root: string): string {
  const pkg = readText(root, 'package.json', 64_000);
  if (pkg) {
    try {
      const description = (JSON.parse(pkg) as { description?: unknown }).description;
      if (typeof description === 'string' && description.trim()) return description.trim().slice(0, 160);
    } catch {
      // fall through to the README
    }
  }
  const readme = readText(root, 'README.md', 16_000);
  if (readme) {
    const paragraph = readme
      .split(/\n\s*\n/)
      .map((p) => p.replace(/^\s*>\s?/gm, '').replace(/<[^>]+>/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim())
      .find((p) => p && !p.startsWith('#') && !p.startsWith('|') && !/^[-=]+$/.test(p) && p.length > 12);
    if (paragraph) return paragraph.length > 160 ? `${paragraph.slice(0, 157).replace(/\s+\S*$/, '')}…` : paragraph;
  }
  return 'Opened in Cursor';
}

function stackOf(root: string): string[] {
  const stack: string[] = [];
  const pkg = readText(root, 'package.json', 64_000);
  if (pkg) {
    try {
      const json = JSON.parse(pkg) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      const deps = { ...json.dependencies, ...json.devDependencies };
      const known: Array<[string, string]> = [['next', 'Next.js'], ['electron', 'Electron'], ['vite', 'Vite'], ['react', 'React'], ['express', 'Express'], ['mongodb', 'MongoDB'], ['stripe', 'Stripe']];
      for (const [dep, label] of known) if (deps[dep]) stack.push(label);
      if (!stack.length) stack.push('Node');
    } catch {
      stack.push('Node');
    }
  }
  if (['requirements.txt', 'pyproject.toml'].some((f) => existsSync(join(root, f)))) stack.push('Python');
  if (existsSync(join(root, 'style.css')) && existsSync(join(root, 'functions.php'))) stack.push('WordPress theme');
  return stack.slice(0, 4);
}

export interface DiscoverOptions {
  workspaces: CursorWorkspace[];
  home?: string;
  /** Replaces the built-in system excludes (tests point discovery at a temp dir). */
  systemExcludes?: string[];
}

/** Projects for the Cursor folders that aren't already configured. Empty unless discovery.cursor is on. */
export function discoverCursorProjects(config: AiosConfig, options: DiscoverOptions): ProjectConfig[] {
  if (!config.discovery.cursor) return [];
  const home = options.home ?? homedir();
  const excludes = [...(options.systemExcludes ?? defaultExcludes(home)), ...config.discovery.exclude.map((p) => resolve(expandHome(p)))];
  const configured = config.projects.map((p) => resolve(expandHome(p.path)));

  const candidates = options.workspaces
    .map((w) => ({ ...w, path: resolve(w.path) }))
    .filter((w) => w.path !== home && w.path !== '/' && isDirectory(w.path))
    .filter((w) => !excludes.some((root) => isInside(root, w.path)))
    .filter((w) => !configured.some((root) => isInside(root, w.path) || isInside(w.path, root)));

  // A folder that only holds other opened folders is a container; a subfolder
  // of an opened repo is part of it. Nested repos are kept on their own.
  const kept = candidates.filter((c) => {
    if (isRepoRoot(c.path)) return true;
    const others = candidates.filter((o) => o.path !== c.path);
    return !others.some((o) => isInside(c.path, o.path) || isInside(o.path, c.path));
  });

  const ids = new Set(config.projects.map((p) => p.id));
  const taken = new Set(config.projects.map((p) => p.name.toLowerCase()));
  const shared = (name: string) => kept.filter((k) => basename(k.path).toLowerCase() === name.toLowerCase()).length > 1 || taken.has(name.toLowerCase());
  return kept.map((w) => {
    const base = basename(w.path);
    // Two folders called "TagData2.0" read as "TagData2.0 (Tag Data shared repo)" and "TagData2.0 (romansmac)".
    const name = (shared(base) ? `${base} (${basename(dirname(w.path))})` : base).slice(0, 60);
    let id = slug(base);
    for (let n = 2; ids.has(id); n += 1) id = `${slug(base)}-${n}`;
    ids.add(id);
    const spoken = spokenName(base);
    return {
      id,
      name,
      path: w.path,
      tagline: taglineOf(w.path),
      accent: ACCENTS[hash(w.path) % ACCENTS.length] as string,
      stack: stackOf(w.path),
      aliases: spoken.length >= 4 && spoken !== base.toLowerCase() ? [spoken] : [],
      docs: DOCS.filter((rel) => readText(w.path, rel, 4096) !== null),
      planning: PLANNING.filter((rel) => existsSync(join(w.path, rel))),
      services: [],
      source: 'cursor' as const,
      archived: false,
      formerIds: [],
    };
  });
}

/** The config with Cursor folders appended after the configured projects. */
export function withDiscoveredProjects(config: AiosConfig, options: DiscoverOptions): AiosConfig {
  const discovered = discoverCursorProjects(config, options);
  return discovered.length ? { ...config, projects: [...config.projects, ...discovered] } : config;
}
