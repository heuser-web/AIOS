import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BrainEventSchema, createRuntime, insightRoutines, isOpenQuestion, parseIntent, RoutineScheduler, spokenMembers, type BrainEvent, type RoutineDefinition } from '@aios/agents';
import { KillSwitch } from '@aios/policies';

const FRIDAY = new Date(2026, 11, 4, 10, 0, 0);
const members = spokenMembers([
  { id: 'roman', name: 'Roman', fullName: 'Roman Heuser', aliases: [] },
  { id: 'jansen', name: 'Jansen', aliases: ['jensen'] },
]);
const parse = (text: string) => parseIntent(text, { members, now: FRIDAY, findProject: (t) => (/autoinherit/i.test(t) ? 'autoinherit' : undefined) });

describe('grammar: commitments, momentum and hygiene', () => {
  it('files promises with dates, and leaves plans and questions alone', () => {
    expect(parse("I'll call the Reno firm by Friday")).toEqual({ kind: 'promise', text: 'Call the Reno firm', due: '2026-12-04' });
    expect(parse('Jarvis, remind me to send the pilot terms tomorrow')).toEqual({ kind: 'promise', text: 'Send the pilot terms', due: '2026-12-05' });
    expect(parse('add a commitment: book ten demos')).toEqual({ kind: 'promise', text: 'Book ten demos', due: null });
    expect(parse("I'm going to merge CRM into main before Monday")).toEqual({ kind: 'promise', text: 'Merge CRM into main', due: '2026-12-07' });
    // No date, no promise: "I'll" alone is talk. Plans are not tasks. Questions are questions.
    expect(parse("I'll think about the pricing").kind).not.toBe('promise');
    expect(parse("I'll be in Reno next week").kind).not.toBe('promise');
    expect(parse('should I call the Reno firm by Friday?').kind).toBe('counsel');
  });

  it('lists, closes and drops commitments', () => {
    expect(parse('what did I commit to?').kind).toBe('commitments');
    expect(parse("what's overdue").kind).toBe('commitments');
    expect(parse('show my commitments').kind).toBe('commitments');
    expect(parse('mark the Reno call done')).toEqual({ kind: 'commitment_close', query: 'Reno call', status: 'done' });
    expect(parse('done with the pilot terms')).toMatchObject({ kind: 'commitment_close', query: 'the pilot terms', status: 'done' });
    expect(parse("I've finished the calendar redesign")).toMatchObject({ kind: 'commitment_close', status: 'done', statement: "I've finished the calendar redesign" });
    expect(parse('drop the promise to email Pat')).toEqual({ kind: 'commitment_close', query: 'email Pat', status: 'dropped' });
  });

  it('knows trends, the calendar, the digest, dossier refreshes and the record switch', () => {
    expect(parse('how am I trending?').kind).toBe('trends');
    expect(parse('show me the ledger').kind).toBe('trends');
    expect(parse("what's on my calendar").kind).toBe('calendar');
    expect(parse('send me the digest').kind).toBe('digest');
    expect(parse('test notifications').kind).toBe('digest');
    expect(parse('refresh the AutoInherit profile')).toEqual({ kind: 'refresh_dossier', project: 'autoinherit' });
    expect(parse('off the record')).toEqual({ kind: 'off_record', engage: true });
    expect(parse("let's go back on the record")).toEqual({ kind: 'off_record', engage: false });
    expect(parse('clean up your memory').kind).toBe('prune_memory');
  });

  it('sends long questions and judgement calls to the model instead of a keyword command', () => {
    const long = 'How many Claude sessions did I spend on AutoInherit this week versus outreach, and is that the right split ten days from the kill criterion?';
    expect(isOpenQuestion(long.toLowerCase(), true)).toBe(true);
    expect(parse(long).kind).toBe('counsel'); // "is that the right split" asks for judgement
    expect(parse('What were the last five commit messages on AutoInherit, and who wrote each of them?').kind).toBe('ask');
    expect(parse('What did Jansen post on the board, and what has he committed to the code this week?').kind).toBe('ask');
    expect(parse('Should I push the kill criterion date back a month?').kind).toBe('counsel');
    // Short commands keep working exactly as before.
    expect(parse('deadlines').kind).toBe('deadlines');
    expect(parse('how should I commit the Roblox kit?').kind).toBe('commit_plan');
    expect(parse('brief me').kind).toBe('brief');
    expect(parse('tell Jansen the Reno firm wants a demo on Thursday afternoon at their office in midtown?').kind).toBe('team_post');
    expect(parse('run the tests').kind).toBe('run_tests');
  });
});

const root = mkdtempSync(join(tmpdir(), 'aios-insight-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const project = join(root, 'venture');
mkdirSync(join(project, '.planning'), { recursive: true });
writeFileSync(join(project, 'README.md'), '# Venture\n\nSells to law firms.\n');
writeFileSync(join(project, '.planning', 'STATE.md'), '---\nmilestone_name: Sales core\nstatus: complete\n---\n\n## Key Dates\n\n- Kill criterion: 2027-03-01\n');
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project });
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=Roman Heuser', ...args], { cwd: project });
git('add', '--', 'README.md', '.planning/STATE.md');
git('commit', '-q', '-m', 'init');
git('checkout', '-q', '-b', 'CRM');
writeFileSync(join(project, 'a.txt'), 'a');
git('add', '--', 'a.txt');
git('commit', '-q', '-m', 'feat: unreleased work');
writeFileSync(join(root, 'aios.config.json'), JSON.stringify({
  owner: 'Tester', callsign: 'Chief',
  projects: [{ id: 'venture', name: 'Venture', path: project, tagline: 'Fixture venture', accent: '#00F0FF', docs: ['README.md'], planning: ['.planning/STATE.md'] }],
  services: [],
}));
const runtime = createRuntime({ repoRoot: root, env: { OLLAMA_HOST: 'http://127.0.0.1:9', PATH: process.env.PATH } });

async function run(text: string): Promise<{ said: string; events: BrainEvent[] }> {
  const events: BrainEvent[] = [];
  await runtime.orchestrator.run({ text, source: 'text' }, (e) => events.push(BrainEventSchema.parse(e)), new AbortController().signal);
  return { said: events.flatMap((e) => (e.type === 'say' ? [e.text] : [])).join(' '), events };
}

describe('runtime: commitments, the ledger and the brief', () => {
  it('holds a promise, opens the brief with it once it slips, and closes it', async () => {
    const filed = await run("I'll send the pilot terms to the Reno firm by Monday");
    expect(filed.said).toMatch(/^Holding you to it, Chief: send the pilot terms to the Reno firm, by Monday\./);
    // Make it overdue.
    const item = runtime.commitments.list({ kind: 'promise' })[0];
    expect(item?.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    runtime.commitments.promise({ text: item?.text as string, due: '2026-01-05', owner: null, source: 'text' });
    const brief = await run('brief me');
    expect(brief.said).toMatch(/You said you'd send the pilot terms to the Reno firm by January 5; it's still open\./);
    const report = brief.events.find((e) => e.type === 'artifact' && e.artifact.title.endsWith('brief'));
    expect(report?.type === 'artifact' && report.artifact.body).toMatch(/Overdue promises: Send the pilot terms to the Reno firm \(due 2026-01-05\)/);
    expect(report?.type === 'artifact' && report.artifact.body).toMatch(/commits the default branch lacks/);
    const listed = await run('what did I commit to?');
    expect(listed.said).toMatch(/One promise open, one overdue/);
    const closed = await run('done with the pilot terms');
    expect(closed.said).toMatch(/^Closed, Chief: send the pilot terms to the Reno firm, \d+ days late\./);
    expect(runtime.commitments.list({ kind: 'promise' })).toHaveLength(0);
  });

  it('records the ledger from the brief and reports trends honestly when there is little history', async () => {
    expect(runtime.ledger.list()).toHaveLength(1);
    expect(runtime.ledger.list()[0]?.code?.venture).toMatchObject({ branch: 'CRM', mainAhead: 1, commits7d: 2 });
    const trends = await run('how am I trending?');
    expect(trends.said).toMatch(/can't count conversations until the sales link is connected/);
    expect(trends.said).toMatch(/only recorded one day so far/);
    expect(trends.events.some((e) => e.type === 'artifact' && e.artifact.title === 'Venture — ledger')).toBe(true);
  });

  it('keeps nothing while off the record', async () => {
    const before = runtime.memory.list({ tier: 'working' }).length;
    await run('off the record');
    await run('brief me');
    expect(runtime.memory.list({ tier: 'working' }).length).toBe(before);
    await run('back on the record');
    await run('brief me');
    expect(runtime.memory.list({ tier: 'working' }).length).toBe(before + 1);
  });

  it('answers the calendar and digest commands with what to configure', async () => {
    expect((await run("what's on my calendar")).said).toMatch(/No calendar is connected.*npm run calendar:connect/);
    expect((await run('add my date on Thursday to my calendar')).said).toMatch(/Google Calendar isn't connected yet.*npm run calendar:connect/);
    const digest = await run('send me the digest');
    expect(digest.said).toMatch(/No phone channel is set up yet/);
    expect(digest.events.some((e) => e.type === 'artifact' && /Venture ·/.test(e.artifact.title))).toBe(true);
  });

  it('drafts a dossier refresh only for ventures that have a dossier', async () => {
    expect((await run('refresh the Venture profile')).said).toMatch(/There's no dossier for Venture/);
  });

  it('exposes what it keeps over time in the system status', async () => {
    const status = await runtime.status();
    expect(status.insight).toMatchObject({ ledgerDays: 1, openPromises: 0, overdue: 0, alwaysOn: false, calendar: false, push: [] });
  });
});

describe('routines that run with nobody watching', () => {
  it('chases an overdue promise once a day and writes a digest at the configured hour', async () => {
    let now = new Date(2026, 11, 4, 7, 0).getTime();
    runtime.commitments.promise({ text: 'Call the Reno firm', due: '2026-12-02', owner: null, source: 'voice' });
    const defs = insightRoutines({ config: runtime.config, portfolio: runtime.portfolio, ledger: runtime.ledger, commitments: runtime.commitments, dossiers: runtime.dossiers, callsign: 'Chief', owner: null, digestHour: 8, now: () => now });
    const byId = (id: string) => defs.find((d) => d.id === id) as RoutineDefinition;
    const watch = await byId('commitment-watch').run();
    expect(watch.status).toBe('warn');
    expect(watch.interrupts?.[0]).toMatchObject({ key: 'overdue-' + runtime.commitments.list({ kind: 'promise' })[0]?.id + '-2026-12-04', severity: 'warn', publicText: 'A promise you made in AIOS is overdue.' });
    expect(watch.interrupts?.[0]?.text).toMatch(/you said you'd call the Reno firm by last Wednesday|by December 2/);
    expect((await byId('daily-digest').run()).interrupts).toHaveLength(0); // 7am: not yet
    now = new Date(2026, 11, 4, 8, 5).getTime();
    const digest = await byId('daily-digest').run();
    expect(digest.interrupts?.[0]).toMatchObject({ key: 'digest-2026-12-04', push: { kind: 'digest' } });
    expect(digest.interrupts?.[0]?.push?.text).toMatch(/Overdue: Call the Reno firm \(2026-12-02\)/);
    expect(digest.interrupts?.[0]?.push?.publicText).toMatch(/1 promise overdue/);
    expect(digest.interrupts?.[0]?.push?.publicText).not.toMatch(/Reno/);
  });

  it('runs headless, hands each new interrupt to the push hook once, and stops on dispose', async () => {
    const delivered: Array<{ key: string; listeners: number }> = [];
    let runs = 0;
    const scheduler = new RoutineScheduler(
      [{ id: 'r', title: 'R', description: '', lobe: 'operations', intervalMs: 20, initialDelayMs: 1, run: async () => ({ status: 'ok', summary: 'x', interrupts: [{ key: 'same', text: 'hello', severity: 'warn' }] }) }],
      new KillSwitch(),
      null,
      { deliver: (item, listeners) => delivered.push({ key: item.key, listeners }) },
    );
    scheduler.startHeadless();
    expect(scheduler.headless).toBe(true);
    await new Promise((r) => setTimeout(r, 120));
    runs = scheduler.list()[0]?.runs ?? 0;
    expect(runs).toBeGreaterThan(1);
    expect(delivered).toEqual([{ key: 'same', listeners: 0 }]); // announced once, nobody watching
    scheduler.dispose();
    const after = scheduler.list()[0]?.runs ?? 0;
    await new Promise((r) => setTimeout(r, 80));
    expect(scheduler.list()[0]?.runs).toBe(after);
  });
});
