import type { PortfolioSnapshot, ProjectSnapshot } from '@aios/portfolio';
import { nextStepOf, spokenLabel, type RunEnv } from './context';
import { plural, relativeDays, spokenCount } from './jarvis-persona';
import { readSnapshot } from './workers/briefing';
import { draftEnvPatch } from './workers/coding';
import { retrieve } from './workers/memory';
import { requestTests, runApprovedTests, testSentence } from './workers/operations';

/** Visual pacing between lobes so a human can follow the wave; every step is still real work. */
const BEAT = 650;

function pickSubject(env: RunEnv, snapshot: PortfolioSnapshot): ProjectSnapshot | undefined {
  const eligible = snapshot.projects.filter((p) => p.exists && env.portfolio.project(p.id)?.tests);
  return eligible.find((p) => env.portfolio.project(p.id)?.env) ?? eligible[0];
}

/**
 * The neural diagnostic: a full, real run over the owner's most active project —
 * rank → plan → recall → research → code → verify → policy gate → (authorized) test run.
 */
export async function runDiagnostic(env: RunEnv): Promise<void> {
  const { scope, callsign } = env;
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Diagnostic');
  const root = scope.step('orchestrator', 'Neural diagnostic', { detail: 'Rank → plan → recall → research → code → verify → authorize' });
  const snapshot = await readSnapshot(env, root.id);
  if (!snapshot) return root.fail('Portfolio unavailable');
  const subject = pickSubject(env, snapshot);
  if (!subject) {
    root.fail('No project with a test script');
    scope.say(`I need at least one project with a test script in aios.config.json to run the diagnostic, ${callsign}.`);
    return;
  }
  const name = subject.name;
  const nearest = snapshot.deadlines.find((d) => d.project === subject.id && d.daysLeft >= 0);
  scope.say(
    `Running the neural diagnostic, ${callsign}. ${name} is your most active project — ${subject.activity.claudeSessions} Claude sessions${nearest ? ` and the ${spokenLabel(nearest.label)} ${relativeDays(nearest.daysLeft)}` : ''} — so it's today's subject.`,
  );
  await scope.pause(BEAT * 2);

  // 1 · Prefrontal: decompose the goal.
  scope.lobe('orchestrator', 1, 'Goal decomposition');
  const plan = scope.step('orchestrator', `Decompose: ${name} launch readiness`, {
    parentId: root.id,
    detail: '1 recall context · 2 scan env usage · 3 draft template patch · 4 verify · 5 run unit suite (needs authorization)',
  });
  await scope.pause(BEAT);
  plan.done('5 steps routed to memory, research, coding and operations');

  // 2 · Temporal core: hybrid retrieval injects context.
  const next = nextStepOf(subject);
  const query = `${name} launch deadline next step AI provider env keys ${next ?? ''}`.trim();
  const hits = await retrieve(env, query, { tiers: ['semantic', 'procedural', 'episodic'], project: subject.id, limit: 5, parentId: root.id });
  await scope.pause(BEAT * 1.4);

  // 3–4 · Right hemisphere scans, left hemisphere writes, then verify.
  const config = env.portfolio.project(subject.id);
  const draft = config?.env ? await draftEnvPatch(env, subject.id, root.id, BEAT) : null;
  await scope.pause(BEAT);

  // 5 · Operations behind the policy gate.
  const opened = await requestTests(env, subject.id, root.id);
  if (!opened) {
    root.fail('Policy gate unavailable');
    return;
  }
  root.block('Holding at the policy gate');
  const rootStep = root.snapshot();
  const found = draft?.item ? `${name} reads ${spokenCount(draft.keys.length, 'setting')} its env template never mentions; the patch is drafted on your right panel${draft.applies ? ' and applies cleanly' : ''}.` : `${hits.length ? `${plural(hits.length, 'memory', 'memories')} surfaced and ` : ''}${name}'s template is already complete.`;
  scope.say(`${found} Running the unit suite executes code, so I need your authorization — say “authorize” or press the button.`);

  env.awaitDecision(opened.card, {
    label: `the ${name} test run`,
    onApprove: async (resume, approval) => {
      resume.scope.resumeStep(opened.gate).done('Authorized by owner');
      const result = await runApprovedTests(resume, approval, subject.id);
      const rootAgain = resume.scope.resumeStep(rootStep);
      if (!result) {
        rootAgain.fail('Test run did not start');
        return;
      }
      if (result.summary.ok) rootAgain.done('Authorized · suite passed');
      else rootAgain.fail('Authorized · suite reported failures');
      resume.scope.lobe('memory', 0.8, 'Episodic write');
      const outcome = testSentence(result, name, '').replace(/\.$/, '');
      const patchLine = draft?.item && result.summary.ok ? ' and the patch is waiting in your outbox; say “apply the patch” when you want it in the repo' : '';
      const close = nearest ? ` ${nearest.daysLeft === 1 ? 'One day' : `${capitalizeNumber(nearest.daysLeft)} days`} to the ${spokenLabel(nearest.label)}, ${resume.callsign}.` : '';
      resume.scope.say(`${outcome}${patchLine}.${close}`);
    },
    onDeny: async (resume) => {
      resume.scope.resumeStep(opened.gate).skip('Denied by owner — nothing ran');
      resume.scope.resumeStep(rootStep).done('Stopped at the policy gate (denied)');
      resume.scope.say(`Understood, ${resume.callsign} — nothing ran.${draft?.item ? ' The patch stays in your outbox.' : ''}`);
    },
  });
}

const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
function capitalizeNumber(n: number): string {
  return WORDS[n] ?? String(n);
}
