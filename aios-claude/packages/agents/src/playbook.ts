import type { IntentKind } from './intents';

/**
 * The J.A.R.V.I.S. playbook: prompts the owner can say or type, each tailored to one of
 * their ventures and mapped to the command it triggers. Every entry is parsed by the real
 * grammar in a test, so a prompt listed here is a prompt that works. Isomorphic, no
 * runtime imports (the playbook doc generator loads this file with Node type stripping).
 */

export const PLAYBOOK_CATEGORIES = [
  'Daily command',
  'Sell',
  'Customers & relationships',
  'Founders',
  'Build & ship',
  'Counsel',
  'Memory & research',
  'Control',
] as const;
export type PlaybookCategory = (typeof PLAYBOOK_CATEGORIES)[number];

export interface PlaybookEntry {
  /** What to say or type. */
  say: string;
  /** The command it resolves to. */
  kind: IntentKind;
  /** Project id when the grammar should resolve one. */
  project?: string;
  category: PlaybookCategory;
  /** Why this prompt earns its place: what J.A.R.V.I.S. does with it. */
  why: string;
}

const e = (category: PlaybookCategory, say: string, kind: IntentKind, why: string, project?: string): PlaybookEntry => ({ say, kind, category, why, ...(project ? { project } : {}) });

/**
 * AutoInherit HQ: the prompts both founders use. Other ventures were archived on 2026-10-19
 * (their prompts live in git history); this file is AutoInherit-only so the shared HQ ships
 * nothing about them.
 */
export const PLAYBOOK: readonly PlaybookEntry[] = [
  // ── Daily command ─────────────────────────────────────────────────────────
  e('Daily command', 'Brief me', 'brief', 'Conversations against the kill criterion, what your co-founder left you, then leads or code'),
  e('Daily command', 'Catch me up', 'brief', 'The same briefing when you have been away'),
  e('Daily command', 'What should I focus on today?', 'focus', 'One action: asks waiting on you, new leads, pace, the next date, the plan on file'),
  e('Daily command', 'Plan my day', 'focus', "Today's ladder, pushiest item first"),
  e('Daily command', 'Deadlines', 'deadlines', 'Sales loop, paid SKU, feature freeze and the kill criterion, read live from planning'),
  e('Daily command', 'How many days until the kill criterion?', 'deadlines', 'The countdown, to the day'),
  e('Daily command', 'Is the AutoInherit dev server up?', 'services', 'Health of the local dev server (on the Mac)'),

  // ── Sell ──────────────────────────────────────────────────────────────────
  e('Sell', 'How are AutoInherit sales?', 'sales', 'Conversations, pace, pilots, paying firms and the latest stage moves from the CRM'),
  e('Sell', 'How many conversations have we logged?', 'sales', 'The count that decides December 14, with pace'),
  e('Sell', "What's in the pipeline?", 'sales', 'Firms by stage: Lead, Contacted, Conversation, demo, Pilot, Paying'),
  e('Sell', 'Any new leads?', 'sales', 'Website leads waiting in the CRM inbox'),
  e('Sell', 'Give it to me straight: are we on pace for December?', 'counsel', 'Pace maths from the live CRM feed, no softening'),
  e('Sell', 'Should we make the attorney pilot free?', 'counsel', 'Pilot pricing is open; J.A.R.V.I.S. takes a side'),
  e('Sell', 'Which is better, attorneys first or advisors first?', 'counsel', 'Segment order against the pilot requirement'),
  e('Sell', 'What do you think about splitting the twenty conversations ten and ten?', 'counsel', 'The advisor/attorney split neither founder has accepted yet'),
  e('Sell', "What's the risk of cold emailing Nevada firms before the counsel session?", 'counsel', 'CAN-SPAM, the telemarketing statute and the approved-claims sheet'),
  e('Sell', 'Push back on adding vault features before a firm pays us', 'counsel', 'Invites the pushback you asked for'),
  e('Sell', 'What would a Nevada estate attorney ask in the first call?', 'ask', 'Prepares the call-guide answers'),
  e('Sell', 'Draft my opening line for a cold call to an estate firm', 'ask', 'A line you can actually say'),
  e('Sell', 'What objections will a law firm raise about the switch?', 'ask', 'Custody, liability and notarization objections, answered'),
  e('Sell', 'Write a follow-up for a firm that went quiet after the demo', 'ask', 'Two short paragraphs to paste into the CRM reply'),
  e('Sell', 'What must be true before a firm pays us?', 'ask', 'The checklist between a pilot and revenue'),
  e('Sell', 'What does the pro console sell to a law firm?', 'ask', 'The enterprise product in one breath'),
  e('Sell', 'Walk me through the AutoInherit pricing', 'ask', '$11 a month or $108 a year, the trial, and what Stripe must match'),

  // ── Customers & relationships ─────────────────────────────────────────────
  e('Customers & relationships', 'Research the lead list', 'research', '114 researched firms: Nevada first, then the West Coast; how to read the confidence notes'),
  e('Customers & relationships', 'Research the wealth manager channel', 'research', 'Why RIAs are their own segment, cited'),
  e('Customers & relationships', 'Research the lawyer problem', 'research', 'What a law firm needs from AutoInherit before it says yes'),
  e('Customers & relationships', 'Who should we call first in Nevada?', 'ask', 'Fit ranking from the lead research, in one answer'),
  e('Customers & relationships', 'How do we keep leads to public business information only?', 'ask', 'The lead rules: no scraping behind logins, no guessed emails'),
  e('Customers & relationships', 'What did we decide about the attorney pilot?', 'research', 'Every pilot decision on file, cited'),
  e('Customers & relationships', 'What do you remember about the Reno firm?', 'memory_search', 'Notes either founder taught J.A.R.V.I.S. about a firm'),
  e('Customers & relationships', 'Remember that the Reno firm prefers morning calls', 'remember', 'A shared note: both founders’ J.A.R.V.I.S. know it'),
  e('Customers & relationships', 'Explain the RIA channel in two sentences', 'ask', 'The advisor pitch, short enough to say'),

  // ── Founders ──────────────────────────────────────────────────────────────
  e('Founders', 'Any messages?', 'team_read', 'What your co-founder left since you last looked'),
  e('Founders', 'What did Jansen say?', 'team_read', "Jansen's latest, read aloud"),
  e('Founders', 'What did Roman say?', 'team_read', "Roman's latest, read aloud"),
  e('Founders', 'What does Jansen need from me?', 'team_asks', 'Asks waiting on you, oldest first'),
  e('Founders', 'What does Roman need from me?', 'team_asks', 'Asks waiting on you, oldest first'),
  e('Founders', 'Any open asks?', 'team_asks', 'Both directions: waiting on you, and what you are waiting on'),
  e('Founders', 'Tell Jansen the Reno firm wants a demo Thursday', 'team_post', 'A note on the board; on screen at once if Jansen is online'),
  e('Founders', 'Tell Roman the demo went well', 'team_post', 'A note on the board; on screen at once if Roman is online'),
  e('Founders', 'Ask Jansen to send the pilot terms', 'team_post', 'An ask: it stays open until someone marks it done'),
  e('Founders', "Remind Roman to log yesterday's call", 'team_post', 'A reminder is an ask with a nudge'),
  e('Founders', 'Log a decision: the attorney pilot is free for sixty days', 'team_post', 'Filed as a decision both founders can find later'),
  e('Founders', 'Post to the team: the bar directory terms are read', 'team_post', 'A note for everyone'),
  e('Founders', 'Should we split the twenty conversations by founder?', 'counsel', 'Who owns which segment, judged against the focus lock'),

  // ── Build & ship ──────────────────────────────────────────────────────────
  e('Build & ship', 'Status on AutoInherit', 'project_status', 'Branch, last commit, pull requests and planning position', 'autoinherit'),
  e('Build & ship', 'What shipped this week?', 'code_activity', 'Commits on the tracked branch and open pull requests'),
  e('Build & ship', 'Any open pull requests?', 'code_activity', 'What is waiting for review on GitHub'),
  e('Build & ship', 'Should we merge the CRM branch to main today?', 'counsel', 'The sales link is not live until it is; the trade-off, judged'),
  e('Build & ship', 'Review the uncommitted changes in AutoInherit', 'review_changes', 'Read-only diff review: credentials, conflict markers, debug output (on the Mac)', 'autoinherit'),
  e('Build & ship', 'How should I commit AutoInherit?', 'commit_plan', 'Explicit-path staging plan, never git add -A (on the Mac)', 'autoinherit'),
  e('Build & ship', 'Check env drift in AutoInherit', 'env_drift', 'Keys the code reads that .env.local.example never documents (on the Mac)', 'autoinherit'),
  e('Build & ship', 'Run the AutoInherit tests', 'run_tests', 'The unit suite, behind your authorization (on the Mac)', 'autoinherit'),
  e('Build & ship', 'Apply the patch to AutoInherit', 'apply_patch', 'Writes the drafted env template patch after a second authorization (on the Mac)', 'autoinherit'),
  e('Build & ship', "What's the risk of keeping Legacy in localStorage for the pilot?", 'counsel', 'A cleared cache loses an estate plan; the trade-off, judged'),
  e('Build & ship', 'Explain the two encryption layers in AutoInherit', 'ask', 'Envelope encryption at rest and zero-knowledge sealing in the browser'),
  e('Build & ship', 'Summarize the CRM focus lock rules', 'ask', 'One goal, three tasks a day, two-founder overrides'),
  e('Build & ship', 'Research the Stripe webhook setup', 'research', 'The five events and the signing secret, from the launch checklist'),
  e('Build & ship', 'Research the launch checklist', 'research', 'Render, Atlas, Resend, Stripe and legal steps, cited by line'),

  // ── Counsel ───────────────────────────────────────────────────────────────
  e('Counsel', 'Should I keep building the CRM or start selling?', 'counsel', 'A verdict measured against the build-versus-sell guardrail'),
  e('Counsel', 'Convince me to stop building and start selling', 'counsel', 'The sales-loop argument, made properly'),
  e('Counsel', 'Sanity check: is December fourteenth realistic?', 'counsel', 'Pace against the three counters'),
  e('Counsel', 'Be honest: what are we avoiding?', 'counsel', 'Reads the open questions for the answer'),
  e('Counsel', 'Tear my December plan apart', 'counsel', 'Adversarial review of the kill-criterion plan'),
  e('Counsel', 'Second opinion: should the pilot be paid?', 'counsel', 'Pilot economics against the paid SKU date'),
  e('Counsel', 'Gut check: should the pilot be ten clients or five?', 'counsel', 'Pilot size against the attorney calendar'),
  e('Counsel', 'Should we ship the will templates before a Nevada attorney reviews them?', 'counsel', 'The legal memo says no; hear it said plainly'),
  e('Counsel', 'Is it time to stop coding and sell?', 'counsel', 'The CRM is built; what is left is customers'),
  e('Counsel', 'Should AIOS get a feature before AutoInherit gets a customer?', 'counsel', 'The tool in service of the company, not the other way round'),

  // ── Memory & research ─────────────────────────────────────────────────────
  e('Memory & research', 'What do you remember about the kill criterion?', 'memory_search', 'Hybrid BM25 + vector recall, source-verified'),
  e('Memory & research', 'Recall the CRM AI provider decision', 'memory_search', 'Ollama in development, Claude in production'),
  e('Memory & research', 'Remember that the attorney pilot is paid', 'remember', 'Files a dated note both founders can later forget'),
  e('Memory & research', 'Forget that the attorney pilot is paid', 'forget', 'Removes the note and every turn that repeated it'),
  e('Memory & research', 'What did we decide about the CRM AI provider?', 'research', 'From the CRM state file, cited', 'autoinherit'),
  e('Memory & research', 'Why did we decide the will ships first?', 'research', 'The 2026-09-15 decision, cited'),
  e('Memory & research', 'Look up the CAN-SPAM requirements', 'research', 'What cold email must carry, from the compliance notes'),
  e('Memory & research', 'Find the focus lock rules', 'research', 'One goal each, three tasks a day, cited'),

  // ── Control ───────────────────────────────────────────────────────────────
  e('Control', 'What can you do?', 'help', 'Capabilities card and every command'),
  e('Control', 'Show me the playbook', 'playbook', 'Every tailored prompt on the panel'),
  e('Control', 'Run the neural diagnostic', 'diagnostic', 'A real end-to-end run on AutoInherit, stopping at the policy gate (on the Mac)'),
  e('Control', 'Engage the kill switch', 'kill', 'Aborts running work, voids approvals, blocks execution'),
  e('Control', 'Release the kill switch', 'kill', 'Releases the switch and resumes execution'),
  e('Control', 'Authorize', 'approve', 'Approves the single pending card, bound to its argument hash'),
  e('Control', 'Deny', 'deny', 'Refuses the pending card; nothing runs'),
  e('Control', 'Cancel', 'cancel', 'Stops the current run'),
];

/** The categories that belong to one venture (research and open questions carry no project id in the grammar). */
export const VENTURE_CATEGORIES: Record<string, readonly PlaybookCategory[]> = {
  autoinherit: PLAYBOOK_CATEGORIES,
};

/** Cross-venture categories every filter keeps. */
const SHARED_CATEGORIES: readonly PlaybookCategory[] = ['Daily command', 'Founders', 'Control'];

/** True when an entry belongs to a venture: its own project id, its venture's categories, or a shared category without a project. */
export function inVenture(entry: PlaybookEntry, venture: string): boolean {
  if (entry.project) return entry.project === venture;
  return (VENTURE_CATEGORIES[venture] ?? []).includes(entry.category) || SHARED_CATEGORIES.includes(entry.category);
}

/** Entries for one venture, plus the cross-venture ones that name no project. */
export function playbookFor(project?: string): PlaybookEntry[] {
  if (!project) return [...PLAYBOOK];
  return PLAYBOOK.filter((p) => inVenture(p, project));
}

/** The playbook as a Markdown document (docs/JARVIS-PLAYBOOK.md is generated from this). */
export function playbookMarkdown(): string {
  const lines = ['# J.A.R.V.I.S. playbook', '', 'Every prompt below is parsed by the command grammar in a test, so each one works as written. Say it, type it, or pick it from ⌘K.', ''];
  for (const category of PLAYBOOK_CATEGORIES) {
    const entries = PLAYBOOK.filter((p) => p.category === category);
    if (!entries.length) continue;
    lines.push(`## ${category}`, '');
    lines.push('| Say | What J.A.R.V.I.S. does | Command |', '|---|---|---|');
    for (const p of entries) lines.push(`| ${p.say} | ${p.why} | \`${p.kind}\`${p.project ? ` · ${p.project}` : ''} |`);
    lines.push('');
  }
  return lines.join('\n');
}
