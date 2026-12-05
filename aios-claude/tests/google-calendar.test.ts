import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BrainEventSchema, createRuntime, parseIntent, spokenMembers, type BrainEvent } from '@aios/agents';
import { parseCalendarRequest, parseClock } from '../packages/agents/src/due';
import { eventBody, GoogleAuthError, GoogleCalendar, loadGoogleCalendarConfig } from '@aios/portfolio';
// @ts-expect-error — plain ESM script without type declarations
import { authUrl, emailFromIdToken, exchangeCode, loopback, pkce, readClientFile, SCOPES } from '../scripts/calendar-connect.mjs';

const FRIDAY = new Date(2026, 11, 4, 10, 0, 0);
const dir = mkdtempSync(join(tmpdir(), 'aios-gcal-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('spoken calendar requests', () => {
  it('reads days, times, ranges and lengths, and names the event from what is left', () => {
    expect(parseCalendarRequest('my date on Thursday', FRIDAY)).toEqual({ title: 'Date', date: '2026-12-10', start: null, end: null });
    expect(parseCalendarRequest('a demo with the Reno firm on Friday at 2pm', FRIDAY)).toEqual({ title: 'Demo with the Reno firm', date: '2026-12-04', start: '14:00', end: null });
    expect(parseCalendarRequest('call with Pat tomorrow at 10am for 30 minutes', FRIDAY)).toEqual({ title: 'Call with Pat', date: '2026-12-05', start: '10:00', end: '10:30' });
    expect(parseCalendarRequest('investor dinner Dec 12 from 7 to 9pm', FRIDAY)).toEqual({ title: 'Investor dinner', date: '2026-12-12', start: '19:00', end: '21:00' });
    expect(parseCalendarRequest('pilot kickoff next Tuesday 11-1pm', FRIDAY)).toEqual({ title: 'Pilot kickoff', date: '2026-12-08', start: '11:00', end: '13:00' });
    expect(parseCalendarRequest('dinner tonight', FRIDAY)).toEqual({ title: 'Dinner', date: '2026-12-04', start: '19:00', end: null });
    // A time already past today means tomorrow.
    expect(parseCalendarRequest('standup at 9:30', FRIDAY)).toEqual({ title: 'Standup', date: '2026-12-05', start: '09:30', end: null });
    expect(parseCalendarRequest('the launch on the 14th', FRIDAY)).toEqual({ title: 'Launch', date: '2026-12-14', start: null, end: null });
  });

  it('reads clock times the way people say them', () => {
    expect(parseClock('7')).toBe('19:00');
    expect(parseClock('9')).toBe('09:00');
    expect(parseClock('7:30pm')).toBe('19:30');
    expect(parseClock('12am')).toBe('00:00');
    expect(parseClock('noon')).toBe('12:00');
    expect(parseClock('25')).toBeNull();
  });
});

const members = spokenMembers([
  { id: 'roman', name: 'Roman', fullName: 'Roman Heuser', aliases: [] },
  { id: 'jansen', name: 'Jansen', fullName: 'Jansen Whistler', aliases: ['jensen'] },
]);
const parse = (text: string) => parseIntent(text, { members, now: FRIDAY });

describe('grammar: adding to a calendar', () => {
  it('sends "my calendar" to the personal one and "our / the shared calendar" to the shared one', () => {
    expect(parse('add my date on Thursday at 7 to my calendar')).toEqual({ kind: 'calendar_add', title: 'Date', date: '2026-12-10', start: '19:00', end: null, calendar: 'personal' });
    expect(parse('Jarvis, put the Reno demo on the shared calendar Friday at 2')).toEqual({ kind: 'calendar_add', title: 'Reno demo', date: '2026-12-04', start: '14:00', end: null, calendar: 'shared' });
    expect(parse('add the pilot review to our calendar on Monday from 3 to 4pm')).toMatchObject({ kind: 'calendar_add', title: 'Pilot review', date: '2026-12-07', start: '15:00', end: '16:00', calendar: 'shared' });
    expect(parse('add dentist next Tuesday at 9am to my personal calendar')).toMatchObject({ kind: 'calendar_add', title: 'Dentist', calendar: 'personal' });
    expect(parse('can you add my date on Thursday to my calendar?')).toMatchObject({ kind: 'calendar_add', title: 'Date', date: '2026-12-10', calendar: 'personal' });
  });

  it('schedules without naming a calendar, and a co-founder in the event makes it shared', () => {
    expect(parse('schedule a call with Pat tomorrow at 10am for 30 minutes')).toEqual({ kind: 'calendar_add', title: 'Call with Pat', date: '2026-12-05', start: '10:00', end: '10:30', calendar: null });
    expect(parse('schedule a sync with Jansen on Monday at 9')).toMatchObject({ kind: 'calendar_add', calendar: 'shared', start: '09:00' });
  });

  it('leaves reading the calendar and other commands alone', () => {
    expect(parse("what's on my calendar").kind).toBe('calendar');
    expect(parse('book a flight').kind).not.toBe('calendar_add');
    expect(parse('add a commitment: book ten demos').kind).toBe('promise');
    expect(parse('tell Jansen to add the demo to the calendar').kind).toBe('team_post');
  });
});

/** A fake Google: the token endpoint and the Calendar API, recording every request. */
function fakeGoogle(events: Record<string, unknown[]> = {}) {
  const calls: Array<{ method: string; url: string; body: unknown }> = [];
  let tokens = 0;
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, url, body });
    if (url === 'https://oauth2.googleapis.com/token') {
      if ((body as Record<string, string>).refresh_token === 'revoked') return Response.json({ error: 'invalid_grant' }, { status: 400 });
      tokens += 1;
      return Response.json({ access_token: `at-${tokens}`, expires_in: 3600 });
    }
    const m = /\/calendar\/v3\/calendars\/([^/]+)\/events/.exec(url);
    if (m && method === 'GET') return Response.json({ timeZone: 'America/Los_Angeles', items: events[decodeURIComponent(m[1] as string)] ?? [] });
    if (m && method === 'POST') return Response.json({ id: 'evt-1', htmlLink: 'https://calendar.google.com/event?eid=1' });
    if (/\/calendars$/.test(url) && method === 'POST') return Response.json({ id: 'shared-123@group.calendar.google.com' });
    if (/\/acl\?/.test(url)) return Response.json({ id: 'user:jansen@example.com', role: 'writer' });
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls, tokens: () => tokens };
}

describe('Google Calendar client', () => {
  it('loads the connection from the file, with env winning (the hosted HQ)', () => {
    const file = join(dir, 'google-calendar.json');
    writeFileSync(file, JSON.stringify({ clientId: 'cid', refreshToken: 'rt', account: 'roman@example.com', owner: 'roman', shared: { id: 'sh1', name: 'AutoInherit HQ', sharedWith: ['jansen@example.com'] } }));
    expect(loadGoogleCalendarConfig(file, {})).toMatchObject({ clientId: 'cid', refreshToken: 'rt', owner: 'roman', shared: { id: 'sh1', name: 'AutoInherit HQ' } });
    expect(loadGoogleCalendarConfig(file, { AIOS_GOOGLE_REFRESH_TOKEN: 'from-env', AIOS_GOOGLE_SHARED_CALENDAR_ID: 'sh2' })).toMatchObject({ refreshToken: 'from-env', shared: { id: 'sh2', name: 'AutoInherit HQ' } });
    expect(loadGoogleCalendarConfig(join(dir, 'missing.json'), {})).toBeNull();
  });

  it('refreshes the token once, maps events to counts and domains, and reports a revoked sign-in', async () => {
    const google = fakeGoogle({
      primary: [
        { id: 'a', summary: 'Demo with Reno Law', start: { dateTime: '2026-12-04T14:00:00-08:00' }, end: { dateTime: '2026-12-04T14:30:00-08:00' }, attendees: [{ email: 'roman@example.com', self: true }, { email: 'pat@renolaw.com' }, { email: 'sam@renolaw.com', responseStatus: 'declined' }] },
        { id: 'b', summary: 'Holiday', start: { date: '2026-12-24' }, end: { date: '2026-12-25' }, transparency: 'transparent' },
        { id: 'c', status: 'cancelled', summary: 'Gone' },
      ],
    });
    const client = new GoogleCalendar({ clientId: 'cid', refreshToken: 'rt', account: 'roman@example.com' }, { fetchImpl: google.fetchImpl });
    const events = await client.events('primary', 0, Date.now() * 2, 'personal', 1, new Set(['example.com']));
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ id: 'g:a', kind: 'external', attendees: 2, externalAttendees: 1, calendar: 'personal' });
    expect(events[1]).toMatchObject({ allDay: true, kind: 'personal' });
    expect(JSON.stringify(events)).not.toContain('pat@');
    await client.events('primary', 0, 1, 'personal', 1);
    expect(google.tokens()).toBe(1); // cached
    expect(client.timeZone('primary')).toBe('America/Los_Angeles');
    const revoked = new GoogleCalendar({ clientId: 'cid', refreshToken: 'revoked' }, { fetchImpl: google.fetchImpl });
    await expect(revoked.events('primary', 0, 1, 'personal', 1)).rejects.toBeInstanceOf(GoogleAuthError);
  });

  it('writes events with no invitations, an hour long by default, and creates and shares a calendar', async () => {
    expect(eventBody({ title: 'Date', date: '2026-12-10', start: '19:00', timeZone: 'America/Los_Angeles' })).toEqual({
      summary: 'Date', start: { dateTime: '2026-12-10T19:00:00', timeZone: 'America/Los_Angeles' }, end: { dateTime: '2026-12-10T20:00:00', timeZone: 'America/Los_Angeles' },
    });
    expect(eventBody({ title: 'Launch', date: '2026-12-31', start: null, timeZone: 'UTC' })).toEqual({ summary: 'Launch', start: { date: '2026-12-31' }, end: { date: '2027-01-01' } });
    expect((eventBody({ title: 'Late', date: '2026-12-10', start: '23:30', timeZone: 'UTC' }) as { end: { dateTime: string } }).end.dateTime).toBe('2026-12-11T00:30:00');
    const google = fakeGoogle();
    const client = new GoogleCalendar({ clientId: 'cid', refreshToken: 'rt' }, { fetchImpl: google.fetchImpl });
    expect(await client.insert('primary', { title: 'Date', date: '2026-12-10', start: '19:00', timeZone: 'America/Los_Angeles' })).toEqual({ id: 'evt-1', htmlLink: 'https://calendar.google.com/event?eid=1' });
    const post = google.calls.find((c) => c.method === 'POST' && c.url.includes('/events'));
    expect(post?.url).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none');
    expect(post?.body).not.toHaveProperty('attendees');
    expect(await client.createCalendar('AutoInherit HQ', 'America/Los_Angeles')).toBe('shared-123@group.calendar.google.com');
    await client.share('shared-123@group.calendar.google.com', 'jansen@example.com');
    const acl = google.calls.find((c) => c.url.includes('/acl'));
    expect(acl?.url).toContain('/calendars/shared-123%40group.calendar.google.com/acl?sendNotifications=true');
    expect(acl?.body).toEqual({ role: 'writer', scope: { type: 'user', value: 'jansen@example.com' } });
  });
});

describe('connect script', () => {
  it('builds a PKCE sign-in for a desktop app with only the narrow calendar scopes', () => {
    const { verifier, challenge } = pkce();
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
    const url = new URL(authUrl({ clientId: 'cid.apps.googleusercontent.com', redirectUri: 'http://127.0.0.1:5555', challenge, state: 's1' }));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ response_type: 'code', code_challenge_method: 'S256', redirect_uri: 'http://127.0.0.1:5555', state: 's1', access_type: 'offline' });
    expect(url.searchParams.get('scope')?.split(' ')).toEqual(SCOPES);
    expect(SCOPES).not.toContain('https://www.googleapis.com/auth/calendar');
  });

  it('reads the downloaded client file, exchanges the code with the verifier and reads the e-mail', async () => {
    const path = join(dir, 'client_secret.json');
    writeFileSync(path, JSON.stringify({ installed: { client_id: 'cid', client_secret: 'csec' } }));
    expect(readClientFile(path)).toEqual({ clientId: 'cid', clientSecret: 'csec' });
    const google = fakeGoogle();
    const sent: Array<Record<string, string>> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      sent.push(Object.fromEntries(init.body as URLSearchParams));
      return google.fetchImpl(url, { ...init, body: init.body });
    }) as unknown as typeof fetch;
    await exchangeCode({ code: 'c1', verifier: 'v1', redirectUri: 'http://127.0.0.1:5555', clientId: 'cid', clientSecret: 'csec', fetchImpl });
    expect(sent[0]).toMatchObject({ grant_type: 'authorization_code', code: 'c1', code_verifier: 'v1', client_id: 'cid', client_secret: 'csec' });
    const payload = Buffer.from(JSON.stringify({ email: 'roman@example.com' })).toString('base64url');
    expect(emailFromIdToken(`x.${payload}.y`)).toBe('roman@example.com');
    expect(emailFromIdToken('garbage')).toBeNull();
  });

  it('accepts Google’s redirect on 127.0.0.1 only with the right state', async () => {
    const good = loopback({ state: 'right', timeoutMs: 5_000 });
    const base = await good.ready;
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const page = await fetch(`${base}/?state=right&code=abc`);
    expect(page.status).toBe(200);
    await expect(good.code).resolves.toBe('abc');
    const bad = loopback({ state: 'right', timeoutMs: 5_000 });
    const badBase = await bad.ready;
    const rejected = expect(bad.code).rejects.toThrow(/state mismatch/);
    await fetch(`${badBase}/?state=forged&code=abc`);
    await rejected;
  });
});

// A two-founder runtime connected (through env) to a fake Google.
const root = mkdtempSync(join(tmpdir(), 'aios-gcal-rt-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const project = join(root, 'venture');
mkdirSync(project, { recursive: true });
writeFileSync(join(project, 'README.md'), '# Venture\n');
execFileSync('git', ['init', '-q'], { cwd: project });
execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'add', '--', 'README.md'], { cwd: project });
execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'init'], { cwd: project });
writeFileSync(join(root, 'aios.config.json'), JSON.stringify({
  owner: 'Roman', callsign: 'Boss',
  projects: [{ id: 'venture', name: 'Venture', path: project, tagline: 'Fixture', accent: '#00F0FF' }],
  services: [],
  team: {
    name: 'Venture HQ', venture: 'venture', local: 'roman',
    members: [{ id: 'roman', name: 'Roman', callsign: 'Boss' }, { id: 'jansen', name: 'Jansen', callsign: 'Chief' }],
  },
}));
const soon = new Date(Date.now() + 3 * 3_600_000);
const google = fakeGoogle({
  primary: [{ id: 'p1', summary: 'Demo with Reno Law', start: { dateTime: soon.toISOString() }, end: { dateTime: new Date(soon.getTime() + 1_800_000).toISOString() }, attendees: [{ email: 'roman@example.com' }, { email: 'pat@renolaw.com' }] }],
  'shared-1': [{ id: 's1', summary: 'Founders sync', start: { dateTime: soon.toISOString() }, attendees: [{ email: 'roman@example.com' }, { email: 'jansen@example.com' }] }],
});
const runtime = createRuntime({
  repoRoot: root,
  fetchImpl: google.fetchImpl,
  env: {
    OLLAMA_HOST: 'http://127.0.0.1:9', PATH: process.env.PATH,
    AIOS_GOOGLE_CLIENT_ID: 'cid', AIOS_GOOGLE_REFRESH_TOKEN: 'rt', AIOS_GOOGLE_ACCOUNT: 'roman@example.com', AIOS_GOOGLE_OWNER: 'roman',
    AIOS_GOOGLE_SHARED_CALENDAR_ID: 'shared-1', AIOS_GOOGLE_SHARED_CALENDAR_NAME: 'Venture HQ',
  },
});

async function run(text: string, member?: string): Promise<{ said: string; events: BrainEvent[] }> {
  const events: BrainEvent[] = [];
  await runtime.orchestratorFor(member).run({ text, source: 'text' }, (e) => events.push(BrainEventSchema.parse(e)), new AbortController().signal);
  return { said: events.flatMap((e) => (e.type === 'say' ? [e.text] : [])).join(' '), events };
}
async function approve(event: BrainEvent | undefined, member?: string): Promise<string> {
  if (event?.type !== 'approval') throw new Error('no approval card');
  const events: BrainEvent[] = [];
  await runtime.orchestratorFor(member).decide({ approvalId: event.approval.id, argsHash: event.approval.argsHash, decision: 'approve', source: 'click' }, (e) => events.push(BrainEventSchema.parse(e)), new AbortController().signal);
  return events.flatMap((e) => (e.type === 'say' ? [e.text] : [])).join(' ');
}

describe('runtime: personal and shared Google calendars', () => {
  it('reads both calendars and says which is which', async () => {
    const { said, events } = await run("what's on my calendar");
    // The fixture meeting is three hours out, which late in the evening is tomorrow.
    expect(said).toMatch(/prospect meeting|Nothing with prospects today, Boss; the next is .*Demo with Reno Law/);
    const table = events.find((e) => e.type === 'artifact' && e.artifact.title.startsWith('Calendar'));
    expect(table?.type === 'artifact' && table.artifact.body).toMatch(/Demo with Reno Law\tpersonal\texternal/);
    expect(table?.type === 'artifact' && table.artifact.body).toMatch(/Founders sync\tshared\tinternal/);
    expect((await runtime.status()).insight?.calendars).toEqual(['Google · personal (roman@example.com)', 'Google · shared “Venture HQ”']);
  });

  it('adds to the personal calendar only after authorization, exactly as shown on the card', async () => {
    const asked = await run('add my date on Thursday at 7 to my calendar');
    const card = asked.events.find((e) => e.type === 'approval');
    expect(card?.type === 'approval' && card.approval.effects[0]).toMatch(/^Adds “Date” to Roman's personal Google Calendar \(roman@example\.com\): Thu, \w{3} \d{1,2}, 7:00\s?PM–8:00\s?PM$/);
    expect(asked.said).toMatch(/Date, \w+.*at 7\s?PM, on your personal calendar, Boss\? Say “authorize” to add it\./);
    expect(google.calls.some((c) => c.method === 'POST' && c.url.includes('/events'))).toBe(false);
    expect(await approve(card)).toMatch(/^Added to your personal calendar, Boss: Date, /);
    const post = google.calls.find((c) => c.method === 'POST' && c.url.includes('/calendars/primary/events'));
    expect(post?.body).toMatchObject({ summary: 'Date', start: { timeZone: 'America/Los_Angeles' } });
    expect((post?.body as { start: { dateTime: string } }).start.dateTime).toMatch(/T19:00:00$/);
  });

  it('lets the co-founder add to the shared calendar but not to the owner’s personal one', async () => {
    const refused = await run('add the demo prep on Monday at 9 to my calendar', 'jansen');
    expect(refused.said).toMatch(/Only Roman's personal calendar is connected/);
    const asked = await run('put the Reno demo on the shared calendar Friday at 2', 'jansen');
    const card = asked.events.find((e) => e.type === 'approval');
    expect(card?.type === 'approval' && card.approval.effects[0]).toMatch(/^Adds “Reno demo” to the shared “Venture HQ” calendar: /);
    expect(await approve(card, 'jansen')).toMatch(/^Added to the Venture HQ calendar, Chief: Reno demo/);
    expect(google.calls.some((c) => c.method === 'POST' && c.url.includes('/calendars/shared-1/events'))).toBe(true);
  });

  it('asks for a day when none was given', async () => {
    expect((await run('add the board meeting to the shared calendar')).said).toMatch(/Which day, Boss\?/);
  });
});

describe("each founder's laptop", () => {
  it('acts as the founder AIOS_LOCAL_MEMBER names, and refuses a name that is not on the team', async () => {
    const env = { OLLAMA_HOST: 'http://127.0.0.1:9', PATH: process.env.PATH };
    const jansen = createRuntime({ repoRoot: root, dataDir: mkdtempSync(join(tmpdir(), 'aios-jansen-')), env: { ...env, AIOS_LOCAL_MEMBER: 'Jansen' } });
    expect(jansen.config.team?.local).toBe('jansen');
    const status = await jansen.status();
    expect(status.team?.me).toBe('jansen');
    expect(status.owner).toBe('Roman'); // the config's owner name is unchanged; the speaker is Jansen
    const events: BrainEvent[] = [];
    await jansen.orchestrator.run({ text: 'tell Roman the pilot terms are ready', source: 'text' }, (e) => events.push(BrainEventSchema.parse(e)), new AbortController().signal);
    expect(jansen.team?.list().at(-1)).toMatchObject({ from: 'jansen', to: 'roman', text: 'The pilot terms are ready' });
    jansen.scheduler.dispose();
    expect(() => createRuntime({ repoRoot: root, dataDir: mkdtempSync(join(tmpdir(), 'aios-typo-')), env: { ...env, AIOS_LOCAL_MEMBER: 'jansn' } })).toThrow(/not a team member/);
  });
});
