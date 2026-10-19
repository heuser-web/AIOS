import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { AuditEntry } from './types';
import { redactSecrets } from './redact';

/** Append-only audit trail: a JSONL file on disk plus a ring buffer for the HUD. */
export class AuditLog {
  private readonly recent: AuditEntry[] = [];

  constructor(private readonly filePath: string | null, private readonly keep = 300) {
    if (filePath) mkdirSync(dirname(filePath), { recursive: true });
  }

  append(entry: AuditEntry): void {
    const clean: AuditEntry = {
      ...entry,
      ...(entry.detail !== undefined ? { detail: redactSecrets(entry.detail) } : {}),
      ...(entry.argsPreview !== undefined ? { argsPreview: redactSecrets(entry.argsPreview) } : {}),
    };
    this.recent.push(clean);
    if (this.recent.length > this.keep) this.recent.splice(0, this.recent.length - this.keep);
    if (this.filePath) {
      try {
        appendFileSync(this.filePath, `${JSON.stringify(clean)}\n`, 'utf8');
      } catch {
        // The in-memory trail still holds the entry; a full disk must not crash a task.
      }
    }
  }

  tail(limit = 50): AuditEntry[] {
    return this.recent.slice(-limit).reverse();
  }
}
