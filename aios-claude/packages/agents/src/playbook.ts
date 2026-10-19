import type { IntentKind } from './intents';

/**
 * The J.A.R.V.I.S. playbook: prompts the owner can say or type, each tailored to one of
 * their ventures and mapped to the command it triggers. Every entry is parsed by the real
 * grammar in a test, so a prompt listed here is a prompt that works. Isomorphic, no
 * runtime imports (the playbook doc generator loads this file with Node type stripping).
 */

export const PLAYBOOK_CATEGORIES = [
  'Daily command',
  'LifeSwitch · sell',
  'LifeSwitch · build',
  'GoMojo · grow',
  'GoMojo · engine',
  'Investor Council',
  'Counsel',
  'Engineering',
  'Memory & research',
  'Side projects',
  'AIOS & control',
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

export const PLAYBOOK: readonly PlaybookEntry[] = [
  // ── Daily command ─────────────────────────────────────────────────────────
  e('Daily command', 'Brief me', 'brief', 'Portfolio, the nearest deadline, live money and services in three sentences'),
  e('Daily command', 'Catch me up', 'brief', 'The same briefing when you have been away'),
  e('Daily command', 'What should I focus on today?', 'focus', 'One priority from deadline math, activity and the next step on file'),
  e('Daily command', 'Plan my day', 'focus', 'Priority ladder across every project, pushiest item first'),
  e('Daily command', 'Deadlines', 'deadlines', 'Every dated milestone read live from your GSD planning files'),
  e('Daily command', 'How many days until the kill criterion?', 'deadlines', 'The LifeSwitch countdown, to the day'),
  e('Daily command', 'Check services', 'services', 'Ollama, the Investor Council API, the Roblox proxy and the LifeSwitch dev server'),
  e('Daily command', 'Is Ollama up?', 'services', 'Health of the local model that answers every open question'),
  e('Daily command', 'How is my investor account doing?', 'investing', 'Equity, percent since the $100k start and today, from the running council'),
  e('Daily command', 'How are LifeSwitch sales?', 'sales', 'Conversations against the kill criterion, pilots, paying firms and new leads'),
  e('Daily command', 'Any new leads?', 'sales', 'Inbound website leads waiting in the CRM'),

  // ── LifeSwitch · sell ─────────────────────────────────────────────────────
  e('LifeSwitch · sell', 'How many conversations have we logged?', 'sales', 'The count that decides December 14, with pace'),
  e('LifeSwitch · sell', "What's in the pipeline?", 'sales', 'Firms by stage: Lead, Contacted, Conversation, demo, Pilot, Paying'),
  e('LifeSwitch · sell', 'Key dates for LifeSwitch', 'deadlines', 'Sales loop, feature freeze and the kill-criterion date', 'lifeswitch'),
  e('LifeSwitch · sell', 'Should I keep building the CRM or start selling?', 'counsel', 'A verdict measured against the build-versus-sell guardrail', 'lifeswitch'),
  e('LifeSwitch · sell', 'Is it worth making the attorney pilot free?', 'counsel', 'Pilot pricing is an open question; J.A.R.V.I.S. takes a side'),
  e('LifeSwitch · sell', 'What do you think about splitting the twenty conversations ten and ten?', 'counsel', 'The advisor/attorney split both founders have not accepted yet'),
  e('LifeSwitch · sell', 'Give it to me straight: are we on pace for December?', 'counsel', 'Pace maths from the live CRM feed, no softening'),
  e('LifeSwitch · sell', 'Push back on my plan to add vault features before a firm pays us', 'counsel', 'Invites the pushback you asked for'),
  e('LifeSwitch · sell', "What's the risk of cold emailing Nevada firms before the counsel session?", 'counsel', 'CAN-SPAM, telemarketing statute and the approved-claims sheet'),
  e('LifeSwitch · sell', 'Which is better, attorneys first or advisors first?', 'counsel', 'Segment order against the pilot requirement'),
  e('LifeSwitch · sell', 'Why did we decide the will ships first?', 'research', 'Cited from the 2026-09-15 decision in the project brief'),
  e('LifeSwitch · sell', 'What did we decide about the CRM AI provider?', 'research', 'Ollama in dev, Claude in production, from the CRM state file', 'lifeswitch'),
  e('LifeSwitch · sell', 'Research the launch checklist', 'research', 'Render, Atlas, Resend, Stripe and legal steps, cited by line'),
  e('LifeSwitch · sell', 'What do you remember about the attorney pilot?', 'memory_search', 'Every pilot fact in memory, ranked'),
  e('LifeSwitch · sell', 'Walk me through the LifeSwitch pricing', 'ask', '$11 a month or $108 a year, the trial, and what Stripe must match'),
  e('LifeSwitch · sell', 'Explain the LifeSwitch kill rule in plain English', 'ask', 'What happens if there is no paying customer after twenty conversations'),
  e('LifeSwitch · sell', 'What does the pro console sell to a law firm?', 'ask', 'The enterprise product in one breath'),
  e('LifeSwitch · sell', 'What would a Nevada estate attorney ask in the first call?', 'ask', 'Prepares the call guide answers'),
  e('LifeSwitch · sell', 'Draft my opening line for a cold call to an estate firm', 'ask', 'A line you can actually say, in your voice'),
  e('LifeSwitch · sell', 'What objections will a law firm raise about the switch?', 'ask', 'Custody, liability and notarization objections, answered'),
  e('LifeSwitch · sell', 'What must be true before a firm pays us?', 'ask', 'The checklist between a pilot and revenue'),
  e('LifeSwitch · sell', "Are the founders' postal addresses set up for cold email?", 'ask', 'One of the open items before outreach'),
  e('LifeSwitch · sell', 'What would make me kill LifeSwitch in December?', 'ask', 'The honest version of the kill criterion'),

  // ── LifeSwitch · build ────────────────────────────────────────────────────
  e('LifeSwitch · build', 'Status on LifeSwitch', 'project_status', 'Branch, uncommitted files, last commit and planning position', 'lifeswitch'),
  e('LifeSwitch · build', 'Review the uncommitted changes in LifeSwitch', 'review_changes', 'Read-only diff review: credentials, conflict markers, debug output', 'lifeswitch'),
  e('LifeSwitch · build', "What's changed in LifeSwitch?", 'review_changes', 'The same review, said casually', 'lifeswitch'),
  e('LifeSwitch · build', 'How should I commit the CRM?', 'commit_plan', 'Explicit-path staging plan for the uncommitted CRM, never git add -A', 'lifeswitch'),
  e('LifeSwitch · build', 'Check env drift in LifeSwitch', 'env_drift', 'Keys the code reads that .env.local.example never documents', 'lifeswitch'),
  e('LifeSwitch · build', 'Run the LifeSwitch tests', 'run_tests', 'The 193-test unit suite, behind your authorization', 'lifeswitch'),
  e('LifeSwitch · build', 'Apply the patch to LifeSwitch', 'apply_patch', 'Writes the drafted env template patch after a second authorization', 'lifeswitch'),
  e('LifeSwitch · build', 'Should I ship the will templates before a Nevada attorney reviews them?', 'counsel', 'The legal memo says no; hear it said plainly'),
  e('LifeSwitch · build', 'Am I wrong to keep Legacy in localStorage for the pilot?', 'counsel', 'A cleared cache loses an estate plan; the trade-off, judged'),
  e('LifeSwitch · build', 'Explain the two encryption layers in LifeSwitch', 'ask', 'Envelope encryption at rest and zero-knowledge sealing in the browser'),
  e('LifeSwitch · build', 'How does the LifeSwitch ID keep card data in the link itself?', 'ask', 'Data-in-link: the card lives in the URL hash'),
  e('LifeSwitch · build', 'Summarize the CRM focus lock rules', 'ask', 'One goal, three tasks a day, two-founder overrides'),
  e('LifeSwitch · build', 'Research the Stripe webhook setup', 'research', 'The five events and the signing secret, from the launch checklist'),

  // ── GoMojo · grow ─────────────────────────────────────────────────────────
  e('GoMojo · grow', 'Status on GoMojo', 'project_status', 'Branch, uncommitted work and the multi-city milestone', 'gomojo'),
  e('GoMojo · grow', 'Should GoMojo charge five dollars or nine ninety-nine a month?', 'counsel', 'The two price lists disagree; J.A.R.V.I.S. picks one and says why', 'gomojo'),
  e('GoMojo · grow', 'Give it to me straight: is the Everywhere tier a promise we can keep?', 'counsel', 'Every future city free for life, judged against the roadmap'),
  e('GoMojo · grow', "What's the risk of launching Reno before Stripe is live?", 'counsel', 'Second city versus first dollar'),
  e('GoMojo · grow', 'Push back on adding a native app before 200 subscribers', 'counsel', 'Tier 1 spend against the month-3 target'),
  e('GoMojo · grow', 'What do you think about the valet QR pilot?', 'counsel', 'The enterprise wedge, judged'),
  e('GoMojo · grow', 'Talk me out of building Night Rescue this month', 'counsel', 'The killer feature versus the next 200 subscribers'),
  e('GoMojo · grow', 'Research the sacred-moment rule', 'research', 'Never sell the anchor on proposals or anniversaries, cited'),
  e('GoMojo · grow', 'Why did we decide to price on certainty?', 'research', 'Insurance psychology over feature gating, from the masterplan'),
  e('GoMojo · grow', 'What do you remember about Reno?', 'memory_search', 'Catalog size, budget gate and launch order'),
  e('GoMojo · grow', 'Explain how the budget-fit engine keeps a night within ten percent', 'ask', 'LLM composes, a deterministic step post-fits to real catalog prices'),
  e('GoMojo · grow', "Who are Romey's seven agents?", 'ask', 'BudgetBot to LocalBot, and what each one argues for'),
  e('GoMojo · grow', 'What does a hotel partner pay GoMojo?', 'ask', 'Partner subscriptions and cover-based sponsorship', 'gomojo'),
  e('GoMojo · grow', "Write Romey's pitch for a casino partner in two sentences", 'ask', 'Partner copy you can paste into an email'),
  e('GoMojo · grow', 'What should a Reno launch checklist contain?', 'ask', 'Catalog, hotzones, budget gate, entitlements, partners'),
  e('GoMojo · grow', 'How does fit-gated sponsorship protect trust?', 'ask', 'Quality gates the auction; Featured never overrides fit'),
  e('GoMojo · grow', 'What does the $1,000 story prove to a partner?', 'ask', 'Why tiny costs let the $5 tier exist'),
  e('GoMojo · grow', 'What breaks first if GoMojo gets ten thousand users?', 'ask', 'File-backed stores and provider ceilings, named', 'gomojo'),
  e('GoMojo · grow', "Where does Romey's intent graph become money?", 'ask', 'The masterplan thesis in one answer'),

  // ── GoMojo · engine ───────────────────────────────────────────────────────
  e('GoMojo · engine', 'Review the uncommitted changes in GoMojo', 'review_changes', 'Diff review of the budget-fidelity branch', 'gomojo'),
  e('GoMojo · engine', "What's changed in GoMojo?", 'review_changes', 'The same review, said casually', 'gomojo'),
  e('GoMojo · engine', 'How should I commit GoMojo?', 'commit_plan', 'Grouped by server, data and client; explicit paths only', 'gomojo'),
  e('GoMojo · engine', 'Check env drift in GoMojo', 'env_drift', 'Server and client env keys missing from .env.example', 'gomojo'),
  e('GoMojo · engine', 'Run the GoMojo catalog lint', 'run_tests', 'The venue catalog lint gate, behind your authorization', 'gomojo'),
  e('GoMojo · engine', 'Should I let the local fallback skip the budget repair?', 'counsel', 'The $108-on-$500 bug, remembered'),
  e('GoMojo · engine', 'Am I wrong to keep Gemini out of the provider ladder?', 'counsel', 'The ladder is a hard rule; hear why'),
  e('GoMojo · engine', "Explain GoMojo's provider ladder", 'ask', 'Ollama to OpenAI, the circuit breaker, and num_ctx'),
  e('GoMojo · engine', 'Why do GoMojo venues hallucinate when num_ctx is too small?', 'ask', 'Ollama truncates the prompt from the front'),

  // ── Investor Council ──────────────────────────────────────────────────────
  e('Investor Council', 'Tell me about the Investor Council', 'project_status', 'Branch, recent commits and what changed last', 'goinvesting'),
  e('Investor Council', 'What are my positions?', 'investing', 'Open paper positions from the running API'),
  e('Investor Council', 'How much am I up?', 'investing', 'Percent since the $100,000 start and today'),
  e('Investor Council', 'Should the council ever trade real money?', 'counsel', 'Paper-only is a hard rule; the exception is a human-gated CLI'),
  e('Investor Council', "What's the risk of running the council on local models?", 'counsel', 'Three model families instead of six, two orders of magnitude slower'),
  e('Investor Council', 'Give it to me straight: can I trust the backtests?', 'counsel', 'Archived ablations are untrustworthy; recorded configs or nothing'),
  e('Investor Council', 'Am I wrong to size positions small?', 'counsel', '$100k paper feels like $5k, by design'),
  e('Investor Council', 'Research the quorum rule', 'research', 'Two thirds of the panel, abstentions excluded, cited'),
  e('Investor Council', 'What did we decide about abstentions?', 'research', 'ABSTAIN is first-class and never a HOLD'),
  e('Investor Council', 'What do you remember about paper trading?', 'memory_search', 'Every paper-only fact in memory'),
  e('Investor Council', 'Explain the Kelly, meta-label and regime gates', 'ask', 'How a BUY vote becomes a dollar amount'),
  e('Investor Council', 'Who votes in the council and who only briefs?', 'ask', 'Six voters on six labs; Langer and Chanos brief'),
  e('Investor Council', 'What happens when OpenRouter runs out of credit?', 'ask', 'Six abstentions and NO_QUORUM everywhere; the preflight that catches it'),
  e('Investor Council', 'What would make the council go to no quorum tomorrow?', 'ask', 'Outages, balance, parse failures'),
  e('Investor Council', 'Summarize the hard rules for the council', 'ask', 'Paper only, no .env, small sizes, long-only, educational copy', 'goinvesting'),
  e('Investor Council', 'What does Kronos contribute and at what weight?', 'ask', 'Rank input at 0.45, never the owner of the rank'),

  // ── Counsel ───────────────────────────────────────────────────────────────
  e('Counsel', 'Should I spend tomorrow on GoMojo or LifeSwitch?', 'counsel', 'A verdict from the two deadlines, not a shrug'),
  e('Counsel', "What's your honest take on running three companies at once?", 'counsel', 'The question nobody else will answer straight'),
  e('Counsel', "Play devil's advocate on LifeStyle", 'counsel', 'The case against a fourth consumer product', 'lifestyle'),
  e('Counsel', 'Convince me to stop building and start selling', 'counsel', 'The sales-loop argument, made properly'),
  e('Counsel', 'Sanity check: is December fourteenth realistic?', 'counsel', 'Pace against the three counters'),
  e('Counsel', 'Be honest: what am I avoiding?', 'counsel', 'Reads the open questions and uncommitted work for the answer'),
  e('Counsel', 'Poke holes in the GoGlobal roadmap', 'counsel', 'Tier by tier, where the funding assumptions bend'),
  e('Counsel', 'Critique the $1,000 story', 'counsel', 'Strength and weakness of the no-VC pitch'),
  e('Counsel', 'Which is better, one price for every city or city passes?', 'counsel', 'Everywhere versus Local Pass, decided'),
  e('Counsel', 'Rate my plan to launch two cities a quarter', 'counsel', 'Cadence against catalog and partner work per city'),
  e('Counsel', 'Is it a mistake to keep Cleo out of git?', 'counsel', 'This disk is its only copy', 'cleo'),
  e('Counsel', 'Second opinion: should the pilot be free?', 'counsel', 'Pilot economics against the paid SKU deadline'),
  e('Counsel', 'Talk me into committing the CRM today', 'counsel', 'The sales system is uncommitted; hear the case'),
  e('Counsel', "Do you think I'm spreading myself too thin?", 'counsel', 'Nine projects, three live ventures, one founder'),
  e('Counsel', 'Would you take the Everywhere tier off the pricing page?', 'counsel', 'A disabled promise should not be advertised'),
  e('Counsel', 'Is it time to stop coding GoMojo and sell it?', 'counsel', 'Monetization is shipped; what is left is customers'),
  e('Counsel', 'Gut check: should the pilot be ten clients or five?', 'counsel', 'Pilot size against the attorney calendar'),
  e('Counsel', 'Tear my December plan apart', 'counsel', 'Adversarial review of the kill-criterion plan'),
  e('Counsel', 'Should AIOS get a feature before LifeSwitch gets a customer?', 'counsel', 'The tool in service of the ventures, not the other way round'),

  // ── Engineering ───────────────────────────────────────────────────────────
  e('Engineering', 'Run the neural diagnostic', 'diagnostic', 'A real end-to-end run on your most active project, stopping at the policy gate'),
  e('Engineering', 'Review the uncommitted changes in the Roblox kit', 'review_changes', 'Ten uncommitted files on main, reviewed', 'roblox'),
  e('Engineering', 'How should I commit the Roblox kit?', 'commit_plan', 'Explicit-path staging for the proxy and the Luau', 'roblox'),
  e('Engineering', "What's changed in the Roblox kit?", 'review_changes', 'The same review, said casually', 'roblox'),
  e('Engineering', 'Check env drift in Cleo', 'env_drift', 'Keys the overlay reads that .env.example omits', 'cleo'),
  e('Engineering', 'Run the Cleo typecheck', 'run_tests', 'TypeScript check, behind your authorization', 'cleo'),
  e('Engineering', 'Apply the patch', 'apply_patch', 'Writes the latest drafted patch into its repo after you authorize it'),

  // ── Memory & research ─────────────────────────────────────────────────────
  e('Memory & research', 'What do you remember about the kill criterion?', 'memory_search', 'Hybrid BM25 + vector recall, source-verified'),
  e('Memory & research', 'Recall the Reno launch order', 'memory_search', 'The city order from the roadmap'),
  e('Memory & research', 'Remember that the attorney pilot is paid', 'remember', 'Files a dated note you can later forget'),
  e('Memory & research', 'Forget that the attorney pilot is paid', 'forget', 'Removes the note and every turn that repeated it'),
  e('Memory & research', 'Research the Higgsfield media recipe', 'research', 'Model, grade and fallback from the GoMojo media skill'),
  e('Memory & research', 'Find the never-sell rules', 'research', 'What GoMojo will never do, cited'),
  e('Memory & research', 'Look up the quorum rule', 'research', 'Council integrity, cited by line'),
  e('Memory & research', 'Where did we decide the Everywhere tier gets disabled?', 'research', 'The launch commit and the roadmap line'),

  // ── Side projects ─────────────────────────────────────────────────────────
  e('Side projects', 'Status on Cleo', 'project_status', 'Not under git: last touched, nothing else', 'cleo'),
  e('Side projects', 'Status on LifeStyle', 'project_status', 'Branch and uncommitted work on the closet', 'lifestyle'),
  e('Side projects', 'Status on the personal website', 'project_status', 'The IS101 rubric build', 'is101'),
  e('Side projects', 'Should Cleo get any time this week?', 'counsel', 'Side project versus December', 'cleo'),
  e('Side projects', 'Talk me out of building LifeStyle features', 'counsel', 'A fourth product against three live ventures', 'lifestyle'),
  e('Side projects', 'Should I put Cleo under git today?', 'counsel', 'Yes, and why it takes five minutes', 'cleo'),
  e('Side projects', "What's the fastest way to finish the IS101 rubric?", 'ask', 'Time-box the grade', 'is101'),

  // ── AIOS & control ────────────────────────────────────────────────────────
  e('AIOS & control', 'What can you do?', 'help', 'Capabilities card and every command'),
  e('AIOS & control', 'What can I ask about GoMojo?', 'playbook', 'This playbook, filtered to one company', 'gomojo'),
  e('AIOS & control', 'Show me the playbook', 'playbook', 'Every tailored prompt on the panel'),
  e('AIOS & control', 'Status on AIOS', 'project_status', 'This build, like any other project', 'aios'),
  e('AIOS & control', 'Engage the kill switch', 'kill', 'Aborts running work, voids approvals, blocks execution'),
  e('AIOS & control', 'Release the kill switch', 'kill', 'Releases the switch and resumes execution'),
  e('AIOS & control', 'Authorize', 'approve', 'Approves the single pending card, bound to its argument hash'),
  e('AIOS & control', 'Deny', 'deny', 'Refuses the pending card; nothing runs'),
  e('AIOS & control', 'Cancel', 'cancel', 'Stops the current run'),
];

/** The categories that belong to one venture (research and open questions carry no project id in the grammar). */
export const VENTURE_CATEGORIES: Record<string, readonly PlaybookCategory[]> = {
  lifeswitch: ['LifeSwitch · sell', 'LifeSwitch · build'],
  gomojo: ['GoMojo · grow', 'GoMojo · engine'],
  goinvesting: ['Investor Council'],
};

/** Cross-venture categories every filter keeps. */
const SHARED_CATEGORIES: readonly PlaybookCategory[] = ['Daily command', 'Counsel', 'AIOS & control'];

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
