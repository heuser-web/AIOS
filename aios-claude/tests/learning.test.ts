import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { annotateDates, BrainEventSchema, createRuntime, verifiedFacts, worthLearning, type BrainEvent } from '@aios/agents';

describe('learning from conversation', () => {
  it.each([
    ['From now on, when I say Closet I mean the LifeStyle project', true],
    ["We're pushing the Reno launch to January", true],
    ['I prefer short answers in the morning', true],
    ['What did we decide about Reno?', false],
    ['how many days until my deadline', false],
    ['tell me about my week', false],
    ['I agree', false],
  ])('%s → worth learning: %s', (utterance, expected) => {
    expect(worthLearning(utterance)).toBe(expected);
  });

  const said = "We're pushing the Reno launch to January, and call LifeStyle Closet from now on.";

  it('keeps facts whose quote is really in the owner’s words', () => {
    const output = '```json\n{"facts":[{"fact":"The owner moved the Reno launch to January.","quote":"pushing the Reno launch to January"},{"fact":"The owner calls LifeStyle Closet.","quote":"call LifeStyle Closet"}]}\n```';
    expect(verifiedFacts(said, output)).toEqual([
      { fact: 'The owner moved the Reno launch to January.', quote: 'pushing the reno launch to january' },
      { fact: 'The owner calls LifeStyle Closet.', quote: 'call lifestyle closet' },
    ]);
  });

  it('drops facts the owner never said, short quotes and malformed output', () => {
    expect(verifiedFacts(said, '{"facts":[{"fact":"The owner launches Reno in March.","quote":"Reno launch in March"}]}')).toEqual([]);
    expect(verifiedFacts(said, '{"facts":[{"fact":"The owner likes January.","quote":"January"}]}')).toEqual([]);
    expect(verifiedFacts(said, 'Sure! The owner moved Reno.')).toEqual([]);
    expect(verifiedFacts(said, '{"facts":"none"}')).toEqual([]);
  });
});

describe('date annotation for model context', () => {
  const today = new Date(2026, 9, 18, 21, 30);

  it('labels weekday and distance so the model never does calendar arithmetic', () => {
    expect(annotateDates('Vegas launches 2026-11-07; loop due 2026-10-24; kill 2026-12-14.', today)).toBe(
      'Vegas launches 2026-11-07 (Saturday, in 20 days); loop due 2026-10-24 (Saturday, in 6 days); kill 2026-12-14 (Monday, in 57 days).',
    );
    expect(annotateDates('reviewed 2026-10-17, due 2026-10-19, today 2026-10-18', today)).toBe(
      'reviewed 2026-10-17 (Saturday, yesterday), due 2026-10-19 (Monday, tomorrow), today 2026-10-18 (Sunday, today)',
    );
  });

  it('leaves impossible and already-labelled dates alone', () => {
    expect(annotateDates('2026-02-30 and 2026-11-07 (Saturday, in 20 days)', today)).toBe('2026-02-30 and 2026-11-07 (Saturday, in 20 days)');
  });
});

describe('forgetting (no model online)', () => {
  const root = mkdtempSync(join(tmpdir(), 'aios-forget-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'aios.config.json'), JSON.stringify({
    owner: 'Tester', callsign: 'Chief',
    projects: [{ id: 'demo', name: 'Demo', path: root, tagline: 'Fixture', accent: '#00F0FF', docs: [], planning: [] }],
    services: [],
  }));
  const runtime = createRuntime({ repoRoot: root, env: { OLLAMA_HOST: 'http://127.0.0.1:9', AIOS_EMBED_MODEL: 'off', PATH: process.env.PATH } });
  const run = async (text: string) => {
    const events: BrainEvent[] = [];
    await runtime.orchestrator.run({ text, source: 'text' }, (e) => events.push(BrainEventSchema.parse(e)), new AbortController().signal);
    return events.flatMap((e) => (e.type === 'say' ? [e.text] : [])).join(' ');
  };
  const mentionsReno = () => runtime.memory.list().filter((r) => /reno launches after vegas/i.test(r.text)).map((r) => r.tier);

  it('removes the note and every turn and episode that repeated it, and keeps no trace of the forget turn', async () => {
    await run('Remember that Reno launches after Vegas');
    expect(mentionsReno()).toEqual(expect.arrayContaining(['semantic', 'working', 'episodic']));
    expect(await run('Forget that Reno launches after Vegas')).toMatch(/^Forgotten, Chief: Reno launches after Vegas/);
    expect(mentionsReno()).toEqual([]);
    expect(await run('Forget that Reno launches after Vegas')).toMatch(/no note of yours/);
  });
});
