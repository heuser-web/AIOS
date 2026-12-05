import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Bm25Index, chunkMarkdown, cosine, HashedNgramEmbedder, MemoryStore, reciprocalRankFusion, tokenize, type SemanticEmbedder } from '@aios/memory';

const dir = mkdtempSync(join(tmpdir(), 'aios-memory-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('tokenizer', () => {
  it('keeps identifiers whole and splits them', () => {
    const tokens = tokenize('Set CRM_AI_PROVIDER and pipe through byProfile()');
    expect(tokens).toContain('crm_ai_provider');
    expect(tokens).toEqual(expect.arrayContaining(['crm', 'ai', 'provider', 'profile']));
    expect(tokens).not.toContain('and');
  });
});

describe('retrievers', () => {
  it('BM25 ranks the document with the rarer matching term first', () => {
    const index = new Bm25Index();
    index.add('a', tokenize('the kill criterion date for the CRM'));
    index.add('b', tokenize('the budget fidelity engine for spins'));
    index.add('c', tokenize('kill switch stops everything'));
    const hits = index.search(tokenize('kill criterion'), 3);
    expect(hits[0]?.id).toBe('a');
    expect(hits.map((h) => h.id)).toContain('c');
  });

  it('hashed n-gram vectors score paraphrases above unrelated text', () => {
    const e = new HashedNgramEmbedder();
    const q = e.embed('deploy the website');
    expect(cosine(q, e.embed('website deployment steps'))).toBeGreaterThan(cosine(q, e.embed('closet lifecoins marketplace')));
    expect(cosine(q, q)).toBeCloseTo(1, 5);
  });

  it('RRF sums 1/(k+rank) and keeps per-list ranks', () => {
    const fused = reciprocalRankFusion([['a', 'b', 'c'], ['b', 'c', 'a']], 60);
    expect(fused[0]?.id).toBe('b');
    expect(fused[0]?.score).toBeCloseTo(1 / 62 + 1 / 61, 10);
    expect(fused.find((f) => f.id === 'a')?.ranks).toEqual([1, 3]);
  });
});

describe('five-tier store', () => {
  it('filters by tier and project, explains ranks, and persists only chosen records', () => {
    const file = join(dir, 'memory.json');
    const store = new MemoryStore({ filePath: file, persist: (r) => r.tier === 'episodic' || r.tags.includes('user-note') });
    store.upsert({ id: 's1', tier: 'semantic', text: 'The kill-criterion date is 2026-12-14.', project: 'autoinherit', createdAt: 1 });
    store.upsert({ id: 'p1', tier: 'procedural', text: 'Never git add -A; stage explicit paths.', createdAt: 2 });
    store.upsert({ id: 'e1', tier: 'episodic', text: 'Ran the AutoInherit unit suite: 193 of 193 passed.', project: 'autoinherit', createdAt: 3 });
    store.upsert({ id: 'n1', tier: 'semantic', text: 'Reno launches after Vegas.', tags: ['user-note'], project: 'gomojo', createdAt: 4 });
    const hits = store.search('when is the kill criterion', { limit: 3 });
    expect(hits[0]?.record.id).toBe('s1');
    expect(hits[0]?.relevance).toBe(1);
    expect(hits[0]?.ranks.keyword).toBe(1);
    expect(store.search('kill criterion', { tiers: ['procedural'] }).map((h) => h.record.id)).not.toContain('s1');
    expect(store.search('suite passed', { project: 'gomojo' })).toHaveLength(0);
    expect(store.counts()).toMatchObject({ semantic: 2, procedural: 1, episodic: 1 });
    store.save();
    const reloaded = new MemoryStore({ filePath: file, persist: (r) => r.tier === 'episodic' || r.tags.includes('user-note') });
    expect(reloaded.load()).toBe(2);
    expect(reloaded.get('e1')?.text).toContain('193');
    expect(reloaded.get('s1')).toBeUndefined();
  });

  it('rejects invalid records', () => {
    const store = new MemoryStore();
    expect(() => store.upsert({ id: '', tier: 'semantic', text: 'x', createdAt: 1 })).toThrow();
    expect(() => store.upsert({ id: 'x', tier: 'dream' as 'semantic', text: 'x', createdAt: 1 })).toThrow();
  });
});

/** Stands in for a neural model: words map to shared concepts, so paraphrases meet without sharing a word. */
class ConceptEmbedder implements SemanticEmbedder {
  readonly id = 'concept-test';
  readonly floor = 0.3;
  documentCalls = 0;
  failing = false;
  private static readonly CONCEPTS = [
    ['money', 'cash', 'paper', 'trades', 'brokerage', 'dollars'],
    ['launch', 'launches', 'opening', 'debut', 'ship'],
    ['stage', 'commit', 'git', 'add'],
  ];

  embedQuery(text: string): Promise<Float32Array> {
    return this.failing ? Promise.reject(new Error('offline')) : Promise.resolve(this.vector(text));
  }

  embedDocuments(texts: string[]): Promise<Float32Array[]> {
    this.documentCalls += 1;
    return this.failing ? Promise.reject(new Error('offline')) : Promise.resolve(texts.map((t) => this.vector(t)));
  }

  private vector(text: string): Float32Array {
    const words = text.toLowerCase().split(/[^a-z_]+/);
    const v = Float32Array.from(ConceptEmbedder.CONCEPTS.map((c) => words.filter((w) => c.includes(w)).length));
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  }
}

describe('neural retrieval', () => {
  const fill = (store: MemoryStore) => {
    store.upsert({ id: 'paper', tier: 'procedural', text: 'The Investor Council trades paper only; never connect a live brokerage.', createdAt: 1 });
    store.upsert({ id: 'reno', tier: 'semantic', text: 'Reno launches after Vegas.', tags: ['user-note'], createdAt: 2 });
    store.upsert({ id: 'env', tier: 'semantic', text: 'Set CRM_AI_PROVIDER to anthropic in production.', createdAt: 3 });
  };

  it('finds a paraphrase that shares no words with the memory, and keeps exact-term matches first', async () => {
    const store = new MemoryStore({ semantic: new ConceptEmbedder() });
    fill(store);
    expect(store.search('can the bot use real cash', { limit: 3 })[0]?.record.id).not.toBe('paper');
    const hits = await store.searchAsync('can the bot use real cash', { limit: 3 });
    expect(hits[0]?.record.id).toBe('paper');
    expect(store.embedderId).toBe('concept-test');
    const exact = await store.searchAsync('CRM_AI_PROVIDER', { limit: 3 });
    expect(exact[0]?.record.id).toBe('env');
    expect(exact[0]?.ranks.keyword).toBe(1);
    expect(await store.searchAsync('banana bread recipe')).toEqual([]);
  });

  it('embeds each text once across restarts and follows edits and removals', async () => {
    const cache = join(dir, 'embeddings.json');
    const first = new ConceptEmbedder();
    const store = new MemoryStore({ semantic: first, semanticCachePath: cache });
    fill(store);
    expect(await store.warmSemantic()).toBe(true);
    expect(first.documentCalls).toBe(1);
    const second = new ConceptEmbedder();
    const restarted = new MemoryStore({ semantic: second, semanticCachePath: cache });
    fill(restarted);
    expect((await restarted.searchAsync('when is the debut', { limit: 1 }))[0]?.record.id).toBe('reno');
    expect(second.documentCalls).toBe(0);
    restarted.remove('reno');
    expect((await restarted.searchAsync('when is the debut')).map((h) => h.record.id)).not.toContain('reno');
  });

  it('falls back to the in-process retrievers when the model is offline', async () => {
    const offline = new ConceptEmbedder();
    offline.failing = true;
    const store = new MemoryStore({ semantic: offline });
    fill(store);
    const hits = await store.searchAsync('Reno launches', { limit: 2 });
    expect(hits.map((h) => h.record.id)).toEqual(store.search('Reno launches', { limit: 2 }).map((h) => h.record.id));
    expect(store.embedderId).toBe('hashed-ngram-512');
  });
});

describe('markdown chunking', () => {
  it('keeps headings and exact line spans for citations', () => {
    const doc = ['# Title', '', 'Intro paragraph with enough words to be a chunk on its own.', '', '## Key Dates', '', '- Kill-criterion date: 2026-12-14', '- Feature freeze: about 2026-12-01', ''].join('\n');
    const chunks = chunkMarkdown(doc, 200);
    const dates = chunks.find((c) => c.heading === 'Key Dates');
    expect(dates?.startLine).toBe(5);
    expect(dates?.text).toContain('2026-12-14');
    expect(doc.split('\n')[(dates?.startLine ?? 1) - 1]).toBe('## Key Dates');
  });
});
