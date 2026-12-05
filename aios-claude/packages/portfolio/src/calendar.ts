import { existsSync, readFileSync } from 'node:fs';
import { GoogleAuthError, type GoogleCalendar } from './google-calendar';
import { expandHome } from './paths';

/**
 * Calendar feed: the owner's own iCal (.ics) addresses — Google Calendar's "secret address in
 * iCal format", an iCloud public link, or an exported file — read on a timer. AIOS keeps
 * counts, times and titles; attendee e-mail addresses are reduced to counts and never stored.
 *
 * Configure with AIOS_CALENDAR_ICS (comma- or newline-separated URLs or file paths). The
 * addresses are secrets, so they live in the environment and are never logged or spoken.
 */

export interface CalendarEvent {
  /** UID plus the occurrence start, unique per occurrence. */
  id: string;
  title: string;
  start: number;
  end: number | null;
  allDay: boolean;
  /** Everyone invited, the organizer included. */
  attendees: number;
  /** Invitees whose e-mail domain is not one of the owner's. */
  externalAttendees: number;
  /**
   * external: someone outside the owner's domains is invited · sales: nobody is invited but the
   * title reads like a sales call · internal: only the owner's own people · personal: no one else.
   */
  kind: 'external' | 'sales' | 'internal' | 'personal';
  /** 1-based index of the configured calendar it came from ("calendar 2"), never its address. */
  source: number;
  /** Which calendar, when it has a name: "personal" or "shared" for Google, absent for iCal links. */
  calendar?: string;
}

export interface CalendarSnapshot {
  ok: boolean;
  checkedAt: number;
  /** Why a read failed, in words fit to speak. */
  detail?: string;
  /** Calendars configured / read successfully. */
  sources: number;
  read: number;
  /** Occurrences from 14 days back to 30 days ahead, earliest first. */
  events: CalendarEvent[];
}

interface RawEvent {
  uid: string;
  summary: string;
  start: number;
  end: number | null;
  allDay: boolean;
  status: string;
  transparent: boolean;
  attendeeDomains: string[];
  organizerDomain: string | null;
  rrule: string | null;
  exdates: number[];
  recurrenceId: number | null;
}

/** Words that make an otherwise uninvited event look like selling ("Call with the Reno firm"). */
const SALES_TITLE = /\b(?:demo|intro(?:duction)?|discovery|pilot|call with|meeting with|meet with|attorney|lawyer|law firm|estate|advisor|adviser|executor|prospect|pitch|consult(?:ation)?|onboarding)\b/i;

const WINDOW_BACK_MS = 14 * 86_400_000;
const WINDOW_AHEAD_MS = 30 * 86_400_000;

/** RFC 5545 line unfolding: a line that starts with a space or tab continues the previous one. */
export function unfoldIcs(text: string): string[] {
  const out: string[] = [];
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && out.length) out[out.length - 1] += line.slice(1);
    else if (line) out.push(line);
  }
  return out;
}

function unescapeText(value: string): string {
  return value.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').replace(/\s+/g, ' ').trim();
}

/** Minutes east of UTC for an IANA zone at an instant (e.g. -480 for Los Angeles in winter). */
function zoneOffsetMinutes(instant: number, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(instant));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
    return Math.round((wall - instant) / 60_000);
  } catch {
    return -new Date(instant).getTimezoneOffset();
  }
}

/** A wall-clock time in a zone → epoch ms (two passes settle DST edges). */
function zonedToEpoch(y: number, mo: number, d: number, h: number, mi: number, s: number, timeZone: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const first = guess - zoneOffsetMinutes(guess, timeZone) * 60_000;
  return guess - zoneOffsetMinutes(first, timeZone) * 60_000;
}

/** Parses DTSTART/DTEND/EXDATE values: UTC (Z), zoned (TZID=…), floating (local) or all-day dates. */
export function parseIcsDate(value: string, params: string): { at: number; allDay: boolean } | null {
  const v = value.trim();
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (date || /VALUE=DATE(?!-TIME)/i.test(params)) {
    const m = date ?? /^(\d{4})(\d{2})(\d{2})/.exec(v);
    if (!m) return null;
    // All-day events are a calendar day in the owner's local time.
    return { at: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime(), allDay: true };
  }
  const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(v);
  if (!t) return null;
  const [y, mo, d, h, mi, s] = [1, 2, 3, 4, 5, 6].map((i) => Number(t[i] ?? 0)) as [number, number, number, number, number, number];
  if (t[7]) return { at: Date.UTC(y, mo - 1, d, h, mi, s), allDay: false };
  const tzid = /TZID=("?)([^;:"]+)\1/i.exec(params)?.[2];
  if (tzid) return { at: zonedToEpoch(y, mo, d, h, mi, s, tzid), allDay: false };
  return { at: new Date(y, mo - 1, d, h, mi, s).getTime(), allDay: false };
}

function domainOf(value: string): string | null {
  const email = /mailto:([^;\s]+)/i.exec(value)?.[1] ?? (value.includes('@') ? value : '');
  const at = email.lastIndexOf('@');
  return at > 0 ? email.slice(at + 1).toLowerCase().trim() : null;
}

/** Every VEVENT in an .ics document, before recurrence expansion. */
export function parseIcsEvents(text: string): RawEvent[] {
  const events: RawEvent[] = [];
  let current: Partial<RawEvent> & { attendeeDomains?: string[]; exdates?: number[] } | null = null;
  let depth = 0;
  for (const line of unfoldIcs(text)) {
    if (/^BEGIN:VEVENT$/i.test(line)) {
      current = { attendeeDomains: [], exdates: [] };
      depth = 0;
      continue;
    }
    if (!current) continue;
    // Alarms and other nested components carry their own DESCRIPTION/TRIGGER lines.
    if (/^BEGIN:/i.test(line)) {
      depth += 1;
      continue;
    }
    if (/^END:/i.test(line) && depth > 0) {
      depth -= 1;
      continue;
    }
    if (depth > 0) continue;
    if (/^END:VEVENT$/i.test(line)) {
      if (current.start !== undefined) {
        events.push({
          uid: current.uid ?? `anon-${events.length}`,
          summary: current.summary ?? '(no title)',
          start: current.start,
          end: current.end ?? null,
          allDay: current.allDay ?? false,
          status: current.status ?? 'CONFIRMED',
          transparent: current.transparent ?? false,
          attendeeDomains: current.attendeeDomains ?? [],
          organizerDomain: current.organizerDomain ?? null,
          rrule: current.rrule ?? null,
          exdates: current.exdates ?? [],
          recurrenceId: current.recurrenceId ?? null,
        });
      }
      current = null;
      continue;
    }
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const semi = head.indexOf(';');
    const name = (semi < 0 ? head : head.slice(0, semi)).toUpperCase();
    const params = semi < 0 ? '' : head.slice(semi + 1);
    switch (name) {
      case 'UID': current.uid = value.trim(); break;
      case 'SUMMARY': current.summary = unescapeText(value).slice(0, 200); break;
      case 'STATUS': current.status = value.trim().toUpperCase(); break;
      case 'TRANSP': current.transparent = /TRANSPARENT/i.test(value); break;
      case 'RRULE': current.rrule = value.trim(); break;
      case 'DTSTART': {
        const parsed = parseIcsDate(value, params);
        if (parsed) {
          current.start = parsed.at;
          current.allDay = parsed.allDay;
        }
        break;
      }
      case 'DTEND': {
        const parsed = parseIcsDate(value, params);
        if (parsed) current.end = parsed.at;
        break;
      }
      case 'RECURRENCE-ID': {
        const parsed = parseIcsDate(value, params);
        if (parsed) current.recurrenceId = parsed.at;
        break;
      }
      case 'EXDATE':
        for (const part of value.split(',')) {
          const parsed = parseIcsDate(part, params);
          if (parsed) current.exdates?.push(parsed.at);
        }
        break;
      case 'ATTENDEE': {
        // Declined invitees are not in the meeting.
        if (/PARTSTAT=DECLINED/i.test(params)) break;
        current.attendeeDomains?.push(domainOf(value) ?? '');
        break;
      }
      case 'ORGANIZER':
        current.organizerDomain = domainOf(value);
        break;
      default:
        break;
    }
  }
  return events;
}

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/**
 * Occurrence starts of a recurring event inside [from, to]. DAILY and WEEKLY rules (INTERVAL,
 * COUNT, UNTIL, BYDAY) are expanded; any other frequency keeps its first occurrence only.
 */
export function expandRecurrence(start: number, rrule: string | null, from: number, to: number, exdates: readonly number[] = []): number[] {
  const excluded = new Set(exdates);
  if (!rrule) return start >= from && start <= to && !excluded.has(start) ? [start] : [];
  const rule = Object.fromEntries(rrule.split(';').map((part) => part.split('=') as [string, string]).map(([k, v]) => [k.toUpperCase(), v ?? '']));
  const freq = rule.FREQ?.toUpperCase();
  const interval = Math.max(1, Number(rule.INTERVAL) || 1);
  const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
  const until = rule.UNTIL ? parseIcsDate(rule.UNTIL, '')?.at ?? Infinity : Infinity;
  const last = Math.min(to, until);
  const out: number[] = [];
  const keep = (at: number, n: number) => {
    if (n > count || at > last) return false;
    if (at >= from && !excluded.has(at)) out.push(at);
    return true;
  };
  const base = new Date(start);
  // Steps are made on the local calendar so a 9am meeting stays at 9am across DST.
  const at = (dayOffset: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, base.getHours(), base.getMinutes(), base.getSeconds()).getTime();
  if (freq === 'DAILY') {
    for (let i = 0, n = 1; n <= count && i < 3_660; i += interval, n += 1) if (!keep(at(i), n)) break;
    return out;
  }
  if (freq === 'WEEKLY') {
    const days = (rule.BYDAY ? rule.BYDAY.split(',').map((d) => WEEKDAYS.indexOf(d.replace(/^[+-]?\d+/, '').toUpperCase())).filter((d) => d >= 0) : [base.getDay()]).sort((a, b) => a - b);
    const weekStart = -base.getDay();
    let n = 0;
    for (let week = 0; week < 520; week += interval) {
      for (const day of days) {
        const offset = weekStart + week * 7 + day;
        if (offset < 0) continue; // before the first occurrence
        n += 1;
        if (!keep(at(offset), n)) return out;
      }
    }
    return out;
  }
  keep(start, 1);
  return out;
}

/** Classifies a meeting from who is invited and what it is called (see CalendarEvent.kind). */
export function meetingKind(title: string, attendeeDomains: readonly string[], ownDomains: ReadonlySet<string>): { kind: CalendarEvent['kind']; external: number } {
  const known = attendeeDomains.filter(Boolean);
  const external = ownDomains.size ? known.filter((d) => !ownDomains.has(d)).length : 0;
  if (external > 0) return { kind: 'external', external };
  if (known.length > 1) return { kind: 'internal', external: 0 };
  return { kind: SALES_TITLE.test(title) ? 'sales' : 'personal', external: 0 };
}

/**
 * Turns .ics documents into occurrences inside the window. `ownDomains` are the owner's e-mail
 * domains; when none are configured, the most common organizer domain is taken to be the owner's.
 */
export function calendarEvents(documents: Array<{ text: string; source: number }>, options: { now?: number; ownDomains?: readonly string[] } = {}): CalendarEvent[] {
  const now = options.now ?? Date.now();
  const from = now - WINDOW_BACK_MS;
  const to = now + WINDOW_AHEAD_MS;
  const raws = documents.flatMap((doc) => parseIcsEvents(doc.text).map((event) => ({ event, source: doc.source })));
  let own = new Set((options.ownDomains ?? []).map((d) => d.toLowerCase().trim()).filter(Boolean));
  if (!own.size) {
    const tally = new Map<string, number>();
    for (const { event } of raws) if (event.organizerDomain) tally.set(event.organizerDomain, (tally.get(event.organizerDomain) ?? 0) + 1);
    const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top) own = new Set([top[0]]);
  }
  // A moved or edited occurrence (RECURRENCE-ID) replaces the generated one.
  const overrides = new Set(raws.filter(({ event }) => event.recurrenceId !== null).map(({ event }) => `${event.uid}@${event.recurrenceId}`));
  const out: CalendarEvent[] = [];
  for (const { event, source } of raws) {
    if (event.status === 'CANCELLED') continue;
    const duration = event.end !== null ? event.end - event.start : null;
    const starts = event.recurrenceId !== null ? (event.start >= from && event.start <= to ? [event.start] : []) : expandRecurrence(event.start, event.rrule, from, to, event.exdates);
    const { kind, external } = meetingKind(event.summary, event.attendeeDomains, own);
    for (const start of starts) {
      if (event.recurrenceId === null && overrides.has(`${event.uid}@${start}`)) continue;
      out.push({
        id: `${event.uid}@${start}`,
        title: event.summary,
        start,
        end: duration !== null ? start + duration : null,
        allDay: event.allDay,
        attendees: event.attendeeDomains.length,
        externalAttendees: external,
        // A free (transparent) all-day marker is a reminder, not a meeting.
        kind: event.allDay && event.transparent ? 'personal' : kind,
        source,
      });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Meetings that could be selling: someone external is invited, or the title says so. Timed events only. */
export function isProspectMeeting(event: CalendarEvent): boolean {
  return !event.allDay && (event.kind === 'external' || event.kind === 'sales');
}

/** The configured calendar sources: URLs (webcal:// becomes https://) or files on this machine. */
export function calendarSources(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/^webcal:\/\//i, 'https://'));
}

export interface CalendarFeedOptions {
  sources: string[];
  ownDomains?: string[];
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** How long a read stays fresh. */
  ttlMs?: number;
  /** Google calendars read through the founder's own sign-in (personal and shared). */
  google?: { client: GoogleCalendar; calendars: Array<{ id: string; label: string }> };
}

/** Reads and caches the configured calendars. A failed source is reported, never thrown. */
export class CalendarFeed {
  private cached: CalendarSnapshot | null = null;
  private inflight: Promise<CalendarSnapshot> | null = null;

  constructor(private readonly options: CalendarFeedOptions) {}

  get configured(): boolean {
    return this.options.sources.length > 0 || Boolean(this.options.google?.calendars.length);
  }

  /** The connected Google calendars (for status and the write path). */
  get google(): CalendarFeedOptions['google'] | undefined {
    return this.options.google;
  }

  /** Drops the cached read, so an event just added shows up on the next read. */
  invalidate(): void {
    this.cached = null;
  }

  async snapshot(force = false): Promise<CalendarSnapshot> {
    const now = this.options.now?.() ?? Date.now();
    if (!force && this.cached && now - this.cached.checkedAt < (this.options.ttlMs ?? 10 * 60_000)) return this.cached;
    this.inflight ??= this.read(now).finally(() => {
      this.inflight = null;
    });
    this.cached = await this.inflight;
    return this.cached;
  }

  private async read(now: number): Promise<CalendarSnapshot> {
    const sources = this.options.sources;
    const google = this.options.google;
    if (!sources.length && !google?.calendars.length) return { ok: false, checkedAt: now, detail: 'No calendar is connected', sources: 0, read: 0, events: [] };
    const documents: Array<{ text: string; source: number }> = [];
    const failures: string[] = [];
    const googleEvents: CalendarEvent[] = [];
    let googleRead = 0;
    if (google?.calendars.length) {
      const own = new Set((this.options.ownDomains ?? []).map((d) => d.toLowerCase()));
      const account = google.client.config.account;
      if (account?.includes('@')) own.add(account.slice(account.lastIndexOf('@') + 1).toLowerCase());
      await Promise.all(
        google.calendars.map(async (cal, index) => {
          try {
            googleEvents.push(...(await google.client.events(cal.id, now - WINDOW_BACK_MS, now + WINDOW_AHEAD_MS, cal.label, sources.length + index + 1, own)));
            googleRead += 1;
          } catch (error) {
            failures.push(error instanceof GoogleAuthError ? 'Google sign-in expired or was revoked: run "npm run calendar:connect"' : `the ${cal.label} Google calendar could not be read`);
          }
        }),
      );
    }
    await Promise.all(
      sources.map(async (source, index) => {
        const label = `calendar ${index + 1}`;
        try {
          if (/^https?:\/\//i.test(source)) {
            const response = await (this.options.fetchImpl ?? fetch)(source, { headers: { accept: 'text/calendar' }, signal: AbortSignal.timeout(12_000), redirect: 'follow' });
            if (!response.ok) throw new Error(`${label} answered ${response.status}`);
            const text = await response.text();
            if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error(`${label} is not an iCal feed`);
            documents.push({ text: text.slice(0, 8_000_000), source: index + 1 });
          } else {
            const path = expandHome(source);
            if (!existsSync(path)) throw new Error(`${label} file is missing`);
            documents.push({ text: readFileSync(path, 'utf8').slice(0, 8_000_000), source: index + 1 });
          }
        } catch (error) {
          // Never echo the address: it is a credential.
          failures.push(error instanceof Error && error.message.startsWith(label) ? error.message : `${label} could not be read`);
        }
      }),
    );
    const events = [...calendarEvents(documents, { now, ...(this.options.ownDomains ? { ownDomains: this.options.ownDomains } : {}) }), ...googleEvents].sort((a, b) => a.start - b.start);
    return {
      ok: documents.length + googleRead > 0,
      checkedAt: now,
      ...(failures.length ? { detail: [...new Set(failures)].join('; ') } : {}),
      sources: sources.length + (google?.calendars.length ?? 0),
      read: documents.length + googleRead,
      events,
    };
  }
}
