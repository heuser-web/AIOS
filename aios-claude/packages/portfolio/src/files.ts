import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { resolveInside } from './paths';

/** Secrets are never read: real .env files, keys, certificates. Templates are fine. */
export function isSecretPath(relPath: string): boolean {
  const name = basename(relPath).toLowerCase();
  if (/^\.env(?:\..+)?$/.test(name) && !/\.(?:example|sample|template)$/.test(name)) return true;
  if (/\.(?:pem|key|p12|pfx|keystore|jks)$/.test(name)) return true;
  if (/(?:^|\/)\.ssh\//.test(relPath) || /^id_(?:rsa|ed25519|ecdsa)/.test(name)) return true;
  return false;
}

/** Reads a text file inside a project root (no escapes, no secrets, size-capped). */
export function readProjectText(root: string, relPath: string, maxBytes = 250_000): { text: string; path: string; mtimeMs: number } | null {
  if (isSecretPath(relPath)) return null;
  let abs: string;
  try {
    abs = resolveInside(root, relPath);
  } catch {
    return null;
  }
  if (!existsSync(abs)) return null;
  try {
    const stat = statSync(abs);
    if (!stat.isFile()) return null;
    const text = readFileSync(abs, 'utf8');
    return { text: text.length > maxBytes ? text.slice(0, maxBytes) : text, path: abs, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}
