import { runCommand } from './exec';
import type { GitCounts, GitFileKind, GitSnapshot } from './schemas';

export interface ParsedStatus {
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  detached: boolean;
  files: Array<{ path: string; origPath?: string; kind: GitFileKind; staged: boolean; xy: string }>;
}

export function emptyCounts(): GitCounts {
  return { modified: 0, added: 0, deleted: 0, renamed: 0, copied: 0, untracked: 0, conflicted: 0, typechange: 0 };
}

function kindOf(xy: string): GitFileKind {
  const [x = ' ', y = ' '] = xy;
  if (xy === '??') return 'untracked';
  if (x === 'U' || y === 'U' || xy === 'AA' || xy === 'DD') return 'conflicted';
  if (x === 'R' || y === 'R') return 'renamed';
  if (x === 'C' || y === 'C') return 'copied';
  if (x === 'A' || y === 'A') return 'added';
  if (x === 'D' || y === 'D') return 'deleted';
  if (x === 'T' || y === 'T') return 'typechange';
  return 'modified';
}

/** Parses `git status --porcelain=v1 -b -z`. */
export function parsePorcelainZ(output: string): ParsedStatus {
  const fields = output.split('\0');
  const status: ParsedStatus = { branch: null, upstream: null, ahead: 0, behind: 0, detached: false, files: [] };
  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i] ?? '';
    if (!field) continue;
    if (field.startsWith('## ')) {
      const header = field.slice(3);
      if (header.startsWith('HEAD (no branch)')) {
        status.detached = true;
        continue;
      }
      const noCommits = /^(?:No commits yet on|Initial commit on) (.+)$/.exec(header);
      if (noCommits) {
        status.branch = noCommits[1] ?? null;
        continue;
      }
      const match = /^(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/.exec(header);
      status.branch = match?.[1] ?? header;
      status.upstream = match?.[2] ?? null;
      const tracking = match?.[3] ?? '';
      status.ahead = Number(/ahead (\d+)/.exec(tracking)?.[1] ?? 0);
      status.behind = Number(/behind (\d+)/.exec(tracking)?.[1] ?? 0);
      continue;
    }
    const xy = field.slice(0, 2);
    const path = field.slice(3);
    const kind = kindOf(xy);
    const entry: ParsedStatus['files'][number] = { path, kind, staged: xy[0] !== ' ' && xy[0] !== '?', xy };
    if (kind === 'renamed' || kind === 'copied') {
      entry.origPath = fields[i + 1] ?? undefined;
      i += 1;
    }
    status.files.push(entry);
  }
  return status;
}

export function sanitizeRemote(url: string): string {
  return url.replace(/^(https?:\/\/)[^@/\s]+@/, '$1');
}

const LOG_FORMAT = '%H%x1f%h%x1f%an%x1f%aI%x1f%s';

export async function gitSnapshot(root: string, allowedRoots: readonly string[], signal?: AbortSignal): Promise<GitSnapshot> {
  const opts = { cwd: root, allowedRoots, timeoutMs: 8_000, ...(signal ? { signal } : {}) };
  const status = await runCommand('git', ['--no-optional-locks', 'status', '--porcelain=v1', '-b', '-z'], opts).catch(() => null);
  if (!status || status.code !== 0) {
    return {
      isRepo: false, branch: null, upstream: null, ahead: 0, behind: 0, dirty: 0, counts: emptyCounts(),
      files: [], lastCommit: null, commits30d: 0, remote: null,
    };
  }
  const parsed = parsePorcelainZ(status.stdout);
  const [log, count, remotes, week, authors, gap] = await Promise.all([
    runCommand('git', ['--no-optional-locks', 'log', '-1', `--format=${LOG_FORMAT}`], opts).catch(() => null),
    runCommand('git', ['--no-optional-locks', 'rev-list', '--count', '--since=30.days', 'HEAD'], opts).catch(() => null),
    runCommand('git', ['remote', '-v'], opts).catch(() => null),
    runCommand('git', ['--no-optional-locks', 'rev-list', '--count', '--since=7.days', 'HEAD'], opts).catch(() => null),
    runCommand('git', ['--no-optional-locks', 'log', '--since=7.days', '--format=%an', 'HEAD'], opts).catch(() => null),
    defaultBranchGap(parsed.detached ? null : parsed.branch, opts),
  ]);
  const counts = emptyCounts();
  for (const file of parsed.files) counts[file.kind] += 1;
  const [hash, short, author, date, subject] = (log?.code === 0 ? log.stdout.trim() : '').split('\x1f');
  const remoteLine = remotes?.code === 0 ? remotes.stdout.split('\n').find((line) => line.endsWith('(fetch)')) : undefined;
  const remoteUrl = remoteLine?.split(/\s+/)[1];
  return {
    isRepo: true,
    branch: parsed.detached ? 'HEAD (detached)' : parsed.branch,
    upstream: parsed.upstream,
    ahead: parsed.ahead,
    behind: parsed.behind,
    dirty: parsed.files.length,
    counts,
    files: parsed.files.slice(0, 400).map(({ path, kind, staged }) => ({ path, kind, staged })),
    lastCommit: hash && short && date ? { hash, short, author: author ?? '', date, subject: subject ?? '' } : null,
    commits30d: count?.code === 0 ? Number(count.stdout.trim()) || 0 : 0,
    remote: remoteUrl ? sanitizeRemote(remoteUrl) : null,
    commits7d: week?.code === 0 ? Number(week.stdout.trim()) || 0 : 0,
    mainGap: gap,
    authors7d: authors?.code === 0 ? countAuthors(authors.stdout) : [],
  };
}

/** `git log --format=%an` output → authors by commit count, most first. */
export function countAuthors(output: string): Array<{ name: string; commits: number }> {
  const counts = new Map<string, number>();
  for (const line of output.split('\n')) {
    const name = line.trim();
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].map(([name, commits]) => ({ name, commits })).sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name));
}

/**
 * Commits on the checked-out branch that the default branch lacks, and the reverse. The
 * default branch is the first of main / master that exists locally. "CRM is 40 commits
 * ahead of main" is the number that says production is running old code.
 */
async function defaultBranchGap(
  branch: string | null,
  opts: { cwd: string; allowedRoots: readonly string[]; timeoutMs: number; signal?: AbortSignal },
): Promise<{ base: string; ahead: number; behind: number } | null> {
  if (!branch) return null;
  for (const base of ['main', 'master']) {
    if (branch === base) return null;
    const exists = await runCommand('git', ['--no-optional-locks', 'rev-parse', '--verify', '--quiet', `refs/heads/${base}`], opts).catch(() => null);
    if (exists?.code !== 0) continue;
    const counts = await runCommand('git', ['--no-optional-locks', 'rev-list', '--left-right', '--count', `${base}...HEAD`], opts).catch(() => null);
    if (counts?.code !== 0) return null;
    const [behind, ahead] = counts.stdout.trim().split(/\s+/).map(Number);
    return { base, ahead: ahead ?? 0, behind: behind ?? 0 };
  }
  return null;
}

export interface NumstatEntry {
  path: string;
  added: number | null;
  removed: number | null;
}

export function parseNumstat(output: string): NumstatEntry[] {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [added = '-', removed = '-', ...rest] = line.split('\t');
      return { path: rest.join('\t'), added: added === '-' ? null : Number(added), removed: removed === '-' ? null : Number(removed) };
    });
}

export interface WorkingDiff {
  numstat: NumstatEntry[];
  patch: string;
  truncated: boolean;
}

/** Tracked changes (staged + unstaged) against HEAD. Read-only. */
export async function gitWorkingDiff(root: string, allowedRoots: readonly string[], maxBytes = 400_000, signal?: AbortSignal): Promise<WorkingDiff> {
  const opts = { cwd: root, allowedRoots, timeoutMs: 15_000, maxBytes, ...(signal ? { signal } : {}) };
  const [numstat, patch] = await Promise.all([
    runCommand('git', ['--no-optional-locks', 'diff', '--no-color', '--no-ext-diff', '--numstat', 'HEAD'], opts),
    runCommand('git', ['--no-optional-locks', 'diff', '--no-color', '--no-ext-diff', '--unified=3', 'HEAD'], opts),
  ]);
  return { numstat: numstat.code === 0 ? parseNumstat(numstat.stdout) : [], patch: patch.code === 0 ? patch.stdout : '', truncated: patch.truncated };
}

/** `git apply --check`: proves a patch applies without touching the working tree. */
export async function gitApplyCheck(root: string, allowedRoots: readonly string[], patchFile: string, signal?: AbortSignal) {
  const result = await runCommand('git', ['apply', '--check', '--verbose', patchFile], { cwd: root, allowedRoots, timeoutMs: 10_000, ...(signal ? { signal } : {}) });
  return { ok: result.code === 0, output: `${result.stdout}${result.stderr}`.trim() };
}

/** `git apply`: writes the patch into the working tree (approval-gated by the caller). */
export async function gitApply(root: string, allowedRoots: readonly string[], patchFile: string, signal?: AbortSignal) {
  const result = await runCommand('git', ['apply', '--verbose', patchFile], { cwd: root, allowedRoots, timeoutMs: 10_000, ...(signal ? { signal } : {}) });
  return { ok: result.code === 0, output: `${result.stdout}${result.stderr}`.trim() };
}
