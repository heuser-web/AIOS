import { randomUUID } from 'node:crypto';
import { localDate } from '@aios/portfolio';
import { similarity } from './due';
import { readJsonFile, writeJsonFile } from './json-file';

export { adviceFrom, contentTokens, parseDue, similarity, splitDue, spokenDue, tidyTask } from './due';

/**
 * Commitments: what a founder said they would do ("I'll call the Reno firm by Friday") and the
 * advice J.A.R.V.I.S. has already given ("merge the CRM branch into main"). Both are tracked so
 * the brief can open with what slipped, and so advice that keeps being ignored is escalated or
 * changed instead of repeated word for word.
 */

export type CommitmentKind = 'promise' | 'advice';
export type CommitmentStatus = 'open' | 'done' | 'dropped' | 'stale';

export interface Commitment {
  id: string;
  kind: CommitmentKind;
  /** "Call the Reno firm" — imperative, no due phrase. */
  text: string;
  /** The founder it belongs to (team member id), or null on a single-owner AIOS. */
  owner: string | null;
  createdAt: number;
  /** Local YYYY-MM-DD, or null when no date was given. */
  due: string | null;
  status: CommitmentStatus;
  closedAt: number | null;
  /** Promise: times it was restated. Advice: times it was given. */
  times: number;
  lastAt: number;
  /** Where it came from: a spoken/typed promise, or the worker whose answer gave the advice. */
  source: string;
}

/** Advice not repeated for this long is retired as stale (the situation moved on). */
export const ADVICE_STALE_MS = 14 * 86_400_000;

const MATCH_THRESHOLD = 0.5;

export class CommitmentStore {
  private items: Commitment[];

  constructor(private readonly file: string | null = null, private readonly clock: () => number = Date.now) {
    const data = readJsonFile<unknown>(file, []);
    this.items = Array.isArray(data) ? (data.filter((c) => c && typeof c === 'object' && typeof (c as Commitment).id === 'string') as Commitment[]) : [];
  }

  /** Newest first; `owner` keeps each founder's list their own (null-owner items belong to everyone). */
  list(filter: { owner?: string | null; status?: CommitmentStatus | 'any'; kind?: CommitmentKind } = {}): Commitment[] {
    const status = filter.status ?? 'open';
    return this.items
      .filter((c) => (status === 'any' || c.status === status) && (!filter.kind || c.kind === filter.kind))
      .filter((c) => filter.owner === undefined || c.owner === null || filter.owner === null || c.owner === filter.owner)
      .sort((a, b) => b.lastAt - a.lastAt)
      .map((c) => ({ ...c }));
  }

  get(id: string): Commitment | null {
    const found = this.items.find((c) => c.id === id);
    return found ? { ...found } : null;
  }

  /** A promise; restating an open one (same task) moves its date instead of adding a duplicate. */
  promise(input: { text: string; due: string | null; owner: string | null; source: string }): { item: Commitment; restated: boolean } {
    const now = this.clock();
    const existing = this.best(input.text, input.owner, 'promise');
    if (existing) {
      existing.times += 1;
      existing.lastAt = now;
      if (input.due) existing.due = input.due;
      this.save();
      return { item: { ...existing }, restated: true };
    }
    const item: Commitment = {
      id: `cmt_${randomUUID().slice(0, 12)}`, kind: 'promise', text: input.text, owner: input.owner, createdAt: now, due: input.due,
      status: 'open', closedAt: null, times: 1, lastAt: now, source: input.source,
    };
    this.items.push(item);
    this.save();
    return { item: { ...item }, restated: false };
  }

  /**
   * Advice given in an answer. The same advice again (by meaning, not exact words) counts up
   * instead of adding a row, so "given four times since October 26" is a fact AIOS can state.
   */
  advise(input: { text: string; owner: string | null; source: string }): { item: Commitment; repeated: boolean } {
    const now = this.clock();
    this.expire();
    const existing = this.best(input.text, input.owner, 'advice');
    if (existing) {
      // Once per conversation-hour: a follow-up answer restating the same step is not a new nag.
      if (now - existing.lastAt > 60 * 60_000) existing.times += 1;
      existing.lastAt = now;
      this.save();
      return { item: { ...existing }, repeated: existing.times > 1 };
    }
    const item: Commitment = {
      id: `adv_${randomUUID().slice(0, 12)}`, kind: 'advice', text: input.text, owner: input.owner, createdAt: now, due: null,
      status: 'open', closedAt: null, times: 1, lastAt: now, source: input.source,
    };
    this.items.push(item);
    this.prune();
    this.save();
    return { item: { ...item }, repeated: false };
  }

  /** The open item a spoken reference most likely means ("the Reno call"), or null. */
  match(query: string, owner: string | null, threshold = 0.34): Commitment | null {
    const scored = this.items
      .filter((c) => c.status === 'open' && (owner === null || c.owner === null || c.owner === owner))
      .map((c) => ({ c, score: similarity(query, c.text) }))
      .filter((s) => s.score >= threshold)
      .sort((a, b) => b.score - a.score || (a.c.kind === 'promise' ? -1 : 1));
    return scored[0] ? { ...scored[0].c } : null;
  }

  close(id: string, status: Exclude<CommitmentStatus, 'open'>): Commitment | null {
    const item = this.items.find((c) => c.id === id);
    if (!item) return null;
    item.status = status;
    item.closedAt = this.clock();
    this.save();
    return { ...item };
  }

  /** Open promises whose date has passed, oldest first. */
  overdue(owner: string | null, today = localDate(new Date(this.clock()))): Commitment[] {
    return this.list({ owner, kind: 'promise' }).filter((c) => c.due !== null && c.due < today).sort((a, b) => (a.due ?? '').localeCompare(b.due ?? ''));
  }

  dueToday(owner: string | null, today = localDate(new Date(this.clock()))): Commitment[] {
    return this.list({ owner, kind: 'promise' }).filter((c) => c.due === today);
  }

  /** Open advice given at least `times` times, most repeated first. */
  repeatedAdvice(owner: string | null, times = 2): Commitment[] {
    this.expire();
    return this.list({ owner, kind: 'advice' }).filter((c) => c.times >= times).sort((a, b) => b.times - a.times || b.lastAt - a.lastAt);
  }

  /** Advice nobody has repeated for two weeks no longer describes the situation. */
  expire(): number {
    const now = this.clock();
    let changed = 0;
    for (const item of this.items) {
      if (item.kind === 'advice' && item.status === 'open' && now - item.lastAt > ADVICE_STALE_MS) {
        item.status = 'stale';
        item.closedAt = now;
        changed += 1;
      }
    }
    if (changed) this.save();
    return changed;
  }

  private best(text: string, owner: string | null, kind: CommitmentKind): Commitment | undefined {
    let best: { item: Commitment; score: number } | undefined;
    for (const item of this.items) {
      if (item.kind !== kind || item.status !== 'open' || item.owner !== owner) continue;
      const score = similarity(text, item.text);
      if (score >= MATCH_THRESHOLD && (!best || score > best.score)) best = { item, score };
    }
    return best?.item;
  }

  /** Bounded history: closed items older than 90 days go, and at most 400 rows are kept. */
  private prune(): void {
    const cutoff = this.clock() - 90 * 86_400_000;
    this.items = this.items.filter((c) => c.status === 'open' || (c.closedAt ?? c.lastAt) >= cutoff).slice(-400);
  }

  private save(): void {
    writeJsonFile(this.file, this.items);
  }
}
