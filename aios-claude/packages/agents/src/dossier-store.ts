import { readJsonFile, writeJsonFile } from './json-file';

/**
 * Owner-approved updates to a dossier's "state" paragraph. The dossiers in dossiers.ts were
 * hand-written on one day; a refresh drafts a new state from live data, and only an
 * authorized draft lands here, so the model never rewrites its own facts unreviewed.
 */
export interface DossierOverride {
  state: string;
  updatedAt: number;
  /** Who authorized it (team member id), or null on a single-owner AIOS. */
  by: string | null;
}

export class DossierStore {
  private items: Record<string, DossierOverride>;

  constructor(private readonly file: string | null = null) {
    const data = readJsonFile<unknown>(file, {});
    this.items = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, DossierOverride>) : {};
  }

  all(): Record<string, DossierOverride> {
    return { ...this.items };
  }

  get(id: string): DossierOverride | null {
    return this.items[id] ? { ...this.items[id] } : null;
  }

  set(id: string, state: string, by: string | null, at = Date.now()): DossierOverride {
    const item = { state, updatedAt: at, by };
    this.items = { ...this.items, [id]: item };
    writeJsonFile(this.file, this.items);
    return { ...item };
  }
}
