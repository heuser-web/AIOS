import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Reads a JSON file, or returns `fallback` when it is missing or unreadable (a corrupt file never stops a boot). */
export function readJsonFile<T>(file: string | null, fallback: T): T {
  if (!file || !existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** Writes JSON atomically (temp file + rename), so a crash mid-write never leaves half a file. */
export function writeJsonFile(file: string | null, value: unknown): void {
  if (!file) return;
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(value), 'utf8');
  renameSync(temp, file);
}
