import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { TeamMember } from '@aios/portfolio';
import { TeamMessageSchema, type TeamKind, type TeamMessage } from './team';

export type TeamChange =
  | { change: 'posted' | 'done' | 'reopened'; message: TeamMessage }
  | { change: 'presence'; online: string[] };

const KEEP = 2_000;

interface TeamFile {
  version: 1;
  messages: TeamMessage[];
  reads: Record<string, number>;
}

/**
 * The founders' channel, stored as one JSON file next to memory (atomic writes).
 * On a hosted server the file is backed up to the database by the state sync,
 * so it survives restarts and redeploys. Presence counts open HUD streams per member.
 */
export class TeamStore {
  private messages: TeamMessage[] = [];
  private reads: Record<string, number> = {};
  private readonly listeners = new Set<(change: TeamChange) => void>();
  private readonly presence = new Map<string, number>();
  /** A founder's Mac linked to this HQ counts as present until its last sync goes stale. */
  private readonly seen = new Map<string, number>();
  /** Who the HQ reports online, as seen by a linked Mac. */
  private external: string[] = [];

  constructor(readonly members: readonly TeamMember[], private readonly file: string | null = null, private readonly now: () => number = Date.now) {
    this.load();
  }

  member(id: string | undefined): TeamMember | undefined {
    return id ? this.members.find((m) => m.id === id) : undefined;
  }

  /** Oldest first, the most recent `limit`. */
  list(limit = 200): TeamMessage[] {
    return this.messages.slice(-limit);
  }

  lastRead(member: string): number {
    return this.reads[member] ?? 0;
  }

  post(input: { from: string; kind: TeamKind; text: string; to?: string | undefined; via?: TeamMessage['via'] }): TeamMessage {
    if (!this.member(input.from)) throw new Error(`Unknown team member: ${input.from}`);
    if (input.to && !this.member(input.to)) throw new Error(`Unknown team member: ${input.to}`);
    const text = input.text.replace(/\s+/g, ' ').trim().slice(0, 2000);
    if (!text) throw new Error('Empty message');
    const at = Math.max(this.now(), (this.messages[this.messages.length - 1]?.at ?? 0) + 1);
    const message: TeamMessage = {
      id: `tm_${at.toString(36)}${randomUUID().slice(0, 6)}`,
      at,
      from: input.from,
      kind: input.kind,
      text,
      via: input.via ?? 'board',
      ...(input.to && input.to !== input.from ? { to: input.to } : {}),
    };
    this.messages.push(message);
    if (this.messages.length > KEEP) this.messages.splice(0, this.messages.length - KEEP);
    // Posting never marks anything read: a note said by voice must not bury one the author has not seen.
    this.save();
    this.emit({ change: 'posted', message });
    return message;
  }

  /** Closes or reopens an ask. Any member may close one; the board shows who did. */
  setDone(id: string, by: string, done: boolean): TeamMessage | null {
    if (!this.member(by)) return null;
    const message = this.messages.find((m) => m.id === id);
    if (!message || message.kind !== 'ask') return null;
    if (done === Boolean(message.done)) return message;
    if (done) message.done = { by, at: this.now() };
    else delete message.done;
    this.save();
    this.emit({ change: done ? 'done' : 'reopened', message });
    return message;
  }

  markRead(member: string, at = this.now()): number {
    if (!this.member(member)) return 0;
    const capped = Math.min(at, this.now());
    if (capped > (this.reads[member] ?? 0)) {
      this.reads[member] = capped;
      this.save();
    }
    return this.reads[member] ?? 0;
  }

  /** Registers an open HUD for a member; the returned function leaves. */
  join(member: string): () => void {
    const before = this.online().join();
    this.presence.set(member, (this.presence.get(member) ?? 0) + 1);
    if (this.online().join() !== before) this.emit({ change: 'presence', online: this.online() });
    let left = false;
    return () => {
      if (left) return;
      left = true;
      const was = this.online().join();
      const count = (this.presence.get(member) ?? 1) - 1;
      if (count > 0) this.presence.set(member, count);
      else this.presence.delete(member);
      if (this.online().join() !== was) this.emit({ change: 'presence', online: this.online() });
    };
  }

  online(): string[] {
    const now = this.now();
    return this.members.filter((m) => (this.presence.get(m.id) ?? 0) > 0 || (this.seen.get(m.id) ?? 0) > now || this.external.includes(m.id)).map((m) => m.id);
  }

  /** HQ side: a linked Mac checked in; it shows as online for `ttlMs`. */
  touch(member: string, ttlMs = 45_000): void {
    if (!this.member(member)) return;
    const was = this.online().join();
    this.seen.set(member, this.now() + ttlMs);
    if (this.online().join() !== was) this.emit({ change: 'presence', online: this.online() });
  }

  /** Mac side: who the HQ reports online. */
  setExternalOnline(ids: readonly string[]): void {
    const was = this.online().join();
    this.external = ids.filter((id) => this.member(id));
    if (this.online().join() !== was) this.emit({ change: 'presence', online: this.online() });
  }

  /**
   * Mac side: folds the HQ's thread into this copy. New messages are announced like local
   * posts (so the Mac's J.A.R.V.I.S. reads them out); closed or reopened asks follow.
   */
  ingest(messages: readonly TeamMessage[], reads: Readonly<Record<string, number>> = {}): number {
    const ids = new Set(this.members.map((m) => m.id));
    const byId = new Map(this.messages.map((m) => [m.id, m]));
    const fresh: TeamMessage[] = [];
    const changed: Array<{ change: 'done' | 'reopened'; message: TeamMessage }> = [];
    for (const raw of messages) {
      const parsed = TeamMessageSchema.safeParse(raw);
      if (!parsed.success || !ids.has(parsed.data.from)) continue;
      const incoming = parsed.data;
      const known = byId.get(incoming.id);
      if (!known) {
        fresh.push(incoming);
        continue;
      }
      if (Boolean(known.done) !== Boolean(incoming.done)) {
        if (incoming.done) known.done = incoming.done;
        else delete known.done;
        changed.push({ change: incoming.done ? 'done' : 'reopened', message: known });
      }
    }
    let readsMoved = false;
    for (const [id, at] of Object.entries(reads)) {
      if (ids.has(id) && typeof at === 'number' && at > (this.reads[id] ?? 0)) {
        this.reads[id] = at;
        readsMoved = true;
      }
    }
    if (!fresh.length && !changed.length && !readsMoved) return 0;
    this.messages.push(...fresh);
    this.messages.sort((a, b) => a.at - b.at);
    if (this.messages.length > KEEP) this.messages.splice(0, this.messages.length - KEEP);
    this.save();
    for (const message of fresh) this.emit({ change: 'posted', message });
    for (const c of changed) this.emit(c);
    return fresh.length + changed.length;
  }

  subscribe(listener: (change: TeamChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(change: TeamChange): void {
    for (const listener of this.listeners) {
      try {
        listener(change);
      } catch {
        // one broken stream must not silence the others
      }
    }
  }

  private load(): void {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<TeamFile>;
      const ids = new Set(this.members.map((m) => m.id));
      this.messages = (Array.isArray(raw.messages) ? raw.messages : [])
        .map((m) => TeamMessageSchema.safeParse(m))
        .flatMap((r) => (r.success && ids.has(r.data.from) ? [r.data] : []))
        .sort((a, b) => a.at - b.at)
        .slice(-KEEP);
      for (const [id, at] of Object.entries(raw.reads ?? {})) if (ids.has(id) && typeof at === 'number') this.reads[id] = at;
    } catch {
      // a corrupt file is rewritten on the next post
    }
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      const payload: TeamFile = { version: 1, messages: this.messages, reads: this.reads };
      writeFileSync(temp, JSON.stringify(payload), 'utf8');
      renameSync(temp, this.file);
    } catch {
      // the thread stays in memory; the next write retries
    }
  }
}
