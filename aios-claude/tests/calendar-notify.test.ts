import { describe, expect, it } from 'vitest';
import { channelsFromEnv, Notifier, parseQuiet, type Channel, type Push } from '@aios/agents';
import { CalendarFeed, calendarEvents, calendarSources, expandRecurrence, isProspectMeeting, parseIcsDate, parseIcsEvents } from '@aios/portfolio';

const NOW = new Date(2026, 11, 4, 10, 0, 0).getTime(); // Friday 4 Dec 2026, 10:00 local

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:demo-1',
  'SUMMARY:Demo with the Reno firm',
  'DTSTART:20261204T190000Z',
  'DTEND:20261204T193000Z',
  'ORGANIZER;CN=Roman:mailto:roman@autoinherit.test',
  'ATTENDEE;CN=Roman;PARTSTAT=ACCEPTED:mailto:roman@autoinherit.test',
  'ATTENDEE;CN=Pat Lawyer;PARTSTAT=NEEDS-ACTION:mailto:pat@renolaw.com',
  'BEGIN:VALARM',
  'DESCRIPTION:Reminder',
  'TRIGGER:-PT10M',
  'END:VALARM',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:sync-1',
  'SUMMARY:Founders sync',
  'DTSTART;TZID=America/Los_Angeles:20261123T090000',
  'DTEND;TZID=America/Los_Angeles:20261123T093000',
  'RRULE:FREQ=WEEKLY;BYDAY=MO,TH;COUNT=6',
  'EXDATE;TZID=America/Los_Angeles:20261130T090000',
  'ORGANIZER:mailto:roman@autoinherit.test',
  'ATTENDEE:mailto:roman@autoinherit.test',
  'ATTENDEE:mailto:jansen@autoinherit.test',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:sync-1',
  'RECURRENCE-ID;TZID=America/Los_Angeles:20261203T090000',
  'SUMMARY:Founders sync (moved)',
  'DTSTART;TZID=America/Los_Angeles:20261203T140000',
  'DTEND;TZID=America/Los_Angeles:20261203T143000',
  'ORGANIZER:mailto:roman@autoinherit.test',
  'ATTENDEE:mailto:roman@autoinherit.test',
  'ATTENDEE:mailto:jansen@autoinherit.test',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:call-1',
  'SUMMARY:Call with estate attorney',
  'DTSTART:20261202T180000Z',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:gone-1',
  'SUMMARY:Cancelled pitch',
  'STATUS:CANCELLED',
  'DTSTART:20261205T180000Z',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:holiday',
  'SUMMARY:Office closed for the',
  '  holidays',
  'DTSTART;VALUE=DATE:20261224',
  'TRANSP:TRANSPARENT',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe('calendar (.ics)', () => {
  it('parses UTC, zoned and all-day times and unfolds long lines', () => {
    expect(parseIcsDate('20261204T190000Z', '')?.at).toBe(Date.UTC(2026, 11, 4, 19));
    // 9:00 in Los Angeles in winter is 17:00 UTC.
    expect(parseIcsDate('20261123T090000', 'TZID=America/Los_Angeles')?.at).toBe(Date.UTC(2026, 10, 23, 17));
    expect(parseIcsDate('20261224', 'VALUE=DATE')).toEqual({ at: new Date(2026, 11, 24).getTime(), allDay: true });
    const raw = parseIcsEvents(ICS);
    expect(raw.find((e) => e.uid === 'holiday')?.summary).toBe('Office closed for the holidays');
    // The alarm's DESCRIPTION never leaks into the event.
    expect(raw.find((e) => e.uid === 'demo-1')?.summary).toBe('Demo with the Reno firm');
  });

  it('expands weekly rules with BYDAY, COUNT and EXDATE', () => {
    const start = parseIcsDate('20261123T090000', 'TZID=America/Los_Angeles')?.at as number;
    const exdate = parseIcsDate('20261130T090000', 'TZID=America/Los_Angeles')?.at as number;
    const all = expandRecurrence(start, 'FREQ=WEEKLY;BYDAY=MO,TH;COUNT=6', 0, Number.MAX_SAFE_INTEGER, [exdate]);
    // Six occurrences (Mon 23, Thu 26, Mon 30, Thu 3, Mon 7, Thu 10), one excluded.
    expect(all.map((t) => new Date(t).getDate())).toEqual([23, 26, 3, 7, 10]);
  });

  it('classifies meetings by who is invited, applies overrides and drops cancellations', () => {
    const events = calendarEvents([{ text: ICS, source: 1 }], { now: NOW });
    const byTitle = (title: string) => events.filter((e) => e.title === title);
    const demo = byTitle('Demo with the Reno firm')[0];
    expect(demo).toMatchObject({ kind: 'external', externalAttendees: 1, attendees: 2, source: 1 });
    expect(isProspectMeeting(demo as NonNullable<typeof demo>)).toBe(true);
    // No invitees, but the title says it is selling.
    expect(byTitle('Call with estate attorney')[0]?.kind).toBe('sales');
    // Founders only: internal. Thursday the 3rd was moved to 14:00, so only the override remains for that day.
    expect(byTitle('Founders sync').every((e) => e.kind === 'internal')).toBe(true);
    expect(byTitle('Founders sync').some((e) => new Date(e.start).getDate() === 3)).toBe(false);
    expect(byTitle('Founders sync (moved)')).toHaveLength(1);
    expect(byTitle('Cancelled pitch')).toHaveLength(0);
    expect(byTitle('Office closed for the holidays')[0]).toMatchObject({ allDay: true, kind: 'personal' });
  });

  it('reads configured sources and never repeats a secret address in an error', async () => {
    expect(calendarSources('webcal://example.com/a.ics, https://example.com/b.ics\n/tmp/c.ics')).toEqual(['https://example.com/a.ics', 'https://example.com/b.ics', '/tmp/c.ics']);
    const secret = 'https://calendar.example.com/ical/roman%40x/private-SECRETTOKEN/basic.ics';
    const ok = 'https://calendar.example.com/ok.ics';
    const feed = new CalendarFeed({
      sources: [secret, ok],
      now: () => NOW,
      fetchImpl: (async (url: string) => (url === ok ? new Response(ICS, { status: 200 }) : new Response('nope', { status: 404 }))) as unknown as typeof fetch,
    });
    const snap = await feed.snapshot();
    expect(snap.ok).toBe(true);
    expect(snap.read).toBe(1);
    expect(snap.detail).toBe('calendar 1 answered 404');
    expect(JSON.stringify(snap)).not.toContain('SECRETTOKEN');
    expect(snap.events.every((e) => e.source === 2)).toBe(true);
  });
});

function recorder(id: string, trust: Channel['trust']): Channel & { got: Array<{ title: string; text: string }> } {
  const got: Array<{ title: string; text: string }> = [];
  return { id, label: id, trust, got, send: async (title, text) => void got.push({ title, text }) };
}

const push = (over: Partial<Push> = {}): Push => ({ key: 'k', title: 'J.A.R.V.I.S.', text: 'Reno Law moved to Demo.', publicText: 'A firm moved to Demo.', severity: 'warn', kind: 'interrupt', ...over });

describe('push notifications', () => {
  it('sends private channels the full text and third parties the public text', async () => {
    const mac = recorder('mac', 'private');
    const ntfy = recorder('ntfy', 'third-party');
    const notifier = new Notifier([mac, ntfy], { clock: () => NOW, quiet: null });
    const result = await notifier.push(push(), { hudOpen: false });
    expect(result.sent.sort()).toEqual(['mac', 'ntfy']);
    expect(mac.got[0]?.text).toBe('Reno Law moved to Demo.');
    expect(ntfy.got[0]?.text).toBe('A firm moved to Demo.');
  });

  it('respects the level, an open HUD, quiet hours and the hourly limit; critical and digests get through', async () => {
    const channel = recorder('mac', 'private');
    const late = new Date(2026, 11, 4, 23, 30).getTime();
    let clock = NOW;
    const notifier = new Notifier([channel], { clock: () => clock, maxPerHour: 2 });
    expect((await notifier.push(push({ severity: 'info' }), { hudOpen: false })).skipped).toBe('level');
    expect((await notifier.push(push(), { hudOpen: true })).skipped).toBe('hud-open');
    expect((await notifier.push(push({ kind: 'digest', severity: 'info' }), { hudOpen: true })).sent).toEqual(['mac']);
    expect((await notifier.push(push(), { hudOpen: false })).sent).toEqual(['mac']);
    expect((await notifier.push(push(), { hudOpen: false })).skipped).toBe('rate-limit');
    expect((await notifier.push(push({ severity: 'critical' }), { hudOpen: false })).sent).toEqual(['mac']);
    clock = late + 2 * 3_600_000; // 01:30, inside the default 22–7 quiet window
    expect((await notifier.push(push(), { hudOpen: false })).skipped).toBe('quiet-hours');
    expect((await new Notifier([], {}).push(push(), { hudOpen: false })).skipped).toBe('not-configured');
    expect(parseQuiet('off')).toBeNull();
    expect(parseQuiet('23-6')).toEqual([23, 6]);
  });

  it('configures only what the environment asks for, and passes Mac text as arguments', async () => {
    expect(channelsFromEnv({ env: {}, platform: 'darwin' })).toHaveLength(0);
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    const channels = channelsFromEnv({
      env: { AIOS_NOTIFY_MAC: '1', AIOS_NOTIFY_IMESSAGE: '+15551234567', AIOS_NOTIFY_NTFY_URL: 'https://ntfy.sh/aios-roman-x7y8z9', AIOS_TELEGRAM_BOT_TOKEN: 'bad', AIOS_TELEGRAM_CHAT_ID: '42' },
      platform: 'darwin',
      exec: async (file, args) => void calls.push({ file, args }),
      fetchImpl: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
    });
    expect(channels.map((c) => `${c.id}:${c.trust}`)).toEqual(['mac:private', 'imessage:private', 'ntfy:third-party']);
    expect(channels.find((c) => c.id === 'imessage')?.label).toBe('iMessage to •••4567');
    await channels[0]?.send('Title', '-rf "quoted" text', 'warn');
    expect(calls[0]?.file).toBe('/usr/bin/osascript');
    const args = calls[0]?.args ?? [];
    // The text arrives as data after "--", never spliced into the script.
    expect(args.slice(args.indexOf('--'))).toEqual(['--', '-rf "quoted" text', 'Title']);
    expect(args.filter((a) => a !== '--' && a.includes('quoted'))).toHaveLength(1);
    // A hosted server or another OS has no Mac channels.
    expect(channelsFromEnv({ env: { AIOS_NOTIFY_MAC: '1' }, platform: 'linux' })).toHaveLength(0);
    expect(channelsFromEnv({ env: { AIOS_NOTIFY_MAC: '1' }, platform: 'darwin', hosted: true })).toHaveLength(0);
  });
});
