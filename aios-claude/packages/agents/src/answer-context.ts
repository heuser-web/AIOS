import type { MemoryHit } from '@aios/memory';
import type { PortfolioSnapshot } from '@aios/portfolio';
import { adviceFrom } from './commitments';
import { activeVentures, portfolioContext, projectName, sharedDiscussionContext, teamContext, type RunEnv } from './context';
import { annotateDates } from './dates';
import { dossierContext } from './dossiers';
import { gatherInsight, liveVentureState, type Insight } from './insight';
import { readSnapshot } from './workers/briefing';
import { recentConversation, retrieve } from './workers/memory';

/**
 * The CONTEXT block for open questions and counsel: live state first (it overrides the
 * dossiers), then the dossiers, the portfolio, memories and the last few turns. Memories come
 * from notes, curated facts and documents only — old briefs and conversations are left out,
 * because their numbers are stale by definition and live data supersedes them.
 */
export async function answerContext(
  env: RunEnv,
  question: string,
  options: { focus: readonly string[]; dossierChars: number; planId: string | null; turns: number; memoryProject?: string },
): Promise<{ context: string; insight: Insight | null; snapshot: PortfolioSnapshot | null; hits: MemoryHit[] }> {
  const hits = await retrieve(env, question, {
    tiers: ['semantic', 'procedural', 'archival'],
    limit: 6,
    parentId: options.planId,
    ...(options.memoryProject ? { project: options.memoryProject } : {}),
  });
  const snapshot = await readSnapshot(env, options.planId);
  const insight = snapshot ? await gatherInsight(env, snapshot, { owner: env.actor?.id ?? null, record: true }) : null;
  const names = (id: string) => env.portfolio.project(id)?.name ?? env.config.team?.members.find((m) => m.id === id)?.name ?? id;
  const live = insight ? options.focus.map((id) => liveVentureState(insight, id, names)).join('\n\n') : '';
  const conversation = recentConversation(env, options.turns);
  const context = annotateDates(
    [
      teamContext(env),
      sharedDiscussionContext(env, 7_000, question),
      live,
      `Ventures (dossiers):\n${dossierContext({ focus: [...options.focus], budgetChars: options.dossierChars, active: activeVentures(env), ...(env.dossiers ? { overrides: env.dossiers.all() } : {}) })}`,
      snapshot ? `Live portfolio:\n${portfolioContext(snapshot)}` : '',
      hits.length ? `Memories:\n${hits.map(memoryLine).join('\n')}` : '',
      conversation ? `Recent conversation (last few hours):\n${conversation}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  return { context, insight, snapshot, hits };
}

/** A memory as one context line; a curated fact whose source line changed is marked, not passed off as true. */
export function memoryLine(hit: MemoryHit): string {
  const r = hit.record;
  const flag = r.verified === false ? ', UNVERIFIED: its source changed since it was written' : '';
  return `- (${r.tier}${r.project ? `, ${r.project}` : ''}${flag}) ${r.text.slice(0, 380)}`;
}

/**
 * Files the next action an answer ended with as advice. Returns how often it has now been
 * given, so the trace can show "advice repeated (4×)". Nothing is kept off the record.
 */
export function trackAdvice(env: RunEnv, answer: string, source: string, explicit?: string | null): { times: number } | null {
  if (!env.commitments || env.offRecord?.()) return null;
  const advice = explicit ? explicit.replace(/[.!]+$/, '').trim() : adviceFrom(answer);
  if (!advice) return null;
  const { item } = env.commitments.advise({ text: advice, owner: env.actor?.id ?? null, source });
  if (item.times > 1) env.scope.step('memory', `Advice repeated (${item.times}×): ${advice.slice(0, 70)}`, { detail: 'Mark it done (“done with …”) when it is' }).done();
  return { times: item.times };
}

/** "AutoInherit" or "the portfolio", for plan step titles. */
export function focusLabel(env: RunEnv, focus: readonly string[]): string {
  return focus.length ? focus.map((id) => projectName(env, id)).join(', ') : 'the portfolio';
}
