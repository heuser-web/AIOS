import { existsSync, readFileSync } from 'node:fs';
import { meetingKind, type CalendarEvent } from './calendar';

/**
 * Google Calendar, read and write, for the founder who connected it (npm run calendar:connect):
 * the personal calendar ("primary") and the shared calendar both founders see. Plain REST over
 * fetch with the founder's own OAuth refresh token — no SDK, no service account.
 *
 * Scopes (the narrow ones, not the "see and permanently delete everything" scope):
 * calendar.events.owned (events on calendars the founder owns), calendar.app.created (the shared
 * calendar AIOS creates), calendar.acls (sharing it with the co-founder), and openid email.
 */

export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events.owned',
  'https://www.googleapis.com/auth/calendar.app.created',
  'https://www.googleapis.com/auth/calendar.acls',
] as const;

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/calendar/v3';

export interface GoogleCalendarConfig {
  clientId: string;
  /** Desktop clients are public; Google accepts the secret but does not require it. */
  clientSecret?: string;
  refreshToken: string;
  /** The Google account (e-mail) it belongs to, for status and spoken replies. */
  account?: string;
  /** The team member whose calendar this is: only they may write to "personal". */
  owner?: string;
  /** The shared calendar both founders see. */
  shared?: { id: string; name: string; sharedWith: string[] };
  /** IANA zone events are written in when the calendar's own is unknown. */
  timeZone?: string;
}

/** The connection file written by `npm run calendar:connect` (.aios/google-calendar.json), overridden by AIOS_GOOGLE_* env. */
export function loadGoogleCalendarConfig(file: string | null, env: Readonly<Record<string, string | undefined>>): GoogleCalendarConfig | null {
  let fromFile: Partial<GoogleCalendarConfig> = {};
  if (file && existsSync(file)) {
    try {
      fromFile = JSON.parse(readFileSync(file, 'utf8')) as Partial<GoogleCalendarConfig>;
    } catch {
      fromFile = {};
    }
  }
  const clientId = (env.AIOS_GOOGLE_CLIENT_ID ?? '').trim() || fromFile.clientId;
  const refreshToken = (env.AIOS_GOOGLE_REFRESH_TOKEN ?? '').trim() || fromFile.refreshToken;
  if (!clientId || !refreshToken) return null;
  const sharedId = (env.AIOS_GOOGLE_SHARED_CALENDAR_ID ?? '').trim();
  const shared = sharedId
    ? { id: sharedId, name: (env.AIOS_GOOGLE_SHARED_CALENDAR_NAME ?? '').trim() || fromFile.shared?.name || 'Shared calendar', sharedWith: fromFile.shared?.sharedWith ?? [] }
    : fromFile.shared;
  const clientSecret = (env.AIOS_GOOGLE_CLIENT_SECRET ?? '').trim() || fromFile.clientSecret;
  const account = (env.AIOS_GOOGLE_ACCOUNT ?? '').trim() || fromFile.account;
  const owner = (env.AIOS_GOOGLE_OWNER ?? '').trim() || fromFile.owner;
  const timeZone = (env.AIOS_GOOGLE_TIME_ZONE ?? '').trim() || fromFile.timeZone;
  return {
    clientId,
    refreshToken,
    ...(clientSecret ? { clientSecret } : {}),
    ...(account ? { account } : {}),
    ...(owner ? { owner } : {}),
    ...(shared?.id ? { shared } : {}),
    ...(timeZone ? { timeZone } : {}),
  };
}

/** Raised when Google refuses the stored sign-in (revoked, expired): the fix is to connect again. */
export class GoogleAuthError extends Error {
  constructor(message = 'Google refused the stored sign-in. Run "npm run calendar:connect" again.') {
    super(message);
    this.name = 'GoogleAuthError';
  }
}

interface GoogleEventTime {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

interface GoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  start?: GoogleEventTime;
  end?: GoogleEventTime;
  transparency?: string;
  attendees?: Array<{ email?: string; responseStatus?: string; self?: boolean }>;
  organizer?: { email?: string };
  htmlLink?: string;
}

export interface NewCalendarEvent {
  title: string;
  /** Local YYYY-MM-DD. */
  date: string;
  /** Local HH:MM; null for an all-day event. */
  start: string | null;
  /** Local HH:MM; defaults to an hour after `start`. */
  end?: string | null;
  description?: string;
  location?: string;
  /** IANA zone the times are in. */
  timeZone: string;
}

function addMinutes(hhmm: string, minutes: number): { time: string; dayCarry: number } {
  const [h, m] = hhmm.split(':').map(Number);
  const total = (h ?? 0) * 60 + (m ?? 0) + minutes;
  const dayCarry = Math.floor(total / 1_440);
  const wrapped = ((total % 1_440) + 1_440) % 1_440;
  return { time: `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`, dayCarry };
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days));
  return next.toISOString().slice(0, 10);
}

/** The Calendar API body for a new event; no attendees, so nobody is e-mailed. */
export function eventBody(event: NewCalendarEvent): Record<string, unknown> {
  const base = {
    summary: event.title,
    ...(event.description ? { description: event.description } : {}),
    ...(event.location ? { location: event.location } : {}),
  };
  if (!event.start) return { ...base, start: { date: event.date }, end: { date: addDays(event.date, 1) } };
  let endDate = event.date;
  let end = event.end ?? null;
  if (!end) {
    const shifted = addMinutes(event.start, 60);
    end = shifted.time;
    endDate = addDays(event.date, shifted.dayCarry);
  } else if (end <= event.start) {
    endDate = addDays(event.date, 1); // "11pm to 1am"
  }
  return {
    ...base,
    start: { dateTime: `${event.date}T${event.start}:00`, timeZone: event.timeZone },
    end: { dateTime: `${endDate}T${end}:00`, timeZone: event.timeZone },
  };
}

function domainOf(email: string | undefined): string {
  const at = email?.lastIndexOf('@') ?? -1;
  return email && at > 0 ? email.slice(at + 1).toLowerCase() : '';
}

/** A Google event in AIOS's shape: counts and domains, never addresses. */
export function fromGoogleEvent(item: GoogleEvent, source: number, label: string, ownDomains: ReadonlySet<string>): CalendarEvent | null {
  if (item.status === 'cancelled' || !item.start) return null;
  const allDay = Boolean(item.start.date && !item.start.dateTime);
  const start = allDay ? new Date(`${item.start.date}T00:00:00`).getTime() : Date.parse(item.start.dateTime ?? '');
  if (!Number.isFinite(start)) return null;
  const endRaw = item.end ? (item.end.dateTime ? Date.parse(item.end.dateTime) : item.end.date ? new Date(`${item.end.date}T00:00:00`).getTime() : NaN) : NaN;
  const domains = (item.attendees ?? []).filter((a) => a.responseStatus !== 'declined').map((a) => domainOf(a.email));
  const own = ownDomains.size ? ownDomains : new Set([domainOf(item.organizer?.email)].filter(Boolean));
  const title = (item.summary ?? '(no title)').replace(/\s+/g, ' ').slice(0, 200);
  const { kind, external } = meetingKind(title, domains, own);
  return {
    id: `g:${item.id}`,
    title,
    start,
    end: Number.isFinite(endRaw) ? endRaw : null,
    allDay,
    attendees: domains.length,
    externalAttendees: external,
    kind: allDay && item.transparency === 'transparent' ? 'personal' : kind,
    source,
    calendar: label,
  };
}

export interface GoogleCalendarOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class GoogleCalendar {
  private token: { value: string; expiresAt: number } | null = null;
  private zones = new Map<string, string>();

  constructor(readonly config: GoogleCalendarConfig, private readonly options: GoogleCalendarOptions = {}) {}

  private get fetch(): typeof fetch {
    return this.options.fetchImpl ?? fetch;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** A fresh access token from the stored refresh token (cached until a minute before it expires). */
  async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > this.now() + 60_000) return this.token.value;
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: this.config.refreshToken, client_id: this.config.clientId });
    if (this.config.clientSecret) body.set('client_secret', this.config.clientSecret);
    const response = await this.fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(12_000) });
    const data = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (!response.ok || !data.access_token) {
      if (data.error === 'invalid_grant' || response.status === 400 || response.status === 401) throw new GoogleAuthError();
      throw new Error(`Google sign-in answered ${response.status}`);
    }
    this.token = { value: data.access_token, expiresAt: this.now() + (data.expires_in ?? 3_600) * 1_000 };
    return this.token.value;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const token = await this.accessToken();
    const response = await this.fetch(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401) {
      this.token = null;
      throw new GoogleAuthError();
    }
    if (!response.ok) {
      const detail = ((await response.json().catch(() => ({}))) as { error?: { message?: string } }).error?.message;
      throw new Error(`Google Calendar answered ${response.status}${detail ? `: ${detail.slice(0, 160)}` : ''}`);
    }
    return (await response.json()) as T;
  }

  /** Occurrences (recurring events expanded by Google) between two instants, earliest first. */
  async events(calendarId: string, from: number, to: number, label: string, source: number, ownDomains: ReadonlySet<string> = new Set()): Promise<CalendarEvent[]> {
    const out: CalendarEvent[] = [];
    let page: string | undefined;
    for (let i = 0; i < 4; i += 1) {
      const query = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
      if (page) query.set('pageToken', page);
      const data = await this.call<{ items?: GoogleEvent[]; nextPageToken?: string; timeZone?: string }>('GET', `/calendars/${encodeURIComponent(calendarId)}/events?${query}`);
      if (data.timeZone) this.zones.set(calendarId, data.timeZone);
      for (const item of data.items ?? []) {
        const event = fromGoogleEvent(item, source, label, ownDomains);
        if (event) out.push(event);
      }
      page = data.nextPageToken;
      if (!page) break;
    }
    return out;
  }

  /** The zone a calendar's events are written in: its own (learned on read), the configured one, or this machine's. */
  timeZone(calendarId: string): string {
    return this.zones.get(calendarId) ?? this.config.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  }

  /** Adds an event (no attendees, so no invitations go out). Returns its id and link. */
  async insert(calendarId: string, event: NewCalendarEvent): Promise<{ id: string; htmlLink: string | null }> {
    const created = await this.call<GoogleEvent>('POST', `/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=none`, eventBody(event));
    return { id: created.id, htmlLink: created.htmlLink ?? null };
  }

  /** Creates a secondary calendar owned by the connected account. */
  async createCalendar(name: string, timeZone: string): Promise<string> {
    const created = await this.call<{ id: string }>('POST', '/calendars', { summary: name, timeZone });
    return created.id;
  }

  /** Gives someone edit access to a calendar the connected account owns; Google e-mails them an invitation to add it. */
  async share(calendarId: string, email: string, role: 'writer' | 'reader' = 'writer'): Promise<void> {
    await this.call('POST', `/calendars/${encodeURIComponent(calendarId)}/acl?sendNotifications=true`, { role, scope: { type: 'user', value: email } });
  }
}
