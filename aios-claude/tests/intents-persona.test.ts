import { describe, expect, it } from 'vitest';
import { isApprovalUtterance, isDenialUtterance, normalizeUtterance, parseIntent } from '@aios/agents/intents';
import { enforceVocalBrevity, splitSentences, toSpeech } from '@aios/agents/persona';

const projects: Record<string, string> = { autoinherit: 'autoinherit', 'auto inherit': 'autoinherit', crm: 'autoinherit', gomojo: 'gomojo', 'go mojo': 'gomojo', roblox: 'roblox', 'investor council': 'goinvesting' };
const findProject = (text: string) => Object.entries(projects).find(([name]) => text.toLowerCase().includes(name))?.[1];
const parse = (text: string) => parseIntent(text, { findProject });

describe('command grammar', () => {
  it.each([
    ['Jarvis, run the neural diagnostic', { kind: 'diagnostic' }],
    ['Brief me', { kind: 'brief' }],
    ["what's the status?", { kind: 'brief' }],
    ['Status on GoMojo', { kind: 'project_status', project: 'gomojo' }],
    ["What's next for Go Mojo?", { kind: 'project_status', project: 'gomojo' }],
    ['AutoInherit', { kind: 'project_status', project: 'autoinherit' }],
    ['What should I focus on today?', { kind: 'focus' }],
    ['deadlines', { kind: 'deadlines' }],
    ['How many days until the kill criterion?', { kind: 'deadlines' }],
    ['Run the demo', { kind: 'diagnostic' }],
    ['Apply the patch to the demo app', { kind: 'apply_patch' }],
    ['Is the investor council up?', { kind: 'services' }],
    ['Check env drift in AutoInherit', { kind: 'env_drift', project: 'autoinherit' }],
    ['Review the uncommitted changes in GoMojo', { kind: 'review_changes', project: 'gomojo' }],
    ['How should I commit the Roblox kit?', { kind: 'commit_plan', project: 'roblox' }],
    ['Run the AutoInherit tests', { kind: 'run_tests', project: 'autoinherit' }],
    ['Apply the patch to AutoInherit', { kind: 'apply_patch', project: 'autoinherit' }],
    ['Research the CRM AI provider decision', { kind: 'research', query: 'the CRM AI provider decision', project: 'autoinherit' }],
    ['What do you remember about the kill criterion?', { kind: 'memory_search', query: 'the kill criterion' }],
    ['Remember that Reno launches after Vegas', { kind: 'remember', note: 'Reno launches after Vegas' }],
    ['Forget that Reno launches after Vegas', { kind: 'forget', query: 'Reno launches after Vegas' }],
    ['Jarvis, delete the note about Closet', { kind: 'forget', query: 'Closet' }],
    ['forget it', { kind: 'ask', question: 'forget it' }],
    ['Jarvis, authorize deployment', { kind: 'approve', scope: 'deployment' }],
    ['yes, proceed', { kind: 'approve' }],
    ['Deny', { kind: 'deny' }],
    ['cancel', { kind: 'cancel' }],
    ['Engage the kill switch', { kind: 'kill', engage: true }],
    ['release the kill switch', { kind: 'kill', engage: false }],
    ['Tell me a joke about compilers', { kind: 'ask', question: 'Tell me a joke about compilers' }],
  ])('%s', (text, expected) => {
    expect(parse(text)).toEqual(expected);
  });

  it('strips the wake word and courtesy, and reports the wake word', () => {
    expect(normalizeUtterance('Hey Jarvis, could you please brief me?')).toEqual({ text: 'brief me', original: 'brief me', wake: true });
    expect(normalizeUtterance('brief me, Jarvis.').wake).toBe(true);
    expect(normalizeUtterance('brief me').wake).toBe(false);
  });

  it('only treats short utterances as authorizations', () => {
    expect(isApprovalUtterance('Jarvis, authorize the test run')).toBe(true);
    expect(isApprovalUtterance('approve the plan for the whole quarter and then email everyone the results')).toBe(false);
    expect(isDenialUtterance('No, stand down')).toBe(true);
    expect(isDenialUtterance('Brief me')).toBe(false);
  });
});

describe('vocal brevity law', () => {
  it('speaks at most three sentences and moves the rest to the panel', () => {
    const r = enforceVocalBrevity('One. Two is here. Three as well. Four should be overflow. Five too.');
    expect(r.spoken).toBe('One. Two is here. Three as well.');
    expect(r.overflow).toContain('Four should be overflow.');
    expect(r.truncated).toBe(true);
  });

  it('never reads code, lists or URLs aloud', () => {
    const r = enforceVocalBrevity('Here is the fix:\n```ts\nconst a = 1;\n```\n- step one\n- step two\nDetails at https://example.com/x.');
    expect(r.spoken).not.toMatch(/const a|step one|https/);
    expect(r.spoken).toContain('the link on your panel');
    expect(r.overflow).toContain('const a = 1;');
  });

  it('caps a single run-on sentence by words', () => {
    const r = enforceVocalBrevity(`${'word '.repeat(90)}end.`, { maxWords: 20 });
    expect(r.spoken.split(/\s+/).length).toBeLessThanOrEqual(20);
  });

  it('does not split on decimals, versions or file names', () => {
    expect(splitSentences('Tests ran in 4.7 seconds on v2.0 in drafts.ts today. Next one.')).toHaveLength(2);
  });

  it('pronounces identifiers, dates and project names', () => {
    expect(toSpeech('Set CRM_AI_PROVIDER and ANTHROPIC_API_KEY by 2026-12-14 for AutoInherit in IS101')).toBe(
      'Set C.R.M. A.I. provider and anthropic A.P.I. key by December 14, 2026 for Auto Inherit in I.S. one-oh-one',
    );
  });
});
