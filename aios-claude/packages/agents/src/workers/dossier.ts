import { localDate } from '@aios/portfolio';
import { projectName, soleVenture, type RunEnv } from '../context';
import { dossierFor, DOSSIERS_WRITTEN } from '../dossiers';
import { gatherInsight, liveVentureState } from '../insight';
import { readSnapshot } from './briefing';
import { toApprovalCard } from './coding';

const DRAFT_PROMPT = [
  'You rewrite the "State" paragraph of a company dossier that an executive assistant reasons from.',
  'Use only facts from LIVE STATE; never invent numbers, dates or events. Keep identifiers exactly as given.',
  'Write 70 to 140 words of plain prose (no lists, no markdown), starting with "As of <today\'s date>:".',
  'Cover: where the code and the release stand (branch, unreleased commits, last work), where planning stands,',
  'which key dates have passed or are close, the sales numbers against the kill criterion, and what is overdue.',
  'State facts only: no advice and no opinions. Reply with the paragraph and nothing else.',
].join('\n');

/** A paragraph from the live facts without a model: the live state's lines, joined. */
export function deterministicState(live: string, today: string): string {
  const lines = live
    .split('\n')
    .slice(1)
    .map((l) => l.replace(/^-\s*/, '').trim())
    .filter((l) => l && !/^Ledger: /.test(l));
  return `As of ${today}: ${lines.join(' ')}`.slice(0, 1_500);
}

/**
 * "Refresh the AutoInherit profile": drafts a new State paragraph from live data (the model writes
 * it when one is online, else it is assembled from the facts), shows old and new on the panel,
 * and changes nothing until the owner authorizes — the model's own facts are at stake.
 */
export async function refreshDossier(env: RunEnv, project?: string): Promise<void> {
  const { scope, callsign, router } = env;
  const id = project ?? soleVenture(env) ?? env.portfolio.projects[0]?.id;
  const dossier = dossierFor(id);
  const name = projectName(env, id);
  if (!id || !dossier) {
    scope.say(`There's no dossier for ${name}, ${callsign}; dossiers exist for the ventures in dossiers.ts.`);
    return;
  }
  if (!env.dossiers) {
    scope.say(`Dossier updates aren't available here, ${callsign}.`);
    return;
  }
  scope.phase('THINKING');
  scope.lobe('memory', 1, 'Refresh dossier');
  const plan = scope.step('orchestrator', `Plan: refresh the ${name} dossier`, { detail: 'Live state → draft → your authorization' });
  const snapshot = await readSnapshot(env, plan.id);
  if (!snapshot) return plan.fail('Portfolio unavailable');
  const insight = await gatherInsight(env, snapshot, { owner: env.actor?.id ?? null, record: true });
  const live = liveVentureState(insight, id, (x) => env.portfolio.project(x)?.name ?? env.config.team?.members.find((m) => m.id === x)?.name ?? x);
  plan.done();
  const today = localDate();
  const previous = env.dossiers.get(id);
  const before = previous?.state ?? dossier.state;
  const step = scope.step('memory', 'Draft the new State paragraph', { detail: 'Facts from live data only' });
  const completion = await router.complete(
    'reason',
    [
      { role: 'system', content: DRAFT_PROMPT },
      { role: 'user', content: `Today: ${today}\n\nCURRENT STATE PARAGRAPH (written ${previous ? localDate(new Date(previous.updatedAt)) : DOSSIERS_WRITTEN}):\n${before}\n\nLIVE STATE:\n${live}` },
    ],
    { preference: env.route, signal: scope.signal, maxTokens: 420, temperature: 0.2 },
  );
  const drafted = completion?.text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/\s+/g, ' ').trim() ?? '';
  const state = drafted.length >= 60 ? drafted.slice(0, 1_500) : deterministicState(live, today);
  step.done(completion && drafted.length >= 60 ? completion.route.label : 'Assembled from the live facts (no model)');
  if (completion) scope.cost(completion.usd, completion.inputTokens, completion.outputTokens, completion.route.model, completion.local);
  scope.artifact({ kind: 'report', title: `${name} dossier — proposed State`, project: id, body: `NEW (${today}):\n${state}\n\nCURRENT (${previous ? localDate(new Date(previous.updatedAt)) : `hand-written ${DOSSIERS_WRITTEN}`}):\n${before}` });
  const gate = await scope.tool('memory', `Policy gate · update the ${name} dossier`, { tool: 'dossier.update', args: { project: id, state, by: env.actor?.id ?? null } });
  if (gate.result.status !== 'pending_approval') {
    scope.say(gate.result.status === 'denied' ? gate.result.reason : `I couldn't open the approval, ${callsign}.`);
    return;
  }
  const card = toApprovalCard(gate.result.approval, 'Jarvis, authorize the dossier', id);
  const gateStep = gate.step.snapshot();
  scope.approval(card);
  env.awaitDecision(card, {
    label: `the ${name} dossier update`,
    onApprove: async (next, approval) => {
      next.scope.resumeStep(gateStep).done('Authorized by owner');
      const applied = await next.gateway.decide(approval.id, 'approve', approval.argsHash, { signal: next.scope.signal });
      next.scope.say(applied.status === 'ok'
        ? `Updated, ${next.callsign}: every answer about ${name} now reasons from today's state.`
        : `The update didn't apply, ${next.callsign}.`);
    },
    onDeny: async (next) => {
      next.scope.resumeStep(gateStep).skip('Denied by owner — dossier unchanged');
      next.scope.say(`Left as it was, ${next.callsign}. The live state still overrides it in every answer.`);
    },
  });
  scope.say(`I've drafted ${name}'s state from today's numbers, ${callsign}; old and new are on your panel. Say “authorize” to make it the one I reason from.`);
}
