import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Claude Code stores each project's sessions under ~/.claude/projects/<path with non-alphanumerics → '-'>. */
export function encodeClaudeProjectDir(absPath: string): string {
  return absPath.replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * Counts retained Claude Code sessions for a project from file names and mtimes only;
 * transcripts are never opened.
 */
export function claudeSessionStats(absPath: string, claudeHome = join(homedir(), '.claude')): { sessions: number; lastSessionAt: number | null } {
  const dir = join(claudeHome, 'projects', encodeClaudeProjectDir(absPath));
  if (!existsSync(dir)) return { sessions: 0, lastSessionAt: null };
  let sessions = 0;
  let last: number | null = null;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
      sessions += 1;
      const mtime = statSync(join(dir, entry.name)).mtimeMs;
      if (last === null || mtime > last) last = mtime;
    }
  } catch {
    return { sessions: 0, lastSessionAt: null };
  }
  return { sessions, lastSessionAt: last === null ? null : Math.round(last) };
}

/**
 * How actively a project is being worked on: retained sessions, commits in the
 * last 30 days, and how recently anything happened.
 */
export function activityScore(input: { sessions: number; commits30d: number; lastTouchedAt: number | null }, now = Date.now()): number {
  const ageDays = input.lastTouchedAt === null ? Infinity : (now - input.lastTouchedAt) / 86_400_000;
  const recency = ageDays <= 3 ? 12 : ageDays <= 7 ? 7 : ageDays <= 14 ? 3 : ageDays <= 30 ? 1 : 0;
  return Math.round((input.sessions * 3 + Math.min(input.commits30d, 40) * 2 + recency) * 10) / 10;
}
