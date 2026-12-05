import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { TeamMember } from '@aios/portfolio';
import { TeamMessageSchema, type TeamKind, type TeamMessage } from './team';

export type TeamChange =
  | { change: 'posted' | 'done' | 'reopened'; message: TeamMessage }
  | { change: 'presence'; online: string[] };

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

  /** Oldest first. History is never silently discarded; callers may request a recent window. */
  list(limit?: number): TeamMessage[] {
    return limit === undefined ? [...this.messages] : this.messages.slice(-Math.max(1, limit));
  }

  lastRead(member: string): number {
    return this.reads[member] ?? 0;
  }

  post(input: { from: string; kind: TeamKind; text: string; to?: string | undefined; replyTo?: string | undefined; via?: TeamMessage['via'] }): TeamMessage {
    if (!this.member(input.from)) throw new Error(`Unknown team member: ${input.from}`);
    if (input.to && !this.member(input.to)) throw new Error(`Unknown team member: ${input.to}`);
    if (input.replyTo && !this.messages.some((m) => m.id === input.replyTo)) throw new Error('The message you are replying to no longer exists.');
    const text = input.text.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim().slice(0, 2000);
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
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
    };
    this.messages.push(message);
    // Posting never marks anything read: a note said by voice must not bury one the author has not seen.
    try { this.save(); } catch (error) { this.messages.pop(); throw error; }
    this.emit({ change: 'posted', message });
    return message;
  }

  /** Closes or reopens an ask. Any member may close one; the board shows who did. */
  setDone(id: string, by: string, done: boolean): TeamMessage | null {
    if (!this.member(by)) return null;
    const message = this.messages.find((m) => m.id === id);
    if (!message || message.kind !== 'ask') return null;
    if (done === Boolean(message.done)) return message;
    const previous = message.done;
    if (done) message.done = { by, at: this.now() };
    else delete message.done;
    try { this.save(); } catch (error) {
      if (previous) message.done = previous;
      else delete message.done;
      throw error;
    }
    this.emit({ change: done ? 'done' : 'reopened', message });
    return message;
  }

  markRead(member: string, at = this.now()): number {
    if (!this.member(member)) return 0;
    const capped = Math.min(at, Math.max(this.now(), this.messages.at(-1)?.at ?? 0));
    if (capped > (this.reads[member] ?? 0)) {
      const previous = this.reads[member];
      this.reads[member] = capped;
      try { this.save(); } catch (error) {
        if (previous === undefined) delete this.reads[member];
        else this.reads[member] = previous;
        throw error;
      }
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
  ingest(messages: readonly TeamMessage[], reads: Readonly<Record<string, number>> = {}, persist = true): number {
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
        byId.set(incoming.id, incoming);
        continue;
      }
      if (known.done?.at !== incoming.done?.at || known.done?.by !== incoming.done?.by) {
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
    if (persist) this.save();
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
        .sort((a, b) => a.at - b.at);
      for (const [id, at] of Object.entries(raw.reads ?? {})) if (ids.has(id) && typeof at === 'number') this.reads[id] = at;
    } catch { throw new Error('The saved board could not be read. Restore storage before continuing.'); }
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      const payload: TeamFile = { version: 1, messages: this.messages, reads: this.reads };
      writeFileSync(temp, JSON.stringify(payload), 'utf8');
      renameSync(temp, this.file);
    } catch { throw new Error('Your message could not be saved. Please try again.'); }
  }
}
