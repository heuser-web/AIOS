import { tildify } from '@aios/portfolio';
import { tokenize, type MemoryHit } from '@aios/memory';
import { docLabel, projectName, type RunEnv } from '../context';
import { buildSystemPrompt, splitSentences } from '../jarvis-persona';
import { retrieve } from './memory';

function citation(hit: MemoryHit): string {
  const source = hit.record.source;
  if (!source) return hit.record.title ?? hit.record.id;
  return `${tildify(source.path)}${source.line ? `:${source.line}` : ''}`;
}

/** The sentence from the best excerpt that overlaps the question most. */
function extractive(query: string, hits: MemoryHit[]): { sentence: string; hit: MemoryHit } | null {
  const terms = new Set(tokenize(query));
  let best: { sentence: string; hit: MemoryHit; score: number } | null = null;
  for (const hit of hits.slice(0, 3)) {
    const sentences = splitSentences(hit.record.text.replace(/^#+\s.*$/gm, '').replace(/\s+/g, ' '));
    for (const sentence of sentences) {
      if (sentence.length < 24 || sentence.length > 320) continue;
      const overlap = tokenize(sentence).filter((t) => terms.has(t)).length;
      const score = overlap + hit.relevance;
      if (!best || score > best.score) best = { sentence, hit, score };
    }
  }
  return best ? { sentence: best.sentence, hit: best.hit } : null;
}

export async function research(env: RunEnv, query: string, project?: string): Promise<void> {
  const { scope, callsign, router } = env;
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Plan research');
  const plan = scope.step('orchestrator', `Plan: research “${query.slice(0, 60)}”`, { detail: 'Retrieve cited excerpts → synthesize with sources' });
  scope.route('orchestrator', 'research');
  scope.lobe('research', 1, 'Source synthesis');
  const hits = await retrieve(env, query, { tiers: ['archival', 'semantic', 'procedural'], limit: 7, ...(project ? { project } : {}), parentId: plan.id });
  plan.done(`${hits.length} sources`);
  if (hits.length === 0) {
    scope.say(`I found nothing on that in ${project ? `${projectName(env, project)}'s` : 'your'} documents, ${callsign}.`);
    return;
  }
  const sources = hits.map((hit, i) => `[${i + 1}] ${citation(hit)}${hit.record.project ? ` (${projectName(env, hit.record.project)})` : ''}\n${hit.record.text.slice(0, 900)}`).join('\n\n');
  const synth = scope.step('research', 'Synthesize answer from sources', { parentId: plan.id });
  const answer = await router.complete(
    'voice',
    [
      { role: 'system', content: `${buildSystemPrompt({ callsign, owner: env.config.owner })}\nCite sources inline as [n] only in the written detail, never aloud.` },
      { role: 'user', content: `CONTEXT (numbered excerpts from the owner's files):\n${sources}\n\nQUESTION: ${query}\n\nAnswer in at most three spoken sentences, using only the excerpts.` },
    ],
    { preference: env.route, signal: scope.signal, onToken: (t) => scope.token(t) },
  );
  if (answer) {
    scope.model(answer.route);
    scope.cost(answer.usd, answer.inputTokens, answer.outputTokens, answer.route.model, answer.local);
    synth.done(answer.route.label);
  } else {
    synth.done('Extractive (no model online)');
  }
  scope.artifact({
    kind: 'report',
    title: `Research — ${query.slice(0, 80)}`,
    ...(project ? { project } : {}),
    body: hits.map((hit, i) => `[${i + 1}] ${citation(hit)} · ${hit.record.tier} · BM25 #${hit.ranks.keyword ?? '—'} / vector #${hit.ranks.vector ?? '—'}\n${hit.record.text}`).join('\n\n'),
  });
  if (answer?.text.trim()) {
    scope.say(answer.text.replace(/\s*\[\d+(?:,\s*\d+)*\]/g, ''), { detail: `Sources: ${hits.slice(0, 4).map(citation).join(' · ')}` });
    return;
  }
  const pick = extractive(query, hits);
  if (!pick) {
    scope.say(`The closest source is ${citation(hits[0] as MemoryHit)}, ${callsign}; it's on your right panel.`);
    return;
  }
  const owner = pick.hit.record.project ? `${projectName(env, pick.hit.record.project)}'s ` : '';
  const file = pick.hit.record.source ? `${owner}${docLabel(pick.hit.record.source.path)}` : 'memory';
  scope.say(`From ${file}: ${pick.sentence.replace(/[`*]/g, '')} Sources are on your right panel.`);
}
