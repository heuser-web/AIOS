import type { ApprovalCard, Step } from '../events';
import { projectName, type RunEnv } from '../context';
import { spokenCount } from '../jarvis-persona';
import type { TestRunResult } from '../tools';
import { toApprovalCard } from './coding';

/** Opens the policy gate for a test run; the card is emitted and the HUD locks crimson. */
export async function requestTests(env: RunEnv, projectId: string, parentId: string | null = null): Promise<{ card: ApprovalCard; gate: Step } | null> {
  const { scope, callsign } = env;
  const name = projectName(env, projectId);
  scope.route('orchestrator', 'operations');
  scope.lobe('operations', 1, 'Policy gate');
  const gate = await scope.tool('operations', `Policy gate · run ${name} ${env.portfolio.project(projectId)?.tests?.label ?? 'tests'}`, { tool: 'tests.run', args: { project: projectId } }, { parentId });
  if (gate.result.status === 'pending_approval') {
    const card = toApprovalCard(gate.result.approval, 'Jarvis, authorize the test run', projectId);
    scope.approval(card);
    return { card, gate: gate.step.snapshot() };
  }
  if (gate.result.status === 'denied') scope.say(gate.result.code === 'invalid_args' ? `${name} has no test script registered, ${callsign}.` : gate.result.reason);
  return null;
}

/** One spoken sentence for a test result. Pass an empty callsign to omit the address. */
export function testSentence(result: TestRunResult, name: string, callsign: string): string {
  const s = result.summary;
  const to = callsign ? `, ${callsign}` : '';
  const seconds = s.durationMs !== null ? ` in ${(s.durationMs / 1000).toFixed(1)} seconds` : '';
  if (result.timedOut) return `${name}'s suite ran past three minutes, so I stopped it${to}. Partial output is on your panel.`;
  if (result.aborted) return `I stopped ${name}'s test run${to}.`;
  if (s.ok) {
    if (s.total !== null && s.passed !== null) return `All ${s.passed} of ${s.total} ${name} tests pass${seconds}${to}.`;
    if (s.framework === 'tsc') return `${name}'s typecheck is clean${to}.`;
    return `${name}'s check passed${seconds}${to}.`;
  }
  const failed = s.failed ?? 0;
  const first = s.failures[0] ? `; the first is “${s.failures[0].slice(0, 70)}”` : '';
  if (s.total !== null) return `${spokenCount(failed, 'test')} of ${s.total} failed in ${name}${first}. Logs are on your right panel.`;
  if (s.framework === 'tsc') return `${name}'s typecheck found ${spokenCount(failed, 'error')}${first}.`;
  return `${name}'s check failed with exit code ${result.exitCode ?? 'unknown'}${first}. Logs are on your right panel.`;
}

/** Executes an approved test run, streaming every line into its trace step. */
export async function runApprovedTests(env: RunEnv, approval: { id: string; argsHash: string }, projectId: string): Promise<TestRunResult | null> {
  const { scope } = env;
  const config = env.portfolio.project(projectId);
  scope.phase('EXECUTING');
  scope.route('orchestrator', 'operations');
  scope.lobe('operations', 1, 'Running suite');
  const step = scope.step('operations', `npm run ${config?.tests?.script ?? 'test'} · ${projectName(env, projectId)}`, { tool: 'tests.run', tier: 'APPROVAL_REQUIRED' });
  let lines = 0;
  const result = await env.gateway.decide<TestRunResult>(approval.id, 'approve', approval.argsHash, {
    signal: scope.signal,
    log: (line) => {
      lines += 1;
      if (lines % 8 === 0) scope.lobe('operations', 0.7);
      scope.log(step.id, line);
    },
  });
  if (result.status === 'ok') {
    const s = result.result.summary;
    const text = s.total !== null ? `${s.passed ?? 0}/${s.total} passed` : s.ok ? 'passed' : `exit ${result.result.exitCode}`;
    if (s.ok) step.done(`${text} · ${(result.result.durationMs / 1000).toFixed(1)} s`);
    else step.fail(text);
    scope.artifact({
      kind: 'log',
      title: `${projectName(env, projectId)} — ${result.result.command}`,
      project: projectId,
      body: [`$ ${result.result.command}   (cwd ${result.result.cwd})`, ...result.result.tail, '', `exit ${result.result.exitCode} · ${result.result.durationMs} ms · ${s.framework}`].join('\n'),
      meta: { ok: s.ok, passed: s.passed ?? -1, failed: s.failed ?? -1, total: s.total ?? -1 },
    });
    return result.result;
  }
  step.fail(result.status === 'error' ? result.error : result.status === 'denied' ? result.reason : 'blocked');
  scope.say(result.status === 'denied' ? result.reason : `The test run failed to start: ${result.status === 'error' ? result.error : 'unknown'}.`);
  return null;
}

export async function runTests(env: RunEnv, projectId: string): Promise<void> {
  const { scope, callsign } = env;
  const name = projectName(env, projectId);
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Plan test run');
  const opened = await requestTests(env, projectId);
  if (!opened) return;
  env.awaitDecision(opened.card, {
    label: `the ${name} test run`,
    onApprove: async (next, approval) => {
      next.scope.resumeStep(opened.gate).done('Authorized by owner');
      const result = await runApprovedTests(next, approval, projectId);
      if (result) next.scope.say(testSentence(result, name, next.callsign));
    },
    onDeny: async (next) => {
      next.scope.resumeStep(opened.gate).skip('Denied by owner — nothing ran');
      next.scope.say(`Understood, ${next.callsign}. Nothing ran.`);
    },
  });
  scope.say(`Running ${name}'s suite executes its code, ${callsign}, so I need your authorization — say “authorize” or press the button.`);
}
