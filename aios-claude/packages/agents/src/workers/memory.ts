import { memoryOwnedBy, memoryVisibleTo, type MemoryHit, type MemoryRecord, type MemoryTier } from '@aios/memory';
import { localDate } from '@aios/portfolio';
import { z } from 'zod';
import { projectName, type RunEnv } from '../context';
import { splitSentences, spokenCount } from '../jarvis-persona';

export async function retrieve(
  env: RunEnv,
  query: string,
  options: { tiers?: MemoryTier[]; project?: string; limit?: number; parentId?: string | null } = {},
): Promise<MemoryHit[]> {
  const { scope, memory } = env;
  scope.route('orchestrator', 'memory');
  scope.lobe('memory', 1, 'Hybrid retrieval');
  const { result } = await scope.tool<MemoryHit[]>(
    'memory',
    `Hybrid retrieval · “${query.slice(0, 60)}”`,
    { tool: 'memory.search', args: { query, actor: env.actor?.id, limit: options.limit ?? 6, ...(options.tiers ? { tiers: options.tiers } : {}), ...(options.project ? { project: options.project } : {}) } },
    { parentId: options.parentId ?? null },
  );
  if (result.status !== 'ok') return [];
  // Earlier "what do you remember…" turns would only echo the question back.
  const hits = result.result.filter((hit) => memoryVisibleTo(hit.record, env.actor?.id) && !(hit.record.tier === 'working' && hit.record.tags.includes('memory_search')));
  scope.memory(query, hits, `BM25 + ${memory.embedderId} · RRF k=60`);
  // Retrieved context flows back to the planner: the HUD draws this as beams out of the core.
  if (hits.length) scope.route('memory', 'orchestrator');
  return hits;
}

/** The working-memory tag that keeps each founder's conversation their own. */
export const actorTag = (id: string) => `actor:${id}`;

/** How far back "the conversation" reaches: a quip from last week should not colour today's answer. */
export const CONVERSATION_WINDOW_MS = 6 * 60 * 60_000;

/** The last `limit` turns of this speaker's conversation within the window, oldest first. */
export function recentConversation(env: Pick<RunEnv, 'memory' | 'actor'>, limit: number, maxAgeMs = CONVERSATION_WINDOW_MS, now = Date.now()): string {
  const tag = env.actor ? actorTag(env.actor.id) : null;
  return env.memory
    .list({ tier: 'working' })
    .filter((r) => (tag ? r.tags.includes(tag) : !r.tags.some((t) => t.startsWith('actor:'))))
    .filter((r) => now - r.createdAt <= maxAgeMs)
    .slice(0, limit)
    .reverse()
    .map((r) => r.text)
    .join('\n');
}

export async function recall(env: RunEnv, query: string): Promise<void> {
  const { scope, callsign } = env;
  scope.phase('THINKING');
  const hits = await retrieve(env, query, { tiers: ['semantic', 'procedural', 'episodic', 'working'], limit: 6 });
  if (hits.length === 0) {
    scope.say(`Nothing in memory matches that, ${callsign}. Try “research” to search the project documents themselves.`);
    return;
  }
  const best = hits[0] as MemoryHit;
  const sentence = splitSentences(best.record.text)[0] ?? best.record.text;
  const caveat = best.record.verified === false ? ' — though its source line has changed since I learned it' : '';
  const where = best.record.project ? ` (${projectName(env, best.record.project)})` : '';
  scope.say(`I have ${spokenCount(hits.length, 'memory', 'memories')} on that; the strongest${where} says: ${sentence.replace(/\.$/, '')}${caveat}. The rest are on your right panel.`);
}

export async function remember(env: RunEnv, note: string, project?: string): Promise<void> {
  const { scope, callsign } = env;
  scope.route('orchestrator', 'memory');
  scope.lobe('memory', 1, 'Write semantic memory');
  // On a shared HQ a note is everyone's: it says who taught it.
  const by = env.actor;
  // A Mac linked to the HQ files the note there, where both founders' J.A.R.V.I.S. read it.
  let linkFailed = false;
  if (env.link && by) {
    scope.route('memory', 'operations');
    const step = scope.step('memory', 'File the note on the HQ', { detail: env.link.url });
    try {
      await env.link.note(note, project);
      step.done();
      const mates = env.config.team?.members.filter((m) => m.id !== by.id).map((m) => m.name).join(' and ');
      scope.say(`Noted, ${callsign}.${mates ? ` ${mates}'s J.A.R.V.I.S. knows it too.` : ''}`);
      return;
    } catch (error) {
      step.fail(error instanceof Error ? error.message : 'the HQ did not answer');
      linkFailed = true;
    }
  }
  const { result } = await scope.tool('memory', 'Write semantic memory', {
    tool: 'memory.write',
    args: { text: note, tier: 'semantic', ...(project ? { project } : {}), tags: ['remembered', ...(by ? [actorTag(by.id)] : [])], ...(by && env.config.team ? { title: `Note from ${by.name}` } : {}) },
  });
  if (result.status !== 'ok') {
    scope.say(`I couldn't file that, ${callsign}.`);
    return;
  }
  // Only a note on the hosted HQ's own memory is shared; say so only when it is true.
  const shared = by && env.hosted && env.config.team ? ` ${env.config.team.members.filter((m) => m.id !== by.id).map((m) => m.name).join(' and ')}'s J.A.R.V.I.S. knows it too.` : '';
  if (linkFailed) {
    scope.say(`Noted on this Mac only, ${callsign}: the HQ didn't answer, so it isn't shared yet.`);
    return;
  }
  scope.say(`Noted, ${callsign}${project && !env.config.team ? ` — filed under ${projectName(env, project)}` : ''}.${shared}`);
}

export async function forget(env: RunEnv, query: string): Promise<void> {
  const { scope, callsign, memory, persistMemory } = env;
  scope.phase('THINKING');
  const hits = await retrieve(env, query, { tiers: ['semantic'], limit: 6 });
  const target = hits.find((hit) => hit.record.tags.includes('user-note') && memoryOwnedBy(hit.record, env.actor?.id));
  if (!target) {
    scope.say(`I have no note of yours matching that, ${callsign}. Curated facts come from your documents; change the document instead.`);
    return;
  }
  scope.lobe('memory', 1, 'Forget a note');
  const { result } = await scope.tool<MemoryRecord>('memory', 'Forget a note', { tool: 'memory.forget', args: { id: target.record.id, actor: env.actor?.id } });
  if (result.status !== 'ok') {
    scope.say(`I couldn't remove that note, ${callsign}.`);
    return;
  }
  // The conversation buffer and the episode log still hold the owner's sentence and any reply that repeated the note.
  const phrases = [target.record.source?.path === 'conversation' ? target.record.source.quote : undefined, stripSaid(target.record.text)]
    .flatMap((p) => (p ? [normalize(p)] : []))
    .filter((p) => p.split(' ').length >= 3);
  const traces = [...memory.list({ tier: 'working' }), ...memory.list({ tier: 'episodic' })].filter((r) => memoryOwnedBy(r, env.actor?.id) && phrases.some((p) => normalize(r.text).includes(p)));
  for (const trace of traces) memory.remove(trace.id);
  if (traces.length) persistMemory();
  scope.say(`Forgotten, ${callsign}: ${firstSentence(stripSaid(target.record.text))}.`);
}

/** Owner statements worth mining: first person or a standing instruction, and not a question or command. */
const STATEMENT = /\b(?:i|i'm|im|i've|i'll|i'd|my|mine|we|we're|we've|we'll|our|us)\b|\bfrom now on\b|\b(?:call|prefer|always|never)\b/;
const NOT_A_STATEMENT = /\?\s*$|^(?:what|when|where|who|whom|whose|which|why|how|is|are|am|was|were|do|does|did|can|could|should|would|will|shall|may|might|have|has|had|tell|give|show|list|explain)\b|^i(?:'d| would) like\b|^i (?:want|need) you to\b|^(?:can|could|would) you\b|^please\b/;

export function worthLearning(utterance: string): boolean {
  const text = utterance.trim().toLowerCase().replace(/[\u2018\u2019]/g, "'");
  return text.split(/\s+/).length >= 4 && STATEMENT.test(text) && !NOT_A_STATEMENT.test(text);
}

const LEARN_PROMPT = [
  'You extract durable facts from one thing the owner just said to their assistant.',
  'Reply with JSON only: {"facts":[{"fact":"...","quote":"..."}]}',
  'A fact is something the owner stated that will still be true and useful later: a preference, decision, plan, date, name or alias, or a rule for how the assistant should behave.',
  'quote: copied word for word from the OWNER line, at least three words.',
  'fact: one short third-person sentence, e.g. "The owner calls the LifeStyle project Closet."',
  'Questions, greetings, commands, requests for the assistant to do something now, jokes and small talk contain no facts: reply {"facts":[]}.',
  'Keep only facts that would change advice weeks from now (decisions, dates, prices, people and firms, preferences, rules). At most three facts.',
].join('\n');

const ExtractionSchema = z.object({
  facts: z.array(z.object({ fact: z.string().min(1).max(240), quote: z.string().min(1).max(400) })).max(6),
});

const normalize = (text: string) =>
  text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
const stripSaid = (text: string) => text.replace(/\s*\(said \d{4}-\d{2}-\d{2}\)\.?$/, '');
const firstSentence = (text: string) => (splitSentences(text)[0] ?? text).replace(/\.$/, '');

/**
 * Keeps only facts whose quote really appears in the owner's words, so a model
 * cannot plant a memory the owner never stated.
 */
export function verifiedFacts(utterance: string, modelOutput: string): Array<{ fact: string; quote: string }> {
  const start = modelOutput.indexOf('{');
  const end = modelOutput.lastIndexOf('}');
  if (start < 0 || end < start) return [];
  let parsed: z.infer<typeof ExtractionSchema>;
  try {
    const result = ExtractionSchema.safeParse(JSON.parse(modelOutput.slice(start, end + 1)));
    if (!result.success) return [];
    parsed = result.data;
  } catch {
    return [];
  }
  const said = normalize(utterance);
  return parsed.facts
    .map((f) => ({ fact: f.fact.trim(), quote: normalize(f.quote) }))
    .filter((f) => f.quote.split(' ').length >= 3 && said.includes(f.quote))
    .slice(0, 3);
}

/**
 * Learning from conversation: after an open question, a statement the owner made
 * in passing ("from now on, Closet means LifeStyle") is filed as a dated semantic
 * note, persisted like "remember that…" and removable with "forget that…".
 * Local model only, so learning never spends cloud budget or leaves the Mac.
 */
export async function learn(env: RunEnv, utterance: string): Promise<void> {
  if (!worthLearning(utterance) || env.offRecord?.()) return;
  const { scope, router, memory } = env;
  const step = scope.step('memory', 'Learn from what you said', { detail: 'Local model proposes facts; each must quote your words' });
  const completion = await router.complete(
    'voice',
    [{ role: 'system', content: LEARN_PROMPT }, { role: 'user', content: `OWNER: ${utterance}` }],
    { preference: 'local', signal: scope.signal, maxTokens: 240, temperature: 0 },
  );
  if (!completion) {
    step.skip('No local model online');
    return;
  }
  const known = new Set(memory.list({ tier: 'semantic', actor: env.actor?.id ?? null }).map((record) => normalize(stripSaid(record.text))));
  const facts = verifiedFacts(utterance, completion.text).filter((f) => !known.has(normalize(f.fact)));
  if (facts.length === 0) {
    step.done('Nothing new to keep');
    return;
  }
  const today = localDate();
  let kept = 0;
  for (const { fact, quote } of facts) {
    const text = `${fact.replace(/\.$/, '')} (said ${today}).`;
    const { result } = await scope.tool('memory', `Learned: ${fact.slice(0, 90)}`, { tool: 'memory.write', args: { text, tier: 'semantic', tags: ['learned', 'private', ...(env.actor ? [actorTag(env.actor.id)] : [])], quote } }, { parentId: step.id });
    if (result.status === 'ok') kept += 1;
  }
  step.done(`${kept} learned`);
}

/** "Clean up your memory": old conversation turns and stale brief echoes go; notes, facts and documents stay. */
export async function pruneMemory(env: RunEnv): Promise<void> {
  const { scope, callsign } = env;
  scope.lobe('memory', 1, 'Clean up memory');
  const { result } = await scope.tool<{ working: number; episodic: number }>('memory', 'Clean up memory', { tool: 'memory.prune', args: { actor: env.actor?.id } });
  if (result.status !== 'ok') {
    scope.say(`I couldn't clean up, ${callsign}.`);
    return;
  }
  const { working, episodic } = result.result;
  scope.say(working + episodic
    ? `Done, ${callsign}: ${spokenCount(working, 'old conversation turn')} and ${spokenCount(episodic, 'stale episode')} removed. Your notes, curated facts and documents are untouched.`
    : `Nothing to clean, ${callsign}: no conversation older than a week and no episode older than a month.`);
}
