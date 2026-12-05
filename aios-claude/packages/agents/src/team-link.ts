import type { MemoryStore } from '@aios/memory';
import { z } from 'zod';
import { TeamMessageSchema, type TeamKind, type TeamMessage } from './team';
import type { TeamStore } from './team-store';

/**
 * Board writes, wherever the board lives: the local store on a single machine, or the hosted
 * HQ when this Mac is linked to it. Workers and routes call these; they never care which.
 */
export interface TeamOps {
  post(input: { from: string; kind: TeamKind; text: string; to?: string | undefined; replyTo?: string | undefined; via?: TeamMessage['via'] }): Promise<TeamMessage>;
  setDone(id: string, by: string, done: boolean): Promise<TeamMessage | null>;
  markRead(member: string, at: number): Promise<number>;
}

export function localTeamOps(store: TeamStore): TeamOps {
  return {
    post: async (input) => store.post(input),
    setDone: async (id, by, done) => store.setDone(id, by, done),
    markRead: async (member, at) => store.markRead(member, at),
  };
}

const NoteSchema = z.object({ id: z.string(), text: z.string(), title: z.string().optional(), project: z.string().optional(), by: z.string().optional(), createdAt: z.number() });
export type SharedNote = z.infer<typeof NoteSchema>;

/** GET /api/link: what a linked Mac pulls from the HQ. */
export const LinkStateSchema = z.object({
  messages: z.array(TeamMessageSchema),
  reads: z.record(z.string(), z.number()),
  online: z.array(z.string()),
  notes: z.array(NoteSchema),
});
export type LinkState = z.infer<typeof LinkStateSchema>;

export interface TeamLinkOptions {
  /** The HQ's address, e.g. https://autoinherit-hq.onrender.com */
  url: string;
  /** Who this Mac belongs to (the team's `local` member). */
  member: string;
  /** That member's HQ access code: the same one they sign in with. */
  code: string;
  memory?: MemoryStore;
  /** True while a HUD is open on this Mac (it then shows as online on the HQ). */
  present?: () => boolean;
  fetchImpl?: typeof fetch;
  intervalMs?: number;
}

/**
 * Links a founder's Mac to the hosted HQ: one board for both founders. Posts, closed asks and
 * read markers go to the HQ; every 15 seconds the HQ's thread, who is online, and the notes
 * either founder taught J.A.R.V.I.S. come back. If the HQ is unreachable the Mac keeps
 * working; posts then fail loudly rather than landing on a board only one founder can see.
 */
export class TeamLink implements TeamOps {
  private timer: NodeJS.Timeout | null = null;
  private readonly fetchImpl: typeof fetch;
  state: { ok: boolean; detail?: string; at: number | null } = { ok: false, at: null };

  constructor(private readonly store: TeamStore, private readonly options: TeamLinkOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  get url(): string {
    return this.options.url.replace(/\/+$/, '');
  }

  start(): void {
    if (this.timer) return;
    void this.sync();
    this.timer = setInterval(() => void this.sync(), this.options.intervalMs ?? 15_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async call(method: 'GET' | 'POST' | 'PUT', body?: unknown, query = ''): Promise<unknown> {
    const response = await this.fetchImpl(`${this.url}/api/link${query}`, {
      method,
      headers: { authorization: `Bearer ${this.options.code}`, 'x-aios-member': this.options.member, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      const detail = await response.json().then((b: { error?: string }) => b.error).catch(() => undefined);
      throw new Error(detail ?? `the HQ answered ${response.status}`);
    }
    return response.json();
  }

  /** Pulls the HQ's board and shared notes into this Mac. */
  async sync(): Promise<boolean> {
    try {
      const state = LinkStateSchema.parse(await this.call('GET', undefined, this.options.present?.() ? '?present=1' : ''));
      this.store.ingest(state.messages, state.reads);
      this.store.setExternalOnline(state.online);
      this.foldNotes(state.notes);
      this.state = { ok: true, at: Date.now() };
      return true;
    } catch (error) {
      this.state = { ok: false, detail: error instanceof Error ? error.message : 'the HQ is unreachable', at: this.state.at };
      return false;
    }
  }

  /** Notes taught on the HQ (by either founder) join this Mac's memory; ones deleted there leave it. */
  private foldNotes(notes: readonly SharedNote[]): void {
    const memory = this.options.memory;
    if (!memory) return;
    const keep = new Set<string>();
    for (const note of notes) {
      const id = `hq:${note.id}`;
      keep.add(id);
      memory.upsert({
        id, tier: 'semantic', text: note.text, createdAt: note.createdAt,
        tags: ['hq-note', ...(note.by ? [`actor:${note.by}`] : [])],
        ...(note.title ? { title: note.title } : {}), ...(note.project ? { project: note.project } : {}),
      });
    }
    for (const record of memory.list({ tier: 'semantic' })) if (record.tags.includes('hq-note') && !keep.has(record.id)) memory.remove(record.id);
  }

  async post(input: { from: string; kind: TeamKind; text: string; to?: string | undefined; replyTo?: string | undefined; via?: TeamMessage['via'] }): Promise<TeamMessage> {
    const body = (await this.call('POST', { text: input.text, kind: input.kind, ...(input.to ? { to: input.to } : {}), ...(input.replyTo ? { replyTo: input.replyTo } : {}) })) as { message?: unknown };
    const message = TeamMessageSchema.parse(body.message);
    this.store.ingest([message]);
    return message;
  }

  async setDone(id: string, _by: string, done: boolean): Promise<TeamMessage | null> {
    const body = (await this.call('PUT', { action: 'done', id, done })) as { message?: unknown };
    const message = TeamMessageSchema.parse(body.message);
    this.store.ingest([message]);
    return message;
  }

  async markRead(member: string, at: number): Promise<number> {
    const body = (await this.call('PUT', { action: 'read', at })) as { lastRead?: number };
    if (typeof body.lastRead !== 'number') throw new Error('The HQ did not confirm the read marker.');
    this.store.markRead(member, body.lastRead);
    return body.lastRead;
  }

  /** A shared note ("remember that…") taught on this Mac, filed on the HQ for both founders. */
  async note(text: string, project?: string): Promise<SharedNote> {
    const body = (await this.call('POST', { note: { text, ...(project ? { project } : {}) } })) as { note?: unknown };
    const note = NoteSchema.parse(body.note);
    void this.sync();
    return note;
  }
}
