import { BrainEventSchema, type BrainEvent, type CommandRequest, type DecisionRequest } from '@aios/agents/events';
import { MemoryHitSchema } from '@aios/agents/events';
import { SystemStatusSchema, type SystemStatus } from '@aios/agents/status';
import { PortfolioSnapshotSchema, type PortfolioSnapshot } from '@aios/portfolio/schemas';
import { TeamMessageSchema, TeamStateSchema, type TeamKind, type TeamState } from '@aios/agents/team';
import { z } from 'zod';
import { MemberProfileSchema, type MemberProfile } from '@aios/agents/profile';
import { readNdjson } from './ndjson';

const MemoryListSchema = z.object({ counts: z.record(z.string(), z.number()), embedder: z.string(), records: z.array(MemoryHitSchema) });
const MemorySearchSchema = z.object({ query: z.string(), embedder: z.string(), hits: z.array(MemoryHitSchema) });
const TtsInfoSchema = z.object({ engines: z.object({ mac: z.boolean(), elevenlabs: z.boolean() }), voices: z.array(z.object({ name: z.string(), locale: z.string() })) });
const SttStatusSchema = z.object({ state: z.enum(['idle', 'loading', 'ready', 'error']), model: z.string(), error: z.string().optional(), loadMs: z.number().optional() });
const TranscriptSchema = z.object({ text: z.string(), raw: z.string().optional(), ms: z.number().optional(), seconds: z.number().optional(), engine: z.string().optional() });

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Typed client for the AIOS server. Every response is schema-validated. */
export class AiosApi {
  invalidEvents = 0;

  constructor(private readonly token: string, private readonly hosted = false) {}

  private headers(contentType = true): HeadersInit {
    return { 'x-aios-token': this.token, ...(contentType ? { 'content-type': 'application/json' } : {}) };
  }

  /** On the hosted HQ a 401 means the session ended: back to the front door. */
  private async fail(response: Response): Promise<never> {
    if (this.hosted && response.status === 401 && typeof window !== 'undefined') window.location.assign('/login');
    throw new ApiError(await errorText(response), response.status);
  }

  private async getJson(path: string): Promise<unknown> {
    const response = await fetch(path, { headers: this.headers(false), cache: 'no-store' });
    if (!response.ok) return this.fail(response);
    return response.json();
  }

  private async postJson(path: string, body: unknown, method: 'POST' | 'PUT' = 'POST'): Promise<unknown> {
    const response = await fetch(path, { method, headers: this.headers(), body: JSON.stringify(body) });
    if (!response.ok) return this.fail(response);
    return response.json();
  }

  /** Streams brain events; each line is validated against the shared Zod contract. */
  private async stream(path: string, body: unknown, onEvent: (event: BrainEvent) => void, signal?: AbortSignal): Promise<void> {
    const response = await fetch(path, { method: 'POST', headers: this.headers(), body: JSON.stringify(body), ...(signal ? { signal } : {}) });
    if (!response.ok || !response.body) return this.fail(response);
    await readNdjson(response.body, (value) => {
      const parsed = BrainEventSchema.safeParse(value);
      if (parsed.success) onEvent(parsed.data);
      else this.invalidEvents += 1;
    }, () => {
      this.invalidEvents += 1;
    });
  }

  command(request: CommandRequest, onEvent: (event: BrainEvent) => void, signal?: AbortSignal): Promise<void> {
    return this.stream('/api/jarvis/command', request, onEvent, signal);
  }

  decide(request: DecisionRequest, onEvent: (event: BrainEvent) => void, signal?: AbortSignal): Promise<void> {
    return this.stream('/api/jarvis/decide', request, onEvent, signal);
  }

  async cancel(runId?: string): Promise<boolean> {
    const body = (await this.postJson('/api/jarvis/cancel', runId ? { runId } : {})) as { cancelled?: boolean };
    return Boolean(body.cancelled);
  }

  async status(): Promise<SystemStatus> {
    return SystemStatusSchema.parse(await this.getJson('/api/system'));
  }

  async portfolio(force = false): Promise<PortfolioSnapshot> {
    return PortfolioSnapshotSchema.parse(await this.getJson(`/api/portfolio${force ? '?force=1' : ''}`));
  }

  async kill(engaged: boolean): Promise<void> {
    await this.postJson('/api/system', engaged ? { action: 'kill', reason: 'Engaged from the HUD (⌘⇧K)' } : { action: 'release' });
  }

  async warm(): Promise<void> {
    await this.postJson('/api/system', { action: 'warm' }).catch(() => undefined);
  }

  async routine(id: string, action: 'run' | 'enable' | 'disable'): Promise<void> {
    await this.postJson('/api/routines', { id, action });
  }

  async memoryList(tier?: string, limit = 60) {
    return MemoryListSchema.parse(await this.getJson(`/api/memory?limit=${limit}${tier ? `&tier=${encodeURIComponent(tier)}` : ''}`));
  }

  async memorySearch(query: string, tiers?: string[]) {
    return MemorySearchSchema.parse(await this.postJson('/api/memory', { query, limit: 12, ...(tiers?.length ? { tiers } : {}) }));
  }

  async ttsInfo() {
    return TtsInfoSchema.parse(await this.getJson('/api/jarvis/tts'));
  }

  /** Returns synthesized audio bytes and which engine produced them. */
  async tts(text: string, options: { voice?: string; rate?: number; engine?: 'auto' | 'mac' | 'elevenlabs' }, signal?: AbortSignal): Promise<{ audio: ArrayBuffer; engine: string }> {
    const response = await fetch('/api/jarvis/tts', {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ text, ...options }),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) throw new ApiError(await errorText(response), response.status);
    return { audio: await response.arrayBuffer(), engine: response.headers.get('x-tts-engine') ?? 'unknown' };
  }

  /** Local Whisper status. Asking also starts loading the model, so the first word is fast. */
  async sttStatus() {
    return SttStatusSchema.parse(await this.getJson('/api/jarvis/transcribe'));
  }

  /** 16 kHz WAV in, vocabulary-corrected transcript out — transcribed on this Mac. */
  async transcribe(wav: ArrayBuffer, signal?: AbortSignal) {
    const response = await fetch('/api/jarvis/transcribe', {
      method: 'POST',
      headers: { 'x-aios-token': this.token, 'content-type': 'audio/wav' },
      body: wav,
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) throw new ApiError(await errorText(response), response.status);
    return TranscriptSchema.parse(await response.json());
  }

  async realtimeSession(): Promise<{ clientSecret: string; model: string }> {
    const body = (await this.postJson('/api/jarvis/realtime', {})) as { clientSecret?: string; model?: string; error?: string };
    if (!body.clientSecret || !body.model) throw new ApiError(body.error ?? 'Realtime unavailable', 502);
    return { clientSecret: body.clientSecret, model: body.model };
  }

  async realtimeConfigured(): Promise<boolean> {
    const body = (await this.getJson('/api/jarvis/realtime').catch(() => ({ configured: false }))) as { configured?: boolean };
    return Boolean(body.configured);
  }

  /** The founders' board; null when this AIOS has no team. */
  async team(): Promise<TeamState | null> {
    try {
      return TeamStateSchema.parse(await this.getJson('/api/team'));
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }

  async teamPost(text: string, kind: TeamKind, to?: string, replyTo?: string) {
    const body = (await this.postJson('/api/team', { text, kind, ...(to ? { to } : {}), ...(replyTo ? { replyTo } : {}) })) as { message?: unknown };
    return TeamMessageSchema.parse(body.message);
  }

  async teamRead(at: number): Promise<number> {
    const body = (await this.postJson('/api/team', { action: 'read', at }, 'PUT')) as { lastRead?: number };
    return body.lastRead ?? at;
  }

  async teamDone(id: string, done: boolean) {
    const body = (await this.postJson('/api/team', { action: 'done', id, done }, 'PUT')) as { message?: unknown };
    return TeamMessageSchema.parse(body.message);
  }

  async profile(): Promise<MemberProfile> {
    return MemberProfileSchema.parse(await this.getJson('/api/profile'));
  }

  async saveProfile(profile: Pick<MemberProfile, 'callsign' | 'focus' | 'responsibilities' | 'assistantStyle'>): Promise<MemberProfile> {
    return MemberProfileSchema.parse(await this.postJson('/api/profile', profile, 'PUT'));
  }

  async logout(): Promise<void> {
    const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' } });
    if (!response.ok) return this.fail(response);
  }

  eventsUrl(): string {
    return `/api/jarvis/events?token=${encodeURIComponent(this.token)}`;
  }
}

async function errorText(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`;
  }
}
