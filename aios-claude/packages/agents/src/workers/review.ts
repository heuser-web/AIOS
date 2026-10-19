import { isSecretPath } from '@aios/portfolio';
import type { DiffResult } from '../tools';

export interface Finding {
  severity: 'critical' | 'warn' | 'info';
  title: string;
  detail: string;
  files: string[];
}

const SECRET_LINE = [
  /sk-ant-[A-Za-z0-9_-]{8,}/,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /mongodb(?:\+srv)?:\/\/[^\s:@/]+:[^\s@/]+@/,
  /\b(?:api[_-]?key|secret|password|token)\b\s*[:=]\s*['"][^'"\s]{12,}['"]/i,
];

/** Added lines per file from a unified diff. */
export function addedLines(patch: string): Map<string, string[]> {
  const files = new Map<string, string[]>();
  let current: string | null = null;
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++ ')) {
      const path = line.slice(4).replace(/^b\//, '');
      current = path === '/dev/null' ? null : path;
      if (current && !files.has(current)) files.set(current, []);
      continue;
    }
    if (current && line.startsWith('+') && !line.startsWith('+++')) files.get(current)?.push(line.slice(1));
  }
  return files;
}

const isTestPath = (path: string) => /(?:^|\/)(?:tests?|__tests__|e2e|scripts)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path);

/** Deterministic review checks: things a human reviewer would want flagged before a commit. */
export function reviewFindings(input: DiffResult): Finding[] {
  const findings: Finding[] = [];
  const added = addedLines(input.diff.patch);
  const secretFiles: string[] = [];
  const conflictFiles: string[] = [];
  const debugFiles: string[] = [];
  let todos = 0;
  const todoFiles: string[] = [];
  for (const [file, lines] of added) {
    if (lines.some((l) => SECRET_LINE.some((p) => p.test(l)))) secretFiles.push(file);
    if (lines.some((l) => /^(?:<{7}|>{7})(?: |$)/.test(l))) conflictFiles.push(file);
    if (!isTestPath(file) && /\.[cm]?[jt]sx?$/.test(file) && lines.some((l) => /\bconsole\.log\(|\bdebugger;/.test(l))) debugFiles.push(file);
    const t = lines.filter((l) => /\b(?:TODO|FIXME|HACK|XXX)\b/.test(l)).length;
    if (t) {
      todos += t;
      todoFiles.push(file);
    }
  }
  if (secretFiles.length) findings.push({ severity: 'critical', title: 'Possible credential in added lines', detail: 'A string shaped like an API key, token or connection string was added. Move it to an untracked .env before committing.', files: secretFiles });
  const trackedEnv = input.diff.numstat.map((n) => n.path).filter((p) => isSecretPath(p));
  if (trackedEnv.length) findings.push({ severity: 'critical', title: 'A real .env file is tracked', detail: 'Secrets files should never be committed; untrack them and add them to .gitignore.', files: trackedEnv });
  if (conflictFiles.length) findings.push({ severity: 'critical', title: 'Merge conflict markers', detail: 'Unresolved <<<<<<< / >>>>>>> markers were added.', files: conflictFiles });
  if (debugFiles.length) findings.push({ severity: 'warn', title: 'Debug output added', detail: 'console.log / debugger statements in application code.', files: debugFiles });
  const total = input.diff.numstat.reduce((sum, n) => sum + (n.added ?? 0) + (n.removed ?? 0), 0);
  const code = input.diff.numstat.filter((n) => !/(?:package-lock|pnpm-lock|yarn)\b|\.lock$|\/data\//.test(n.path));
  const codeLines = code.reduce((sum, n) => sum + (n.added ?? 0) + (n.removed ?? 0), 0);
  if (codeLines > 1200) findings.push({ severity: 'warn', title: 'Large change set', detail: `${codeLines.toLocaleString()} changed lines of code (${total.toLocaleString()} including lockfiles and data) — easier to review as several commits.`, files: [] });
  const biggest = [...code].sort((a, b) => (b.removed ?? 0) - (a.removed ?? 0))[0];
  if (biggest && (biggest.removed ?? 0) >= 300 && (biggest.removed ?? 0) > (biggest.added ?? 0) * 4) {
    findings.push({ severity: 'info', title: `Big removal in ${biggest.path}`, detail: `${biggest.removed} lines removed vs ${biggest.added} added — a refactor or an extraction; worth its own commit message.`, files: [biggest.path] });
  }
  const paths = new Set(input.diff.numstat.map((n) => n.path));
  const lock = [...paths].some((p) => /(?:^|\/)package-lock\.json$/.test(p));
  const manifest = [...paths].some((p) => /(?:^|\/)package\.json$/.test(p));
  if (lock && !manifest) findings.push({ severity: 'info', title: 'Lockfile changed without package.json', detail: 'Usually an npm install drift; confirm it is intended.', files: [] });
  const data = input.diff.numstat.filter((n) => /\/data\/.*\.json$/.test(n.path) && (n.added ?? 0) + (n.removed ?? 0) > 200);
  if (data.length) findings.push({ severity: 'info', title: 'Generated data churn', detail: 'Large JSON data diffs — commit separately from code so reviews stay readable.', files: data.map((d) => d.path) });
  if (todos) findings.push({ severity: 'info', title: `${todos} TODO/FIXME added`, detail: 'New markers for unfinished work.', files: todoFiles });
  const media = input.untracked.filter((u) => u.media);
  if (media.length >= 3) findings.push({ severity: 'warn', title: `${media.length} untracked media files`, detail: 'Screenshots and exports tend to bloat a repo; add them to .gitignore or commit them deliberately.', files: media.map((m) => m.path).slice(0, 20) });
  const tooling = input.untracked.filter((u) => /^(?:\.agents|\.codex|\.roo|\.claude|\.cursor)\/?$|^\.roomodes$/.test(u.path));
  if (tooling.length) findings.push({ severity: 'info', title: 'Agent tooling folders untracked', detail: 'Decide whether these belong in the repository or in .gitignore.', files: tooling.map((t) => t.path) });
  const order = { critical: 0, warn: 1, info: 2 } as const;
  return findings.sort((a, b) => order[a.severity] - order[b.severity]);
}

export type Area = 'config' | 'server' | 'data' | 'client' | 'tests' | 'scripts' | 'docs' | 'tooling' | 'media' | 'secret' | 'other';

export function areaOf(path: string): Area {
  if (isSecretPath(path)) return 'secret';
  if (/\.(?:png|jpe?g|gif|webp|avif|mp4|mov|webm|pdf|zip|psd|heic)$/i.test(path)) return 'media';
  if (/^(?:\.agents|\.codex|\.roo|\.claude|\.cursor|\.vscode|\.idea)(?:\/|$)|^\.roomodes$|^(?:AGENTS|CLAUDE)\.md$|(?:^|\/)skills-lock\.json$|^skill-observations\//.test(path)) return 'tooling';
  if (/(?:^|\/)(?:tests?|__tests__|e2e)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)) return 'tests';
  if (/^(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|tsconfig[^/]*\.json|[^/]+\.config\.[cm]?[jt]s|\.env\.(?:example|sample|template)|\.gitignore|Modelfile|render\.yaml|vercel\.json|Dockerfile|railway\.json)$/.test(path)) return 'config';
  if (/(?:^|\/)data\//.test(path)) return 'data';
  if (/^scripts\//.test(path)) return 'scripts';
  if (/^docs\/|\.mdx?$/.test(path)) return 'docs';
  if (/^(?:server|api|backend)\//.test(path)) return 'server';
  if (/^(?:src|app|components|lib|pages|public|frontend|hooks|styles)\//.test(path)) return 'client';
  return 'other';
}

const ORDER: Area[] = ['config', 'server', 'data', 'client', 'tests', 'scripts', 'docs', 'other'];

export interface CommitGroup {
  area: Area;
  files: Array<{ path: string; kind: string }>;
  command: string;
  message: string;
}

export function shellQuote(path: string): string {
  return /^[\w./@+-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`;
}

/** Groups uncommitted files into reviewable commits with explicit-path staging (never `git add -A`). */
export function planCommits(files: Array<{ path: string; kind: string }>): { groups: CommitGroup[]; flagged: Array<{ area: Area; paths: string[]; reason: string }> } {
  const buckets = new Map<Area, Array<{ path: string; kind: string }>>();
  for (const file of files) {
    const area = areaOf(file.path);
    const list = buckets.get(area) ?? [];
    list.push(file);
    buckets.set(area, list);
  }
  const groups: CommitGroup[] = [];
  for (const area of ORDER) {
    const list = buckets.get(area);
    if (!list?.length) continue;
    const added = list.filter((f) => f.kind === 'untracked' || f.kind === 'added').length;
    const changed = list.length - added;
    const names = list.map((f) => f.path.replace(/\/$/, '').split('/').pop() ?? f.path);
    const what = list.length <= 2 ? names.join(' and ') : added && changed ? `${added} new and ${changed} changed files` : `${list.length} files`;
    const verb = added === list.length ? 'add' : 'update';
    groups.push({
      area,
      files: list,
      command: `git add -- ${list.map((f) => shellQuote(f.path)).join(' ')}`,
      message: `${area}: ${verb} ${what}`,
    });
  }
  const flagged: Array<{ area: Area; paths: string[]; reason: string }> = [];
  const secret = buckets.get('secret');
  if (secret?.length) flagged.push({ area: 'secret', paths: secret.map((f) => f.path), reason: 'Secrets — never stage these' });
  const tooling = buckets.get('tooling');
  if (tooling?.length) flagged.push({ area: 'tooling', paths: tooling.map((f) => f.path), reason: 'Agent tooling — decide: repository or .gitignore' });
  const media = buckets.get('media');
  if (media?.length) flagged.push({ area: 'media', paths: media.map((f) => f.path), reason: 'Media — commit deliberately or ignore' });
  return { groups, flagged };
}
