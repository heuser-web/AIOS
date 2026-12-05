import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  buildingToday,
  buildVsSell,
  callList,
  CommitmentStore,
  crmOrigin,
  dailyQuota,
  digest,
  gatherInsight,
  killCountdown,
  killReview,
  LedgerStore,
  ledgerRow,
  quotaCheck,
  sellingRoutines,
  teamChannelsFromEnv,
  TeamNotifier,
  teammateBehind,
  touchesTodayOf,
  workdaysLeft,
  type LedgerRow,
} from '@aios/agents';
import { SalesFeedSchema, type AiosConfig, type PortfolioService, type PortfolioSnapshot, type SalesFeed, type SalesPlanFirm } from '@aios/portfolio';

/* Every firm below is fictional. */

const dir = mkdtempSync(join(tmpdir(), 'aios-selling-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const members = [
  { id: 'roman', name: 'Roman', fullName: 'Roman Heuser', callsign: 'Boss', role: 'Co-founder', aliases: [] },
  { id: 'jansen', name: 'Jansen', callsign: 'Jansen', role: 'Co-founder', aliases: ['jensen'] },
];
const config = { team: { name: 'AutoInherit HQ', venture: 'autoinherit', local: 'roman', members } } as unknown as AiosConfig;

function firm(id: number, over: Partial<SalesPlanFirm> = {}): SalesPlanFirm {
  return { id, firm: `Fabrikam Trust ${id}`, city: 'Reno', state: 'NV', segment: 'estate_attorney', band: 'A', stage: 'lead', nextStepAt: null, overdue: false, url: `https://crm.example/crm/firms/${id}`, ...over };
}

function feed(over: { today?: string; weekStart?: string; done?: number; target?: number; teamWeek?: number; today_touches?: number | null; daysLeft?: number; conversations?: number; pilot?: number; paying?: number; plan?: boolean } = {}): SalesFeed {
  const today = over.today ?? '2026-12-04';
  const done = over.done ?? 0;
  const f: SalesFeed = {
    version: 1, generatedAt: `${today}T18:00:00Z`, today, tz: 'America/Los_Angeles', member: 'Roman Heuser',
    killCriterion: {
      deadline: '2026-12-14', startDate: '2026-10-08', daysLeft: over.daysLeft ?? 10,
      conversations: { total: over.conversations ?? 0, target: 20, attorneys: over.conversations ?? 0, advisors: 0, behindBy: 18, neededPerWeek: 14, recentPerWeek: 0, pace: '18 behind the line' },
      pilot: { best: over.pilot ?? 0, target: 10, firms: over.pilot ? [{ name: 'Contoso Estate Law', status: 'Day 9 of 30', clientsConnected: over.pilot, targetClients: 10 }] : [] },
      paying: { count: over.paying ?? 0, target: 1, monthlyUsd: over.paying ? 400 : 0, firms: over.paying ? ['Contoso Estate Law'] : [] },
    },
    pipeline: { lead: 268, contacted: 0, conversation: 0, demo: 0, pilot: 0, paying: 0, parked: 0, lost: 0 },
    touches: { thisWeek: over.teamWeek ?? done, total: 10 + (over.teamWeek ?? done) },
    mine: { weekStart: over.weekStart ?? '2026-11-30', conversations: { done: 0, target: 7 }, touches: { done, target: over.target ?? 35 } },
    inbound: { newLeads: 0 },
    recentMoves: [],
  };
  if (over.plan !== false) {
    f.plan = {
      date: today, outreachPerDay: 5, touchesToday: over.today_touches ?? 0,
      outreach: [firm(1), firm(2), firm(3)], due: [firm(9, { stage: 'contacted', nextStepAt: '2026-12-02', overdue: true })], dueCount: 1, drafts: 1,
    };
  }
  return f;
}

function snapshot(f: SalesFeed | null): PortfolioSnapshot {
  return {
    generatedAt: 0, owner: 'Roman', callsign: 'Boss', services: [], deadlines: [],
    feeds: { investing: null, sales: f ? { project: 'autoinherit', ok: true, checkedAt: 0, feed: f } : null },
    projects: [],
  } as unknown as PortfolioSnapshot;
}

function portfolio(get: () => SalesFeed | null): PortfolioService {
  return { snapshot: async () => snapshot(get()), project: (id: string) => (id === 'autoinherit' ? { name: 'AutoInherit' } : undefined), config } as unknown as PortfolioService;
}

describe('the sales link plan', () => {
  it('parses with and without the plan (older CRMs omit it)', () => {
    expect(SalesFeedSchema.parse(feed()).plan?.outreach).toHaveLength(3);
    expect(SalesFeedSchema.parse(feed({ plan: false })).plan).toBeUndefined();
  });
});

describe('the daily quota', () => {
  it('spreads what is left of the week over the weekdays left, capped at twice a normal day', () => {
    expect(workdaysLeft('2026-11-30', '2026-11-30')).toBe(5);
    expect(workdaysLeft('2026-12-03', '2026-11-30')).toBe(2);
    expect(workdaysLeft('2026-12-05', '2026-11-30')).toBe(1); // a Saturday still counts as one day
    // Wednesday, 7 of 35 done before today: 28 over three days.
    expect(dailyQuota(feed({ today: '2026-12-02', done: 9, today_touches: 2 }))).toMatchObject({ target: 10, done: 2, weekDone: 9, capped: false });
    // Friday with nothing done: 35 would be absurd; twice a normal day is the ask.
    expect(dailyQuota(feed())).toMatchObject({ target: 14, done: 0, capped: true });
    // No weekly target: the CRM's new-firm deal.
    expect(dailyQuota(feed({ target: 0 }))).toMatchObject({ target: 5 });
    expect(dailyQuota(feed({ target: 0, plan: false }))).toBeNull();
  });

  it("counts today's touches from the ledger when the CRM doesn't send them", () => {
    const ledger = new LedgerStore(join(dir, 'ledger-today.json'));
    const morning = ledgerRow({ now: new Date(2026, 11, 2, 8).getTime(), snapshot: snapshot(feed({ today: '2026-12-02', done: 4, plan: false })), ventures: ['autoinherit'], members });
    ledger.record(morning);
    const later = ledger.record(ledgerRow({ now: new Date(2026, 11, 2, 15).getTime(), snapshot: snapshot(feed({ today: '2026-12-02', done: 7, plan: false })), ventures: ['autoinherit'], members }));
    expect(later.dayStart?.mineTouchesWeek).toBe(4);
    expect(touchesTodayOf(later)).toBe(3);
    expect(dailyQuota(feed({ today: '2026-12-02', done: 7, plan: false }), later)?.done).toBe(3);
    // The other founder's week is the team's count minus the link owner's.
    const team = ledgerRow({ now: 0, snapshot: snapshot(feed({ done: 4, teamWeek: 9 })), ventures: ['autoinherit'], members });
    expect(team.team?.roman?.touchesWeek).toBe(4);
    expect(team.team?.jansen?.touchesWeek).toBe(5);
  });
});

describe('the call list, the checks and the alarm', () => {
  it('names firms privately and only counts publicly', () => {
    const f = feed();
    const list = callList(f, dailyQuota(f));
    expect(list?.lines.join('\n')).toContain('Fabrikam Trust 9 — Reno, NV (A), overdue https://crm.example/crm/firms/9');
    expect(list?.lines.join('\n')).toContain('1 touch started and never logged');
    expect(list?.publicLines.join('\n')).toBe('• Today: 1 follow-up and 3 new firms on your CRM list; 14 touches today (0/35 this week)');
    expect(list?.publicLines.join('\n')).not.toMatch(/Fabrikam|crm\.example/);
    expect(callList(feed({ plan: false }), null)).toBeNull();
  });

  it('a laptop CRM is not a link anyone else can open', () => {
    expect(crmOrigin(feed())).toBe('https://crm.example');
    const local = feed();
    local.plan!.outreach = [firm(1, { url: 'http://localhost:3000/crm/firms/1' })];
    expect(crmOrigin(local)).toBeNull();
  });

  it('checks the quota at five, and is quiet once it is met', () => {
    const f = feed({ today: '2026-12-02', done: 3, today_touches: 3 });
    const check = quotaCheck(f, dailyQuota(f), 'Boss');
    expect(check?.text).toBe('Boss, 3 of 12 outreach touches today with 10 days to 2026-12-14. 9 more before you stop; start with Fabrikam Trust 9 in Reno.');
    expect(check?.publicText).not.toMatch(/Fabrikam/);
    const met = feed({ today: '2026-12-02', done: 12, today_touches: 12 });
    expect(quotaCheck(met, dailyQuota(met), 'Boss')).toBeNull();
  });

  it('objects when the day goes into code and none into outreach', () => {
    const row: LedgerRow = { date: '2026-12-04', at: 0, code: { autoinherit: { branch: 'CRM', commits7d: 2, commits30d: 9, lastCommitAt: '2026-12-04T11:00:00-08:00', dirty: 0, mainAhead: 41, claudeSessions: 33, claudeSessions7d: null } }, dayStart: { claudeSessions: { autoinherit: 30 } } };
    const building = buildingToday(row, 'autoinherit', '2026-12-04');
    expect(building).toEqual({ sessions: 3, commit: true });
    const f = feed();
    expect(buildVsSell(f, dailyQuota(f), building, 'AutoInherit', 'Boss')?.text).toBe('Boss, 3 Claude sessions and a commit on AutoInherit today and no outreach logged. 0 of 20 conversations, 10 days left: log 14 touches before more code.');
    expect(buildVsSell(f, dailyQuota(f), { sessions: 1, commit: false }, 'AutoInherit', 'Boss')).toBeNull();
    const selling = feed({ done: 1, today_touches: 1 });
    expect(buildVsSell(selling, dailyQuota(selling), building, 'AutoInherit', 'Boss')).toBeNull();
  });

  it("tells when the other founder is behind the week's pace", () => {
    // Wednesday: Monday, Tuesday and today make 3 of 5 days of 35 → 21.
    expect(teammateBehind(feed({ today: '2026-12-02' }), 4)).toEqual({ expected: 21, done: 4 });
    expect(teammateBehind(feed({ today: '2026-12-02' }), 30)).toBeNull();
    expect(teammateBehind(feed({ today: '2026-12-05' }), 0)).toBeNull(); // weekend
  });
});

describe('the kill-criterion review', () => {
  const rows: LedgerRow[] = [
    { date: '2026-12-01', at: 0, quota: { target: 7, done: 7 }, code: { autoinherit: { branch: 'CRM', commits7d: 2, commits30d: 9, lastCommitAt: null, dirty: 0, mainAhead: 41, claudeSessions: 20, claudeSessions7d: null } } },
    { date: '2026-12-02', at: 0, quota: { target: 7, done: 0 }, code: { autoinherit: { branch: 'CRM', commits7d: 2, commits30d: 9, lastCommitAt: null, dirty: 0, mainAhead: 41, claudeSessions: 31, claudeSessions7d: null } } },
  ];

  it('says the test was not run when the conversations never happened', () => {
    const r = killReview(feed({ daysLeft: 0 }), rows, 'AutoInherit', 'autoinherit', 'Jansen');
    expect(r.verdict).toBe('untested');
    expect(r.headline).toBe('The test was not run: 0 of 20 conversations, best pilot 0 of 10 clients.');
    expect(r.report).toContain('Daily touch quota kept on 1 of 2 weekdays AIOS recorded');
    expect(r.report).toContain('11 Claude sessions on AutoInherit in the window');
    expect(r.report).toContain('Extend 4 weeks to Monday, January 11, 2027');
    expect(r.spoken).toContain('decide it with Jansen today');
    expect(r.publicText).not.toMatch(/Contoso/);
  });

  it('applies the rule: revisit, continue on a paying firm, or met', () => {
    expect(killReview(feed({ conversations: 20, pilot: 10 }), [], 'AutoInherit', null).verdict).toBe('revisit');
    expect(killReview(feed({ conversations: 20, pilot: 10 }), [], 'AutoInherit', null).report).toContain('revisit in 90 days, on Sunday, March 14, 2027');
    expect(killReview(feed({ conversations: 12, paying: 1 }), [], 'AutoInherit', null).verdict).toBe('paying');
    expect(killReview(feed({ conversations: 20, pilot: 10, paying: 1 }), [], 'AutoInherit', null).verdict).toBe('met');
  });

  it('counts down three days and one day out', () => {
    expect(killCountdown(feed({ daysLeft: 3 }), 'Boss')?.text).toContain('Three days to 2026-12-14');
    expect(killCountdown(feed({ daysLeft: 1 }), 'Boss')?.text).toContain('Tomorrow is 2026-12-14');
    expect(killCountdown(feed({ daysLeft: 2 }), 'Boss')).toBeNull();
  });
});

describe('the morning digest', () => {
  it("carries today's list privately and counts publicly", async () => {
    const insight = await gatherInsight({ config }, snapshot(feed()), { owner: 'roman', now: new Date(2026, 11, 4, 8).getTime() });
    const d = digest(insight, (id) => (id === 'autoinherit' ? 'AutoInherit' : id), { me: 'roman' });
    expect(d.text).toContain("• Today's list: 14 touches today (0/35 this week)");
    expect(d.text).toContain('Fabrikam Trust 1');
    expect(d.publicText).toContain('1 follow-up and 3 new firms');
    expect(d.publicText).not.toMatch(/Fabrikam/);
  });
});

describe('teammate pushes', () => {
  it('only for named team members with a real address, only on a Mac', () => {
    const exec = async () => {};
    const env = { AIOS_NOTIFY_TEAM_IMESSAGE: 'jansen=+1 555 010 0199, stranger=+15550100, roman=not a number' };
    const channels = teamChannelsFromEnv({ env, platform: 'darwin', exec, members: ['jansen', 'roman'] });
    expect([...channels.keys()]).toEqual(['jansen']);
    expect(channels.get('jansen')?.label).toBe('iMessage to jansen (•••0199)');
    expect(teamChannelsFromEnv({ env, platform: 'linux', exec, members: ['jansen'] }).size).toBe(0);
    expect(teamChannelsFromEnv({ env, platform: 'darwin', hosted: true, exec, members: ['jansen'] }).size).toBe(0);
  });

  it('sends each key once, across restarts, and holds during quiet hours', async () => {
    const sent: string[][] = [];
    const exec = async (_file: string, args: readonly string[]) => void sent.push([...args]);
    const channels = teamChannelsFromEnv({ env: { AIOS_NOTIFY_TEAM_IMESSAGE: 'jansen=jansen@example.com' }, platform: 'darwin', exec, members: ['jansen'] });
    const file = join(dir, 'team-pushes.json');
    let hour = 9;
    const make = () => new TeamNotifier(channels, { file, clock: () => new Date(2026, 11, 4, hour).getTime() });
    expect(await make().send('jansen', 'k1', 'AIOS', 'hello')).toBe('sent');
    expect(await make().send('jansen', 'k1', 'AIOS', 'hello')).toBe('duplicate');
    hour = 23;
    expect(await make().send('jansen', 'k2', 'AIOS', 'late')).toBe('quiet-hours');
    expect(await make().send('roman', 'k3', 'AIOS', 'x')).toBe('no-channel');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.slice(-2)).toEqual(['AIOS\nhello', 'jansen@example.com']);
  });
});

describe('the selling routines', () => {
  it('opens the quota as a promise, checks it at five, texts the other founder, and settles it the next day', async () => {
    let current: SalesFeed | null = feed({ today: '2026-12-02', done: 0, teamWeek: 2 });
    let now = new Date(2026, 11, 2, 9, 0).getTime();
    const ledger = new LedgerStore(join(dir, 'ledger-routines.json'));
    const commitments = new CommitmentStore(join(dir, 'commitments.json'), () => now);
    const texts: string[] = [];
    const team = new TeamNotifier(
      teamChannelsFromEnv({ env: { AIOS_NOTIFY_TEAM_IMESSAGE: 'jansen=+15550100199' }, platform: 'darwin', exec: async (_f, args) => void texts.push(String(args[args.length - 2])), members: ['jansen'] }),
      { file: join(dir, 'team-routine.json'), clock: () => now },
    );
    const [watch] = sellingRoutines({ config, portfolio: portfolio(() => current), ledger, commitments, team, callsign: 'Boss', owner: 'roman', morningHour: 8, now: () => now });

    const morning = await watch!.run();
    expect(morning.summary).toBe('0/12 touches today · texted Jansen');
    expect(morning.interrupts).toEqual([]);
    expect(commitments.dueToday('roman', '2026-12-02').map((c) => c.text)).toEqual(['Log 12 outreach touches today']);
    expect(texts[0]).toContain('Jansen, 0 of 20 conversations with 10 days to 2026-12-14. Your firms for today are in the CRM under Today: https://crm.example/crm. Your touches this week: 2.');
    expect(texts[0]).not.toMatch(/Fabrikam/);

    now = new Date(2026, 11, 2, 17, 30).getTime();
    const evening = await watch!.run();
    expect(evening.interrupts?.map((i) => i.key)).toEqual(['quota-2026-12-02']);
    expect(evening.interrupts?.[0]?.publicText).not.toMatch(/Fabrikam/);
    expect(texts[1]).toBe('AIOS · AutoInherit\nJansen, 2 outreach touches from you this week; the pace is 21 by tonight. 10 days to 2026-12-14. https://crm.example/crm');
    expect(ledger.list().find((r) => r.date === '2026-12-02')?.quota).toEqual({ target: 12, done: 0 });

    // Next morning: yesterday's quota closes as missed instead of nagging as overdue.
    now = new Date(2026, 11, 3, 9, 0).getTime();
    current = feed({ today: '2026-12-03', done: 12, today_touches: 12 });
    const next = await watch!.run();
    expect(commitments.list({ owner: 'roman', status: 'dropped' }).map((c) => c.due)).toEqual(['2026-12-02']);
    expect(commitments.overdue('roman', '2026-12-03')).toEqual([]);
    expect(next.summary).toMatch(/^12\/\d+ touches today/);
  });

  it('stays quiet without a sales link, on a stale link and at the weekend', async () => {
    const ledger = new LedgerStore(null);
    const run = async (f: SalesFeed | null, at: Date) => (await sellingRoutines({ config, portfolio: portfolio(() => f), ledger, callsign: 'Boss', owner: 'roman', now: () => at.getTime() })[0]!.run());
    expect((await run(null, new Date(2026, 11, 2, 18))).summary).toBe('No sales link: no quota to watch');
    expect((await run(feed({ today: '2026-12-01' }), new Date(2026, 11, 2, 18))).summary).toBe('The sales link still reads 2026-12-01');
    const weekend = await run(feed({ today: '2026-12-05' }), new Date(2026, 11, 5, 18));
    expect(weekend.interrupts).toEqual([]);
    expect(weekend.summary).toContain('weekend');
  });

  it('writes the review on the deadline and sends it once', async () => {
    const reviewsDir = join(dir, 'reviews');
    const [, review] = sellingRoutines({ config, portfolio: portfolio(() => feed({ today: '2026-12-14', daysLeft: 0 })), ledger: new LedgerStore(null), callsign: 'Boss', owner: 'roman', reviewsDir, now: () => new Date(2026, 11, 14, 9).getTime() });
    const out = await review!.run();
    expect(out.interrupts?.[0]).toMatchObject({ key: 'kill-review-2026-12-14', severity: 'critical', push: { kind: 'digest' } });
    const file = join(reviewsDir, 'kill-criterion-2026-12-14.md');
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toContain('# AutoInherit: kill-criterion review, 2026-12-14');
    expect(out.interrupts?.[0]?.publicText).toContain('Verdict: untested');
    // Before the morning: nothing.
    const [, early] = sellingRoutines({ config, portfolio: portfolio(() => feed({ daysLeft: 0 })), ledger: new LedgerStore(null), callsign: 'Boss', owner: 'roman', now: () => new Date(2026, 11, 14, 6).getTime() });
    expect((await early!.run()).interrupts).toEqual([]);
  });
});
