import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface OutboxItem {
  id: string;
  project: string;
  kind: 'patch' | 'note';
  title: string;
  file: string;
  /** Repo-relative paths a patch touches. */
  targets: string[];
  createdAt: number;
  applied: boolean;
  appliedAt?: number;
}

/**
 * AIOS's sandbox for drafted work. Writing here is SCOPED: reversible, and
 * nothing in your repositories changes until a patch is explicitly applied.
 */
export class Outbox {
  private readonly indexFile: string;
  private items: OutboxItem[] = [];

  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
    this.indexFile = join(dir, 'index.json');
    if (existsSync(this.indexFile)) {
      try {
        const parsed = JSON.parse(readFileSync(this.indexFile, 'utf8')) as { items?: OutboxItem[] };
        this.items = Array.isArray(parsed.items) ? parsed.items.filter((i) => typeof i?.id === 'string' && existsSync(i.file)) : [];
      } catch {
        this.items = [];
      }
    }
  }

  stage(input: { project: string; kind: OutboxItem['kind']; title: string; content: string; targets?: string[] }): OutboxItem {
    const id = `obx_${randomUUID().slice(0, 12)}`;
    const projectDir = join(this.dir, input.project);
    mkdirSync(projectDir, { recursive: true });
    const file = join(projectDir, `${id}.${input.kind === 'patch' ? 'patch' : 'md'}`);
    writeFileSync(file, input.content, 'utf8');
    const item: OutboxItem = { id, project: input.project, kind: input.kind, title: input.title, file, targets: input.targets ?? [], createdAt: Date.now(), applied: false };
    this.items.push(item);
    this.persist();
    return item;
  }

  get(id: string): OutboxItem | undefined {
    return this.items.find((item) => item.id === id);
  }

  latest(project: string, kind: OutboxItem['kind'] = 'patch', includeApplied = false): OutboxItem | undefined {
    return [...this.items].reverse().find((item) => item.project === project && item.kind === kind && (includeApplied || !item.applied));
  }

  list(limit = 20): OutboxItem[] {
    return [...this.items].reverse().slice(0, limit);
  }

  markApplied(id: string): void {
    const item = this.get(id);
    if (!item) return;
    item.applied = true;
    item.appliedAt = Date.now();
    this.persist();
  }

  read(id: string): string | null {
    const item = this.get(id);
    if (!item) return null;
    try {
      return readFileSync(item.file, 'utf8');
    } catch {
      return null;
    }
  }

  private persist(): void {
    const temp = `${this.indexFile}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify({ items: this.items.slice(-200) }, null, 2), 'utf8');
    renameSync(temp, this.indexFile);
  }
}
