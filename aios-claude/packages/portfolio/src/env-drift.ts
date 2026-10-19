import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { unifiedDiff } from './diff';
import { resolveInside } from './paths';

export interface EnvReference {
  key: string;
  /** Path relative to the project root. */
  file: string;
  line: number;
  snippet: string;
  defaultValue?: string;
}

export type EnvKeyCategory = 'secret' | 'config' | 'platform' | 'tooling';

export interface MissingEnvKey {
  key: string;
  category: Exclude<EnvKeyCategory, 'platform'>;
  refs: EnvReference[];
  hint?: string;
  defaultValue?: string;
}

export interface EnvDriftReport {
  template: string;
  templateExists: boolean;
  documented: string[];
  referenced: number;
  filesScanned: number;
  missing: MissingEnvKey[];
  platform: string[];
  unused: string[];
}

const SKIP_DIRS = new Set(['node_modules', '.next', '.git', 'dist', 'build', 'out', 'coverage', '.turbo', '.vercel', 'playwright-report', 'test-results', '.playwright-mcp', '__snapshots__', '.venv', 'vendor']);
const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const PLATFORM_KEYS: RegExp[] = [
  /^NODE_ENV$/, /^NEXT_PHASE$/, /^NEXT_RUNTIME$/, /^(?:NEXT_PUBLIC_)?VERCEL(?:_|$)/, /^(?:NEXT_PUBLIC_)?RENDER(?:_|$)/,
  /^(?:NEXT_PUBLIC_)?NETLIFY/, /^RAILWAY_/, /^GITHUB_/, /^CI$/, /^PORT$/, /^HOSTNAME$/, /^HOME$/, /^PATH$/, /^PWD$/, /^TZ$/,
  /^npm_/i, /^__NEXT/, /^MODE$/, /^DEV$/, /^PROD$/, /^SSR$/,
];
const TOOLING_PATH = /(?:^|\/)(?:scripts|e2e|tests?|__tests__)\/|\.config\.[cm]?[jt]s$|playwright/;
const SECRET_KEY = /(?:KEY|SECRET|TOKEN|PASSWORD|PASS|PRIVATE|DSN)(?:_|$)/;

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineAt(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] as number) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Finds env reads: process.env.X, process.env['X'], aliases (`const env = process.env`), destructuring, import.meta.env.X. */
export function extractEnvReferences(source: string, file: string): EnvReference[] {
  const starts = lineStarts(source);
  const lines = source.split('\n');
  const refs: EnvReference[] = [];
  const seen = new Set<string>();
  const push = (key: string, offset: number) => {
    const line = lineAt(starts, offset);
    const id = `${key}:${line}`;
    if (seen.has(id)) return;
    seen.add(id);
    const snippet = (lines[line - 1] ?? '').trim().slice(0, 160);
    const fallback = new RegExp(`${escapeRegExp(key)}\\s*\\?\\?\\s*(['"\`])([^'"\`]{1,80})\\1`).exec(snippet);
    refs.push({ key, file, line, snippet, ...(fallback?.[2] ? { defaultValue: fallback[2] } : {}) });
  };
  const scan = (pattern: RegExp, group: number) => {
    for (const match of source.matchAll(pattern)) push(match[group] as string, match.index ?? 0);
  };
  scan(/process\.env\.([A-Z][A-Z0-9_]*)/g, 1);
  scan(/process\.env\[\s*(['"`])([A-Z][A-Z0-9_]*)\1\s*\]/g, 2);
  scan(/import\.meta\.env\.([A-Z][A-Z0-9_]*)/g, 1);
  for (const alias of source.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*process\.env\b(?![.[])/g)) {
    const name = escapeRegExp(alias[1] as string);
    scan(new RegExp(`(?<![\\w$.])${name}\\.([A-Z][A-Z0-9_]*)`, 'g'), 1);
    scan(new RegExp(`(?<![\\w$.])${name}\\[\\s*(['"\`])([A-Z][A-Z0-9_]*)\\1\\s*\\]`, 'g'), 2);
  }
  for (const destructure of source.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*process\.env\b/g)) {
    const body = destructure[1] as string;
    const base = (destructure.index ?? 0) + destructure[0].indexOf(body);
    for (const part of body.matchAll(/([A-Z][A-Z0-9_]*)\s*(?=[:=,]|$)/g)) push(part[1] as string, base + (part.index ?? 0));
  }
  return refs;
}

/** Keys a template documents, including commented-out examples (`# KEY=`). */
export function parseEnvTemplateKeys(text: string): string[] {
  const keys = new Set<string>();
  for (const line of text.split('\n')) {
    const match = /^\s*#?\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (match?.[1]) keys.add(match[1]);
  }
  return [...keys];
}

function categorize(key: string, refs: EnvReference[]): EnvKeyCategory {
  if (PLATFORM_KEYS.some((pattern) => pattern.test(key))) return 'platform';
  if (refs.every((ref) => TOOLING_PATH.test(ref.file))) return 'tooling';
  return SECRET_KEY.test(key) ? 'secret' : 'config';
}

/** The sentence in a nearby comment that explains the key, if the code documents it. */
function commentHint(source: string, key: string): string | undefined {
  const lines = source.split('\n');
  const blocks: string[] = [];
  let current = '';
  for (const line of lines) {
    const comment = /^\s*(?:\/\/+|\/\*+|\*(?!\/))\s?(.*)$/.exec(line);
    if (!comment) {
      if (current) blocks.push(current);
      current = '';
      continue;
    }
    const text = (comment[1] ?? '').replace(/\*\/\s*$/, '').trim();
    // Blank lines, markdown headings and list items start a new sentence.
    const bullet = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(text);
    if (!text || text.startsWith('#')) current += '\n';
    else if (bullet) current += `\n${bullet[1] ?? ''}`;
    else current += ` ${text}`;
  }
  if (current) blocks.push(current);
  const candidates: string[] = [];
  for (const block of blocks) {
    if (!block.includes(key)) continue;
    for (const sentence of block.split(/(?<=[.!?])\s+|\n/)) {
      if (sentence.includes(key)) candidates.push(sentence.replace(/`/g, '').replace(/\s+/g, ' ').trim());
    }
  }
  candidates.sort((a, b) => a.length - b.length);
  const best = candidates[0];
  if (!best) return undefined;
  return best.length > 150 ? `${best.slice(0, 149).trimEnd()}…` : best;
}

function walk(dir: string, out: string[], limit: number): void {
  if (out.length >= limit) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= limit) return;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) walk(join(dir, entry.name), out, limit);
    } else if (entry.isFile() && CODE_FILE.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(join(dir, entry.name));
    }
  }
}

/** Compares the env keys a project's code reads with what its template documents. Read-only. */
export function analyzeEnvDrift(root: string, templateRel: string, scanDirs: readonly string[]): EnvDriftReport {
  const templatePath = resolveInside(root, templateRel);
  const templateExists = existsSync(templatePath);
  const templateText = templateExists ? readFileSync(templatePath, 'utf8') : '';
  const documented = parseEnvTemplateKeys(templateText);
  const files: string[] = [];
  for (const rel of scanDirs) {
    const target = resolveInside(root, rel);
    if (!existsSync(target)) continue;
    if (statSync(target).isFile()) files.push(target);
    else walk(target, files, 5_000);
  }
  const byKey = new Map<string, EnvReference[]>();
  const sources = new Map<string, string>();
  for (const abs of files) {
    let source: string;
    try {
      if (statSync(abs).size > 400_000) continue;
      source = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const rel = relative(root, abs);
    sources.set(rel, source);
    for (const ref of extractEnvReferences(source, rel)) {
      const list = byKey.get(ref.key) ?? [];
      list.push(ref);
      byKey.set(ref.key, list);
    }
  }
  const documentedSet = new Set(documented);
  const missing: MissingEnvKey[] = [];
  const platform: string[] = [];
  for (const [key, refs] of [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const category = categorize(key, refs);
    if (category === 'platform') {
      platform.push(key);
      continue;
    }
    if (documentedSet.has(key)) continue;
    refs.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
    let hint: string | undefined;
    for (const ref of refs) {
      hint = commentHint(sources.get(ref.file) ?? '', key);
      if (hint) break;
    }
    const defaultValue = refs.find((ref) => ref.defaultValue)?.defaultValue;
    missing.push({ key, category, refs, ...(hint ? { hint } : {}), ...(defaultValue ? { defaultValue } : {}) });
  }
  // Keys read by the same file stay together in the patch (they usually configure one feature).
  const tooling = (m: MissingEnvKey) => (m.category === 'tooling' ? 1 : 0);
  missing.sort((a, b) => tooling(a) - tooling(b) || (a.refs[0]?.file ?? '').localeCompare(b.refs[0]?.file ?? '') || (a.refs[0]?.line ?? 0) - (b.refs[0]?.line ?? 0));
  return {
    template: templateRel,
    templateExists,
    documented,
    referenced: byKey.size,
    filesScanned: files.length,
    missing,
    platform,
    unused: documented.filter((key) => !byKey.has(key)),
  };
}

/**
 * Builds the template patch: one documented block per missing key, each citing the
 * line that reads it. Tooling-only keys are left out. Returns the new text and a
 * git-applicable diff (paths relative to the repository root).
 */
export function buildEnvTemplatePatch(
  root: string,
  report: EnvDriftReport,
  options: { repoRelativeTemplate: string; date?: string },
): { newText: string; patch: string; keys: string[] } | null {
  const keys = report.missing.filter((m) => m.category !== 'tooling');
  if (keys.length === 0) return null;
  const templatePath = resolveInside(root, report.template);
  const oldText = report.templateExists ? readFileSync(templatePath, 'utf8') : '';
  // Cite code relative to the template's own folder (frontend/.env… → lib/crm/…).
  const templateDir = report.template.includes('/') ? `${report.template.slice(0, report.template.lastIndexOf('/'))}/` : '';
  const cite = (file: string) => (templateDir && file.startsWith(templateDir) ? file.slice(templateDir.length) : file);
  const block: string[] = [
    `# --- Read by the code, missing from this template (AIOS env-drift check${options.date ? `, ${options.date}` : ''}) ---`,
  ];
  for (const item of keys) {
    const ref = item.refs[0];
    block.push('');
    if (item.hint) block.push(`# ${item.hint}`);
    if (ref) block.push(`# Read at ${cite(ref.file)}:${ref.line}${item.refs.length > 1 ? ` (+${item.refs.length - 1} more)` : ''}.`);
    block.push(item.defaultValue && item.category !== 'secret' ? `# ${item.key}=${item.defaultValue}` : `${item.key}=`);
  }
  const base = oldText === '' || oldText.endsWith('\n') ? oldText : `${oldText}\n`;
  const newText = base === '' ? `${block.join('\n')}\n` : `${base}\n${block.join('\n')}\n`;
  const patch = unifiedDiff(oldText, newText, options.repoRelativeTemplate);
  return { newText, patch, keys: keys.map((k) => k.key) };
}
