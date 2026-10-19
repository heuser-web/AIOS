import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CursorWorkspace {
  /** Absolute folder path, decoded from the workspace's file:// URI. */
  path: string;
  /** When Cursor last wrote this workspace's state (it does so while the folder is open). */
  lastOpenedAt: number | null;
}

/** Cursor's VS Code-style user directory for this OS. */
export function cursorUserDir(home = homedir(), os = platform()): string {
  if (os === 'darwin') return join(home, 'Library', 'Application Support', 'Cursor', 'User');
  if (os === 'win32') return join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'Cursor', 'User');
  return join(home, '.config', 'Cursor', 'User');
}

function mtime(path: string): number | null {
  try {
    return Math.round(statSync(path).mtimeMs);
  } catch {
    return null;
  }
}

/**
 * Folders Cursor has opened, from workspaceStorage/<hash>/workspace.json.
 * Reads only those small JSON files and file times; Cursor's state databases
 * are never opened. Multi-root .code-workspace entries are skipped.
 */
export function listCursorWorkspaces(userDir = cursorUserDir()): CursorWorkspace[] {
  const storage = join(userDir, 'workspaceStorage');
  if (!existsSync(storage)) return [];
  const byPath = new Map<string, CursorWorkspace>();
  let entries: string[];
  try {
    entries = readdirSync(storage);
  } catch {
    return [];
  }
  for (const entry of entries) {
    const dir = join(storage, entry);
    let folder: unknown;
    try {
      folder = (JSON.parse(readFileSync(join(dir, 'workspace.json'), 'utf8')) as { folder?: unknown }).folder;
    } catch {
      continue;
    }
    if (typeof folder !== 'string' || !folder.startsWith('file://')) continue;
    let path: string;
    try {
      path = fileURLToPath(folder).replace(/[\\/]+$/, '');
    } catch {
      continue;
    }
    const lastOpenedAt = mtime(join(dir, 'state.vscdb')) ?? mtime(dir);
    const seen = byPath.get(path);
    if (!seen || (lastOpenedAt ?? 0) > (seen.lastOpenedAt ?? 0)) byPath.set(path, { path, lastOpenedAt });
  }
  return [...byPath.values()].sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0));
}

/** Cursor keeps per-folder state under ~/.cursor/projects/<path, runs of non-alphanumerics → '-', no leading '-'>. */
export function encodeCursorProjectDir(absPath: string): string {
  return absPath.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * Counts Cursor agent chats kept for a folder from directory names and times
 * only; transcripts are never opened.
 */
export function cursorAgentStats(absPath: string, cursorHome = join(homedir(), '.cursor')): { sessions: number; lastSessionAt: number | null } {
  const dir = join(cursorHome, 'projects', encodeCursorProjectDir(absPath), 'agent-transcripts');
  if (!existsSync(dir)) return { sessions: 0, lastSessionAt: null };
  let sessions = 0;
  let last: number | null = null;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.name.endsWith('.jsonl')) continue;
      sessions += 1;
      const at = mtime(join(dir, entry.name));
      if (at !== null && (last === null || at > last)) last = at;
    }
  } catch {
    return { sessions: 0, lastSessionAt: null };
  }
  return { sessions, lastSessionAt: last };
}
