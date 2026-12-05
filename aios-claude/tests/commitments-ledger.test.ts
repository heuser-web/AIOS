import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  adviceFrom,
  CommitmentStore,
  LedgerStore,
  ledgerRow,
  ledgerTrends,
  parseDue,
  similarity,
  splitDue,
  spokenDue,
  trendSentence,
  type LedgerRow,
} from '@aios/agents';
import type { PortfolioSnapshot, SalesFeed } from '@aios/portfolio';

const dir = mkdtempSync(join(tmpdir(), 'aios-commit-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Friday 4 December 2026, 10:00 local.
const FRIDAY = new Date(2026, 11, 4, 10, 0, 0);

describe('due dates', () => {
  it('resolves relative phrases against today', () => {
    expect(parseDue('today', FRIDAY)).toBe('2026-12-04');
    expect(parseDue('tomorrow morning', FRIDAY)).toBe('2026-12-05');
    expect(parseDue('by Friday', FRIDAY)).toBe('2026-12-04'); // it is Friday
    expect(parseDue('monday', FRIDAY)).toBe('2026-12-07');
    expect(parseDue('next tuesday', FRIDAY)).toBe('2026-12-08');
    expect(parseDue('this week', FRIDAY)).toBe('2026-12-04');
    expect(parseDue('next week', FRIDAY)).toBe('2026-12-11');
    expect(parseDue('end of the month', FRIDAY)).toBe('2026-12-31');
    expect(parseDue('in 3 days', FRIDAY)).toBe('2026-12-07');
    expect(parseDue('in two weeks', FRIDAY)).toBe('2026-12-18');
    expect(parseDue('Dec 10th', FRIDAY)).toBe('2026-12-10');
    expect(parseDue('January 5', FRIDAY)).toBe('2027-01-05');
    expect(parseDue('the 15th', FRIDAY)).toBe('2026-12-15');
    expect(parseDue('the 2nd', FRIDAY)).toBe('2027-01-02');
    expect(parseDue('2026-12-14', FRIDAY)).toBe('2026-12-14');
    expect(parseDue('12/20', FRIDAY)).toBe('2026-12-20');
    expect(parseDue('someday', FRIDAY)).toBeNull();
  });

  it('splits the task from its due phrase', () => {
    expect(splitDue('call the Reno firm by Friday', FRIDAY)).toEqual({ task: 'Call the Reno firm', due: '2026-12-04' });
    expect(splitDue('to send the pilot terms tomorrow', FRIDAY)).toEqual({ task: 'Send the pilot terms', due: '2026-12-05' });
    expect(splitDue('merge CRM into main before Monday', FRIDAY)).toEqual({ task: 'Merge CRM into main', due: '2026-12-07' });
    expect(splitDue('book ten demos', FRIDAY)).toEqual({ task: 'Book ten demos', due: null });
  });

  it('speaks dates the way a person would', () => {
    expect(spokenDue('2026-12-04', FRIDAY)).toBe('today');
    expect(spokenDue('2026-12-05', FRIDAY)).toBe('tomorrow');
    expect(spokenDue('2026-12-08', FRIDAY)).toBe('Tuesday');
    expect(spokenDue('2026-12-01', FRIDAY)).toBe('last Tuesday');
    expect(spokenDue('2026-12-24', FRIDAY)).toBe('December 24');
  });
});

describe('advice and similarity', () => {
  it('finds the next action an answer ends with', () => {
    expect(adviceFrom('The branch is 40 commits ahead. Production runs old code. Merge the CRM branch into main today.')).toBe('Merge the CRM branch into main today');
    expect(adviceFrom('Selling beats building now. Boss, book three attorney calls before noon.')).toBe('Book three attorney calls before noon');
    expect(adviceFrom('Pace is behind. Your next step is to call the Reno firm.')).toBe('Call the Reno firm');
    expect(adviceFrom('The numbers look fine.')).toBeNull();
    expect(adviceFrom('Do you want me to check?')).toBeNull();
    expect(adviceFrom('Merge the CRM branch, then deploy it.')).toBe('Merge the CRM branch, then deploy it');
  });

  it('matches the same advice in different words, not different advice', () => {
    expect(similarity('Merge the CRM branch into main and deploy', 'Merge the CRM branch to main')).toBeGreaterThanOrEqual(0.5);
    expect(similarity('Merge the CRM branch into main', 'Book three attorney demos')).toBeLessThan(0.2);
  });
});

describe('commitment store', () => {
  let clock = FRIDAY.getTime();
  const file = join(dir, 'commitments.json');
  const store = new CommitmentStore(file, () => clock);

  it('files promises, restates instead of duplicating, and persists', () => {
    const first = store.promise({ text: 'Call the Reno firm', due: '2026-12-04', owner: 'roman', source: 'voice' });
    expect(first.restated).toBe(false);
    const again = store.promise({ text: 'call the Reno firm about the pilot', due: '2026-12-07', owner: 'roman', source: 'text' });
    expect(again.restated).toBe(true);
    expect(again.item.due).toBe('2026-12-07');
    expect(store.list({ owner: 'roman', kind: 'promise' })).toHaveLength(1);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toHaveLength(1);
    // Someone else's promises are their own.
    expect(store.list({ owner: 'jansen', kind: 'promise' })).toHaveLength(0);
  });

  it('counts repeated advice once an hour and knows how often it was given', () => {
    const a = store.advise({ text: 'Merge the CRM branch into main', owner: 'roman', source: 'ask' });
    expect(a.repeated).toBe(false);
    clock += 10 * 60_000; // same conversation: not a new nag
    expect(store.advise({ text: 'merge CRM to main and deploy', owner: 'roman', source: 'counsel' }).item.times).toBe(1);
    clock += 2 * 3_600_000;
    expect(store.advise({ text: 'Merge the CRM branch to main', owner: 'roman', source: 'ask' }).item.times).toBe(2);
    clock += 24 * 3_600_000;
    const third = store.advise({ text: 'Merge the CRM branch into main today', owner: 'roman', source: 'focus' });
    expect(third.item.times).toBe(3);
    expect(third.repeated).toBe(true);
    expect(store.repeatedAdvice('roman', 3).map((c) => c.text)).toEqual(['Merge the CRM branch into main']);
  });

  it('reports overdue promises and closes the one a spoken reference means', () => {
    clock = new Date(2026, 11, 9, 9).getTime(); // the next Wednesday
    expect(store.overdue('roman', '2026-12-09').map((c) => c.text)).toEqual(['Call the Reno firm']);
    const match = store.match('the reno call', 'roman');
    expect(match?.kind).toBe('promise');
    store.close(match?.id as string, 'done');
    expect(store.overdue('roman', '2026-12-09')).toHaveLength(0);
    expect(store.match('nothing like it at all', 'roman')).toBeNull();
  });

  it('retires advice nobody repeated for two weeks', () => {
    clock += 15 * 86_400_000;
    expect(store.expire()).toBe(1);
    expect(store.repeatedAdvice('roman')).toHaveLength(0);
    expect(new CommitmentStore(file).list({ status: 'stale' })).toHaveLength(1);
  });
});

function salesFeed(total: number, touches: number, moves: SalesFeed['recentMoves'] = []): SalesFeed {
  return {
    version: 1, generatedAt: '2026-12-04T18:00:00Z', today: '2026-12-04', tz: 'America/Los_Angeles', member: 'roman',
    killCriterion: {
      deadline: '2026-12-14', startDate: '2026-10-24', daysLeft: 10,
      conversations: { total, target: 20, attorneys: total, advisors: 0, behindBy: 14 - total, neededPerWeek: 14, recentPerWeek: 0, pace: 'behind' },
      pilot: { best: 0, target: 10, firms: [] },
      paying: { count: 0, target: 1, monthlyUsd: 0, firms: [] },
    },
    pipeline: { lead: 12, contacted: 4, conversation: total, demo: 0, pilot: 0, paying: 0, parked: 0, lost: 1 },
    touches: { thisWeek: touches, total: 30 + touches },
    mine: { weekStart: '2026-11-30', conversations: { done: 0, target: 5 }, touches: { done: touches, target: 20 } },
    inbound: { newLeads: 0 },
    recentMoves: moves,
  };
}

function snapshot(feed: SalesFeed | null, git: { commits7d: number; ahead: number }, sessions7d = 12): PortfolioSnapshot {
  return {
    generatedAt: FRIDAY.getTime(), owner: 'Roman', callsign: 'Boss', services: [], deadlines: [],
    feeds: { investing: null, sales: feed ? { project: 'autoinherit', ok: true, checkedAt: FRIDAY.getTime(), feed } : null },
    projects: [{
      id: 'autoinherit', name: 'AutoInherit', tagline: '', accent: '#00F0FF', stack: [], path: '~/x', exists: true, planning: [], hasTests: false, hasEnvCheck: false,
      services: [], source: 'config', blockers: [], github: null,
      activity: { claudeSessions: 40, lastSessionAt: null, claudeSessions7d: sessions7d, cursorSessions: 0, lastCursorAt: null, lastTouchedAt: null, score: 1, rank: 1 },
      git: {
        isRepo: true, branch: 'CRM', upstream: null, ahead: 0, behind: 0, dirty: 2, counts: { modified: 2, added: 0, deleted: 0, renamed: 0, copied: 0, untracked: 0, conflicted: 0, typechange: 0 },
        files: [], lastCommit: { hash: 'abc', short: 'abc', author: 'Roman Heuser', date: '2026-12-01T10:00:00Z', subject: 'rjwill rename' }, commits30d: 28, remote: null,
        commits7d: git.commits7d, mainGap: { base: 'main', ahead: git.ahead, behind: 3 }, authors7d: [{ name: 'Roman Heuser', commits: git.commits7d }],
      },
    }],
  };
}

const members = [
  { id: 'roman', name: 'Roman', fullName: 'Roman Heuser', callsign: 'Boss', role: 'Co-founder', aliases: [] },
  { id: 'jansen', name: 'Jansen', callsign: 'Chief', role: 'Co-founder', aliases: ['jensen'] },
];

describe('ledger', () => {
  it('records one row per day, merging readings and keeping a day whole when a read fails', () => {
    const store = new LedgerStore(join(dir, 'ledger.json'));
    const morning = ledgerRow({ now: FRIDAY.getTime(), snapshot: snapshot(salesFeed(0, 1), { commits7d: 5, ahead: 38 }), ventures: ['autoinherit'], members, messages: [] });
    store.record(morning);
    // The afternoon read had no sales link: the morning's sales numbers stay.
    store.record(ledgerRow({ now: FRIDAY.getTime() + 5 * 3_600_000, snapshot: snapshot(null, { commits7d: 6, ahead: 40 }), ventures: ['autoinherit'], members, messages: [] }));
    const rows = new LedgerStore(join(dir, 'ledger.json')).list();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sales?.conversations).toBe(0);
    expect(rows[0]?.code?.autoinherit?.mainAhead).toBe(40);
    expect(rows[0]?.team?.roman?.commits7d).toBe(6);
    expect(rows[0]?.team?.jansen).toEqual({ posts7d: 0, lastPostAt: null, commits7d: 0, crmMoves: 0 });
  });

  it('finds the stall, the week-over-week change and the build-versus-sell story', () => {
    const day = (date: string, conversations: number, touchesTotal: number, mainAhead: number): LedgerRow => ({
      date, at: 0,
      sales: { conversations, target: 20, attorneys: conversations, advisors: 0, pilotBest: 0, pilotTarget: 10, paying: 0, payingTarget: 1, monthlyUsd: 0, touchesWeek: 0, touchesTotal, newLeads: 0, daysLeft: 10, behindBy: 10, pipeline: {} },
      code: { autoinherit: { branch: 'CRM', commits7d: 4, commits30d: 20, lastCommitAt: null, dirty: 0, mainAhead, claudeSessions: 30, claudeSessions7d: 8 } },
    });
    const rows = [day('2026-11-20', 0, 25, 20), day('2026-11-22', 1, 28, 26), day('2026-11-27', 1, 30, 33), day('2026-12-02', 1, 30, 39)];
    const trends = ledgerTrends(rows, { now: FRIDAY.getTime(), snapshot: snapshot(salesFeed(1, 0), { commits7d: 9, ahead: 40 }, 14), ventures: ['autoinherit'] });
    expect(trends.sales?.lastIncrease).toBe('2026-11-22');
    expect(trends.sales?.daysSinceIncrease).toBe(12);
    expect(trends.sales?.remaining).toBe(19);
    expect(trends.sales?.perDay).toBe(1.9);
    expect(trends.sales?.weekConversations).toBe(0);
    expect(trends.code[0]).toMatchObject({ commits7d: 9, sessions7d: 14, mainAhead: 40, mainAheadWeekAgo: 33 });
    expect(trendSentence(trends)).toBe('No new conversations in twelve days, while nine commits and 14 Claude sessions went into the code this week.');
  });

  it('says meetings went unlogged when the calendar had prospects and the count stood still', () => {
    const rows: LedgerRow[] = [
      { date: '2026-11-27', at: 0, sales: { conversations: 2, target: 20, attorneys: 2, advisors: 0, pilotBest: 0, pilotTarget: 10, paying: 0, payingTarget: 1, monthlyUsd: 0, touchesWeek: 3, touchesTotal: 30, newLeads: 0, daysLeft: 17, behindBy: 5, pipeline: {} } },
      { date: '2026-12-04', at: 0, calendar: { prospectToday: 1, prospectPast7d: 3, prospectNext7d: 2 } },
    ];
    const trends = ledgerTrends(rows, { now: FRIDAY.getTime(), snapshot: snapshot(salesFeed(2, 3), { commits7d: 1, ahead: 40 }), ventures: ['autoinherit'] });
    expect(trends.unloggedMeetings).toBe(3);
    expect(trendSentence(trends)).toMatch(/three outside meetings this past week, yet the CRM logged no new conversations/);
  });

  it('stays quiet when the target is met or there is nothing to compare', () => {
    expect(trendSentence(ledgerTrends([], { now: FRIDAY.getTime(), snapshot: snapshot(salesFeed(20, 9), { commits7d: 1, ahead: 0 }), ventures: ['autoinherit'] }))).toBe('');
    expect(trendSentence(ledgerTrends([], { now: FRIDAY.getTime(), snapshot: snapshot(null, { commits7d: 1, ahead: 0 }), ventures: ['autoinherit'] }))).toBe('');
  });
});
