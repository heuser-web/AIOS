import type { MemoryTier } from '@aios/memory';

/**
 * Facts and rules from Roman's own project documents, curated 2026-10-17.
 * Each carries the exact quote it came from; at boot AIOS re-reads the file and
 * marks the memory `verified` only if the quote is still there, so a stale fact
 * is visibly flagged instead of silently trusted.
 *
 * `path` is relative to the project root, or absolute/`~` for global files.
 */
export interface SeedMemory {
  id: string;
  tier: Extract<MemoryTier, 'semantic' | 'procedural'>;
  project?: string;
  title: string;
  text: string;
  tags: string[];
  source: { path: string; quote: string };
}

export const SEED_MEMORIES: readonly SeedMemory[] = [
  // ── AutoInherit ────────────────────────────────────────────────────────────
  {
    id: 'ls-kill-criterion', tier: 'semantic', project: 'autoinherit', title: 'AutoInherit kill-criterion date',
    text: 'The AutoInherit kill-criterion date is 2026-12-14. Feature freeze is about 2026-12-01; the first usable sales loop (Phases 18–20) targets about 2026-10-24.',
    tags: ['deadline', 'crm', 'kill criterion'], source: { path: '.planning/workstreams/crm/STATE.md', quote: 'Kill-criterion date: 2026-12-14' },
  },
  {
    id: 'ls-kill-targets', tier: 'semantic', project: 'autoinherit', title: 'What the kill criterion measures',
    text: 'The CRM tracks how close the founders are to 20 conversations, a 10-client pilot and a paying firm, with every count backed by logged evidence.',
    tags: ['crm', 'pilot', 'kill criterion', 'sales'], source: { path: '.planning/workstreams/crm/ROADMAP.md', quote: 'how close they are to 20 conversations, a 10-client pilot and a paying firm' },
  },
  {
    id: 'ls-ai-provider', tier: 'semantic', project: 'autoinherit', title: 'CRM AI draft provider decision',
    text: 'CRM reply drafts: CRM_AI_PROVIDER = ollama in development (gemma4:12b, thinking off) and anthropic in production (default claude-opus-5-5); openai and off are also allowed. Production drafts nothing until it is configured.',
    tags: ['crm', 'ai', 'anthropic', 'ollama', 'env', 'decision'], source: { path: '.planning/workstreams/crm/STATE.md', quote: 'anthropic (prod; default claude-opus-5-5)' },
  },
  {
    id: 'ls-next-step', tier: 'semantic', project: 'autoinherit', title: 'CRM next step',
    text: 'Sales Core (v2.0) is complete. Next: the founders import the real lead list, grant production membership and set the production AI env vars.',
    tags: ['crm', 'next step', 'launch'], source: { path: '.planning/workstreams/crm/STATE.md', quote: 'the founders import the real lead list' },
  },
  {
    id: 'ls-counsel', tier: 'procedural', project: 'autoinherit', title: 'Counsel before cold outreach',
    text: 'Before the first cold outreach: a counsel session on the CAN-SPAM postal address, texting published business cells, the Nevada telemarketing statute and an approved-claims sheet.',
    tags: ['legal', 'outreach', 'crm', 'nevada'], source: { path: '.planning/workstreams/crm/STATE.md', quote: 'Counsel session before first cold outreach' },
  },
  {
    id: 'ls-overrides', tier: 'procedural', project: 'autoinherit', title: 'Focus lock overrides',
    text: 'The CRM focus lock is a hard lock per person; any override needs both founders, once, and is audited.',
    tags: ['crm', 'focus lock', 'founders'], source: { path: '.planning/workstreams/crm/STATE.md', quote: 'hard lock per person, overrides need both founders' },
  },
  {
    id: 'ls-notes-sealed', tier: 'semantic', project: 'autoinherit', title: 'CRM notes encryption',
    text: 'CRM notes are sealed under one team DEK, wrapped by the master KEK under reserved id −1, stored in _crmKeys.',
    tags: ['crm', 'encryption', 'security'], source: { path: '.planning/workstreams/crm/STATE.md', quote: 'notes are sealed under one team DEK' },
  },
  {
    id: 'ls-atlas-backups', tier: 'semantic', project: 'autoinherit', title: 'Open question: Atlas backups',
    text: 'Open question: is production Atlas on the Free tier, which has no backups?',
    tags: ['mongodb', 'atlas', 'backups', 'open question'], source: { path: '.planning/workstreams/crm/STATE.md', quote: 'Is production Atlas on the Free tier (no backups)?' },
  },
  {
    id: 'ls-unit-suite', tier: 'semantic', project: 'autoinherit', title: 'AutoInherit unit suite',
    text: 'The AutoInherit unit suite (node:test, frontend/tests/unit) passed 193 of 193 at the end of the CRM milestone, with typecheck and lint clean.',
    tags: ['tests', 'quality'], source: { path: '.planning/workstreams/crm/STATE.md', quote: '193/193 unit tests' },
  },
  {
    id: 'ls-nevada', tier: 'semantic', project: 'autoinherit', title: 'Launch jurisdiction',
    text: 'Wills and trusts launch in Nevada first; the templates need Nevada attorney review before real use.',
    tags: ['legal', 'wills', 'nevada', 'launch'], source: { path: '.planning/STATE.md', quote: 'launch Nevada first; templates need Nevada attorney review before real use' },
  },
  {
    id: 'ls-owner-boundary', tier: 'procedural', project: 'autoinherit', title: 'ownerId is the tenant boundary',
    text: 'Every AutoInherit query filters on ownerId as well as id; record ids are sequential and guessable, so omitting ownerId is a cross-account data leak.',
    tags: ['security', 'mongodb', 'api'], source: { path: 'README.md', quote: 'is the tenant boundary.' },
  },
  {
    id: 'ls-put-replace', tier: 'procedural', project: 'autoinherit', title: 'PUT is a full replace',
    text: 'AutoInherit PUT is a full replace: read, merge, then write the whole object. A partial PUT silently nulls every field left out.',
    tags: ['api', 'bug trap'], source: { path: 'README.md', quote: 'is a full replace.' },
  },
  {
    id: 'ls-byprofile', tier: 'procedural', project: 'autoinherit', title: 'Pipe list results through byProfile()',
    text: 'AutoInherit list endpoints return all your rows across profiles; always pipe results through byProfile().',
    tags: ['api', 'profiles'], source: { path: 'README.md', quote: 'List endpoints return all your rows, across profiles.' },
  },
  {
    id: 'ls-tokens', tier: 'procedural', project: 'autoinherit', title: 'Design tokens only',
    text: 'AutoInherit UI uses design tokens only: every colour, radius and font lives in the @theme block in frontend/app/globals.css; raw hex in a component is a bug.',
    tags: ['design', 'tailwind', 'brand'], source: { path: 'README.md', quote: 'Design tokens only.' },
  },
  {
    id: 'ls-ciphertext', tier: 'semantic', project: 'autoinherit', title: '*Ciphertext fields are not encrypted',
    text: 'Fields named *Ciphertext are not actually encrypted — the name is inherited from the old .NET schema. Treat it as outstanding work, not a guarantee.',
    tags: ['security', 'encryption', 'debt'], source: { path: 'README.md', quote: 'fields are not encrypted.' },
  },
  {
    id: 'ls-data-in-link', tier: 'semantic', project: 'autoinherit', title: 'AutoInherit ID core value',
    text: 'A AutoInherit ID share card carries exactly the chosen fields, with the shared data living in the link itself (URL hash), never stored on a server.',
    tags: ['privacy', 'qr', 'share card'], source: { path: 'CLAUDE.md', quote: 'with the shared data living in the link itself (never stored on a server)' },
  },
  {
    id: 'ls-qr-capacity', tier: 'semantic', project: 'autoinherit', title: 'QR capacity budget',
    text: 'AutoInherit QR capacity is about 1.6 KB at the chosen ECC; drawn signatures are stored as compact SVG paths to stay scannable.',
    tags: ['qr', 'signature'], source: { path: 'CLAUDE.md', quote: '~1.6 KB at the chosen ECC' },
  },
  {
    id: 'ls-ai-cost', tier: 'procedural', project: 'autoinherit', title: 'Local models first',
    text: 'Testing uses local models with no API cost; cloud providers are opt-in via env.',
    tags: ['ai', 'cost', 'ollama'], source: { path: 'CLAUDE.md', quote: 'testing uses local models (no API cost); cloud providers are opt-in via env.' },
  },
  // ── GoMojo ────────────────────────────────────────────────────────────────
  {
    id: 'gm-budget-core', tier: 'semantic', project: 'gomojo', title: 'GoMojo core value: budget fidelity',
    text: 'When a GoMojo user enters a budget, the plan they get back costs that much, within ±10%.',
    tags: ['budget', 'spinner', 'core value'], source: { path: '.planning/STATE.md', quote: 'When a user enters a budget, the plan they get back costs that much (±10%).' },
  },
  {
    id: 'gm-budget-result', tier: 'semantic', project: 'gomojo', title: 'Budget engine result',
    text: 'The GoMojo budget engine landed 48 of 48 spins in band, up from a 45% baseline.',
    tags: ['budget', 'results', 'tests'], source: { path: '.planning/STATE.md', quote: '48/48 spins in band (baseline 45%)' },
  },
  {
    id: 'gm-fit-engine', tier: 'procedural', project: 'gomojo', title: 'fitPlanToBudget()',
    text: 'fitPlanToBudget() in server/index.js is the provider-agnostic deterministic catalog-swap fit used by /api/itinerary for every provider, including local.',
    tags: ['budget', 'server', 'algorithm'], source: { path: '.planning/STATE.md', quote: 'provider-agnostic deterministic catalog-swap fit' },
  },
  {
    id: 'gm-no-gemini', tier: 'procedural', project: 'gomojo', title: 'GoMojo LLM providers',
    text: 'Romey tries Ollama first and falls back to OpenAI; Gemini is intentionally not supported so all paid LLM spend stays on OpenAI.',
    tags: ['ai', 'romey', 'providers', 'cost'], source: { path: '.env.example', quote: 'intentionally NOT supported in this codebase' },
  },
  // ── Roblox NPC kit ────────────────────────────────────────────────────────
  {
    id: 'rb-key-proxy', tier: 'procedural', project: 'roblox', title: 'Never embed the API key in a place',
    text: 'Anything in a Roblox Script is readable by whoever opens the place file, so the Anthropic key lives in the Python proxy, which also caps max_tokens, rate-limits and filters prompts.',
    tags: ['security', 'roblox', 'proxy'], source: { path: 'README.md', quote: 'embedded API key is a published API key.' },
  },
  {
    id: 'rb-port', tier: 'procedural', project: 'roblox', title: 'Proxy port 5001, not 5000',
    text: 'The Roblox proxy runs on port 5001 because macOS AirPlay Receiver owns 5000 and answers every request with an empty 403.',
    tags: ['macos', 'port', 'debugging'], source: { path: 'README.md', quote: 'macOS AirPlay Receiver listens on 5000' },
  },
  {
    id: 'rb-messages-api', tier: 'procedural', project: 'roblox', title: 'Messages API, not /v1/complete',
    text: 'Use the Messages API through the official anthropic SDK; /v1/complete is legacy. Roblox RequestAsync can carry headers; PostAsync cannot.',
    tags: ['anthropic', 'api', 'luau'], source: { path: 'README.md', quote: 'is the legacy endpoint.' },
  },
  {
    id: 'rb-python', tier: 'procedural', project: 'roblox', title: 'Use the 3.12 venv',
    text: 'The Roblox backend venv is pinned to Python 3.12; the system python3 on this Mac is 3.9, which the anthropic SDK does not support.',
    tags: ['python', 'environment'], source: { path: 'README.md', quote: 'on this Mac is 3.9' },
  },
  // ── Cleo ─────────────────────────────────────────────────────────────────
  {
    id: 'cl-capture', tier: 'semantic', project: 'cleo', title: 'How Cleo hides from screen capture',
    text: "Cleo's window calls win.setContentProtection(true): NSWindowSharingNone on macOS and WDA_EXCLUDEFROMCAPTURE on Windows.",
    tags: ['electron', 'privacy', 'capture'], source: { path: 'README.md', quote: 'win.setContentProtection(true)' },
  },
  {
    id: 'cl-keychain', tier: 'procedural', project: 'cleo', title: 'Cleo keeps its key in the keychain',
    text: 'Cleo stores the API key in the OS keychain via keytar — never in plain text on disk — and ships no analytics or telemetry.',
    tags: ['security', 'keytar'], source: { path: 'README.md', quote: 'API key stored in the OS keychain' },
  },
  {
    id: 'cl-tutor', tier: 'semantic', project: 'cleo', title: 'Cleo precalculus tutor',
    text: 'Cleo includes a precalculus tutor with a MATH 126 reference that checks exact answers before giving them.',
    tags: ['math', 'tutor', 'school'], source: { path: 'README.md', quote: 'Precalculus tutor: MATH 126 reference' },
  },
  // ── LifeStyle ────────────────────────────────────────────────────────────
  {
    id: 'lf-coins', tier: 'semantic', project: 'lifestyle', title: 'LifeCoins economics',
    text: 'Every new LifeStyle account starts with 1,000 LifeCoins. LC can be bought through Stripe but cannot be cashed out.',
    tags: ['lifecoins', 'stripe', 'economy'], source: { path: 'README.md', quote: "It can't be cashed out" },
  },
  // ── IS101 personal site ──────────────────────────────────────────────────
  {
    id: 'is-rubric', tier: 'procedural', project: 'is101', title: 'IS101 rubric discipline',
    text: 'The IS101 personal site targets every line of the 180-point rubric; check RUBRIC-CHECKLIST.md, and read FACTS-TO-VERIFY.md before publishing anything.',
    tags: ['school', 'rubric', 'wordpress'], source: { path: 'README.md', quote: 'before you publish anything.' },
  },
  // ── Investor Council ─────────────────────────────────────────────────────
  {
    id: 'gi-paper-only', tier: 'procedural', project: 'goinvesting', title: 'Paper only',
    text: 'The Investor Council pipeline is paper only: never change ALPACA_BASE_URL from paper-api.alpaca.markets. Real-money Schwab trades exist only as a private, per-order-confirmed CLI.',
    tags: ['trading', 'safety', 'alpaca'], source: { path: 'README.md', quote: 'Never change ALPACA_BASE_URL from paper-api.alpaca.markets.' },
  },
  {
    id: 'gi-council', tier: 'semantic', project: 'goinvesting', title: 'How the council works',
    text: 'Eight LLM investor personas debate a ticker; positions are sized with fractional Kelly, meta-labeling and an HMM regime gate. Active focus is biotech via BIOTECH_MODE=1.',
    tags: ['personas', 'kelly', 'biotech'], source: { path: 'CLAUDE.md', quote: '8 LLM personas debate a ticker through a' },
  },
  {
    id: 'gi-sizing', tier: 'procedural', project: 'goinvesting', title: 'Size positions small',
    text: 'Size Investor Council positions small: $100k paper should feel like $5k. Long-only in v1.',
    tags: ['risk', 'trading'], source: { path: 'CLAUDE.md', quote: 'Size positions small. $100k paper feels like $5k.' },
  },
  // ── How Roman works (global) ─────────────────────────────────────────────
  {
    id: 'rule-no-add-all', tier: 'procedural', title: 'Never git add -A',
    text: 'Never stage a commit with git add -A; stage explicit paths so a commit cannot swallow unrelated work in progress.',
    tags: ['git', 'commits', 'rule'], source: { path: '~/.claude/CLAUDE.md', quote: 'never stage a commit with `git add -A`' },
  },
  {
    id: 'rule-task-observer', tier: 'procedural', title: 'Skill observations',
    text: 'At the start of task sessions the task-observer skill runs, and each project keeps a skill-observations log for weekly skill reviews.',
    tags: ['skills', 'workflow'], source: { path: '~/.claude/CLAUDE.md', quote: 'invoke the task-observer skill before' },
  },
  // ── AutoInherit: strategy, sales rules and launch facts (added 2026-10-19) ──
  {
    id: 'ls-kill-rule', tier: 'semantic', project: 'autoinherit', title: 'The AutoInherit kill rule',
    text: 'The kill criterion: no paying customer after 20 conversations plus one 10-client attorney pilot means revisit in 90 days.',
    tags: ['kill criterion', 'strategy', 'sales'], source: { path: '.planning/PROJECT.md', quote: 'Kill criterion: no paying customer after 20 conversations + one 10-client attorney pilot → revisit in 90 days.' },
  },
  {
    id: 'ls-will-first', tier: 'semantic', project: 'autoinherit', title: 'The will ships first, defined as the switch',
    text: 'Decision of 2026-09-15 by both founders: the will ships first, defined as the switch (quorum, timer and veto release to a named fiduciary); the wallet is the vault\'s in-life mode and ships as features, not the headline.',
    tags: ['strategy', 'will', 'switch', 'decision'], source: { path: '.planning/PROJECT.md', quote: 'the **will ships first, defined as the switch**' },
  },
  {
    id: 'ls-no-money', tier: 'procedural', project: 'autoinherit', title: 'AutoInherit never holds money',
    text: 'AutoInherit never holds money; it routes inventory to non-probate mechanisms and produces a lawful document through a partner attorney.',
    tags: ['rule', 'legal', 'money'], source: { path: '.planning/PROJECT.md', quote: 'never holds money.' },
  },
  {
    id: 'ls-crm-privacy', tier: 'procedural', project: 'autoinherit', title: 'The CRM never reads vault content',
    text: 'The CRM never reads vault content, covering both encryption layers and zk1 values; it may read account-level facts only (email, signup date, Stripe plan or trial, the /pro connection).',
    tags: ['rule', 'crm', 'privacy'], source: { path: '.planning/PROJECT.md', quote: 'the CRM never reads vault content' },
  },
  {
    id: 'ls-leads-public', tier: 'procedural', project: 'autoinherit', title: 'Leads use public business information only',
    text: 'Leads use public business information only: firm websites, state bar directories and SEC IAPD. No scraping behind logins, no guessed personal emails, and cold email follows CAN-SPAM.',
    tags: ['rule', 'crm', 'leads', 'compliance'], source: { path: '.planning/PROJECT.md', quote: 'Leads use public business information only' },
  },
  {
    id: 'ls-who-buys', tier: 'semantic', project: 'autoinherit', title: 'Who the /pro console is sold to',
    text: 'The enterprise product is the /pro professional console, sold to estate-planning law firms first and wealth advisors (RIAs) second. Consumer selling is out of scope for the CRM milestone.',
    tags: ['sales', 'customers', 'pro console'], source: { path: '.planning/PROJECT.md', quote: 'to estate-planning law firms first and wealth advisors (RIAs) second' },
  },
  {
    id: 'ls-claims', tier: 'procedural', project: 'autoinherit', title: 'Claims discipline',
    text: 'Never market AutoInherit as replacing a government ID or as a legal will without counsel; a AutoInherit ID is convenience, not proof, and a Legacy allocation is an instruction, not a will.',
    tags: ['rule', 'legal', 'marketing'], source: { path: '.planning/PROJECT.md', quote: 'Never market the product as replacing a government ID or as a legal will without counsel.' },
  },
  {
    id: 'ls-build-vs-sell', tier: 'procedural', project: 'autoinherit', title: 'Build-versus-sell guardrail',
    text: 'Every week spent building is a week not selling. The sales loop (Phases 18–20) is time-boxed so selling starts by about 2026-10-24; features freeze around 2026-12-01; the last two weeks are for selling.',
    tags: ['rule', 'crm', 'sales', 'focus'], source: { path: '.planning/workstreams/crm/ROADMAP.md', quote: 'every week spent building is a week not selling' },
  },
  {
    id: 'ls-crm-usage-gate', tier: 'procedural', project: 'autoinherit', title: 'If the CRM is not used for selling, features will not fix it',
    text: 'After Phase 20 ships, both founders log every real touch for 5 consecutive working days before Phases 22–25 start. If the CRM isn\'t being used for selling, more features won\'t fix that.',
    tags: ['rule', 'crm', 'sales'], source: { path: '.planning/workstreams/crm/ROADMAP.md', quote: "If the CRM isn't being used for selling, more features won't fix that." },
  },
  {
    id: 'ls-crm-uncommitted', tier: 'semantic', project: 'autoinherit', title: 'The CRM is uncommitted',
    text: 'The CRM Sales Core (Phases 18–27) was built and verified on 2026-10-09, but nothing is committed: the whole sales system lives uncommitted in the working tree.',
    tags: ['crm', 'git', 'risk'], source: { path: '.planning/workstreams/crm/STATE.md', quote: 'Nothing is committed (no commit was requested).' },
  },
  {
    id: 'ls-pilot-pricing-open', tier: 'semantic', project: 'autoinherit', title: 'Open question: pilot free or paid',
    text: 'Open question: is the 10-client pilot free or paid, and how long? The pilot record stores both. The paid SKU and collection path for the first firm are needed by about mid-November.',
    tags: ['open question', 'pilot', 'pricing'], source: { path: '.planning/workstreams/crm/STATE.md', quote: 'Is the 10-client pilot free or paid, and how long?' },
  },
  {
    id: 'ls-paid-sku', tier: 'semantic', project: 'autoinherit', title: 'Paid SKU needed by mid-November',
    text: 'A paid SKU and a collection path for the first firm are needed by about mid-November 2026.',
    tags: ['open question', 'pricing', 'deadline'], source: { path: '.planning/workstreams/crm/STATE.md', quote: 'Paid SKU and collection path for the first firm (needed by about mid-November)' },
  },
  {
    id: 'ls-consumer-price', tier: 'semantic', project: 'autoinherit', title: 'Consumer pricing',
    text: 'AutoInherit consumer pricing is $11.00 per month or $108.00 per year with a 7-day trial; the Stripe prices must match lib/marketing/plans.ts or checkout refuses to start.',
    tags: ['pricing', 'stripe'], source: { path: 'docs/launch/launch-checklist.md', quote: '$11.00 per month' },
  },
  {
    id: 'ls-render-free', tier: 'procedural', project: 'autoinherit', title: 'No free Render instance for the live site',
    text: 'Use a paid Render instance for the live site: a free web service spins down after 15 minutes without traffic and takes about a minute to wake, which a visitor experiences as a broken site.',
    tags: ['deploy', 'render', 'rule'], source: { path: 'docs/launch/launch-checklist.md', quote: "Render's own docs say free instances are not for production." },
  },
  {
    id: 'ls-plan-end-read-only', tier: 'semantic', project: 'autoinherit', title: 'After a plan ends the vault becomes read-only',
    text: 'After a plan ends, the vault becomes read-only (decided 2026-11-11, lib/billing/access.ts): open, export, delete and the Switch keep working; creating and editing stop. Nothing is enforced until Stripe is configured, and BILLING_ENFORCE_FROM should be set to the launch date so early-access accounts are not made read-only.',
    tags: ['billing', 'decision', 'launch'], source: { path: 'docs/launch/launch-checklist.md', quote: 'After a plan ends, the vault becomes read-only' },
  },
  {
    id: 'ls-refunds-manual', tier: 'procedural', project: 'autoinherit', title: 'Refunds are manual',
    text: 'Refunds are manual: the pricing FAQ promises annual subscribers a pro-rated refund within 30 days, issued by hand in the Stripe dashboard.',
    tags: ['billing', 'rule'], source: { path: 'docs/launch/launch-checklist.md', quote: 'Refunds are manual.' },
  },
  {
    id: 'ls-no-2fa', tier: 'semantic', project: 'autoinherit', title: 'Trust gaps: no 2FA, no email verification',
    text: 'Trust gaps on file: no 2FA and no email verification yet, being closed in Phase 28; the master key is an env var rather than a KMS (versioned, so moving it is a config change).',
    tags: ['security', 'risk'], source: { path: '.planning/STATE.md', quote: 'No 2FA, no email verification' },
  },
  {
    id: 'ls-localstorage-risk', tier: 'semantic', project: 'autoinherit', title: 'Legacy, Requests and ID cards are localStorage-only',
    text: 'Legacy, Requests and ID cards are localStorage-only: a cleared cache loses an estate plan. A server seam exists in frontend/lib/legacy/storage.ts.',
    tags: ['risk', 'legacy', 'storage'], source: { path: '.planning/STATE.md', quote: 'a cleared cache loses an estate plan' },
  },
  {
    id: 'ls-heritage-palette', tier: 'semantic', project: 'autoinherit', title: 'The Heritage palette',
    text: 'The AutoInherit palette is "Heritage", drawn from private-trust visual language: evergreen forest #236149, champagne brass #C9A961, warm vellum paper #FBF9F5, warm stone neutrals; Fraunces for display, Inter for data, JetBrains Mono for figures. A raw hex value in a component is a bug.',
    tags: ['design', 'brand'], source: { path: 'frontend/README.md', quote: 'drawn from private-trust visual language' },
  },

  // ── GoMojo: pricing, promises, growth (added 2026-10-19) ──────────────────
  {
    id: 'gm-pitch-line', tier: 'semantic', project: 'gomojo', title: 'The one-line GoMojo pitch',
    text: 'The one line said to anyone: I built an AI best friend who plans your Vegas night in 6 seconds; it is free, it works in the browser, no download.',
    tags: ['pitch', 'marketing'], source: { path: 'GoMojo-Consumer-Beta-and-Roadmap.md', quote: 'I built an AI best friend who plans your Vegas night in 6 seconds.' },
  },
  {
    id: 'gm-tiers-pitch', tier: 'semantic', project: 'gomojo', title: 'Consumer beta tiers ($5 / $10)',
    text: 'The consumer beta pitch prices three tiers: Explorer free forever, Local $5 a month (unlimited spins, all events and happy hours, Midway Meetup), Everywhere $10 a month (every future city included, premium Romey). Lifetime grandfathering for early payers.',
    tags: ['pricing', 'tiers'], source: { path: 'GoMojo-Consumer-Beta-and-Roadmap.md', quote: '| **Local** | **$5/mo** |' },
  },
  {
    id: 'gm-tiers-masterplan', tier: 'semantic', project: 'gomojo', title: 'Masterplan tiers ($9.99 / $14.99) — conflicts with the pitch',
    text: 'The AI masterplan (2026-07-15) prices Local Pass at $9.99 a month or $79 a year, Go-Everywhere $14.99 a month or $119 a year, Trip Pass $14.99 for 7 days and a Date Night Bundle at $14.99 for two linked accounts. This contradicts the $5/$10 beta pitch; one list must be chosen before any partner or press conversation.',
    tags: ['pricing', 'tiers', 'conflict'], source: { path: 'docs/strategy/AI-MASTERPLAN.md', quote: '| Local Pass | $9.99/mo · $79/yr |' },
  },
  {
    id: 'gm-never-sell-data', tier: 'procedural', project: 'gomojo', title: 'Never sell user data',
    text: 'GoMojo will never sell user data, never run pop-up ads, never charge a free user retroactively, never use dark patterns (cancel is one tap), and never move a free-tier feature behind a paywall.',
    tags: ['rule', 'privacy', 'promise'], source: { path: 'GoMojo-Consumer-Beta-and-Roadmap.md', quote: '**Never sell user data.** Period.' },
  },
  {
    id: 'gm-never-paid-picks', tier: 'procedural', project: 'gomojo', title: 'Never recommend a venue because they paid',
    text: 'GoMojo never recommends a venue because they paid; a featured partner is labeled Featured, and Romey still says when a non-partner option is better.',
    tags: ['rule', 'sponsorship', 'trust'], source: { path: 'GoMojo-Consumer-Beta-and-Roadmap.md', quote: 'Never recommend a venue because they paid us.' },
  },
  {
    id: 'gm-city-order', tier: 'semantic', project: 'gomojo', title: 'City launch order',
    text: 'New cities launch in this order: Reno, Miami, Nashville, New Orleans, Orlando, Los Angeles, Atlantic City; about $2K per city and two cities per quarter once Tier 2 is funded.',
    tags: ['roadmap', 'cities', 'reno'], source: { path: 'GoMojo-Consumer-Beta-and-Roadmap.md', quote: '1. **Reno** (Vegas spillover, low-cost launch)' },
  },
  {
    id: 'gm-romey-swarm', tier: 'semantic', project: 'gomojo', title: 'Romey is a 7-agent swarm',
    text: 'Romey is a 7-agent swarm: BudgetBot, AestheticBot, QABot, MemoryBot, VibeBot, EventBot and LocalBot huddle and argue; the huddle log is shown on partner pages.',
    tags: ['romey', 'ai', 'product'], source: { path: 'GoMojo-Consumer-Beta-and-Roadmap.md', quote: 'Romey is a 7-agent swarm.' },
  },
  {
    id: 'gm-thousand-dollars', tier: 'semantic', project: 'gomojo', title: 'The $1,000 story',
    text: 'The whole platform was built for less than $1,000 in total cost (domain, API credits, hosting, print runs), which is why the $5 tier can exist and why there is no VC pressure to sell data.',
    tags: ['pitch', 'costs', 'strategy'], source: { path: 'GoMojo-Consumer-Beta-and-Roadmap.md', quote: 'for less than $1,000 in total cost' },
  },
  {
    id: 'gm-intent-graph', tier: 'semantic', project: 'gomojo', title: 'The real asset is the intent graph',
    text: 'The masterplan thesis: GoMojo\'s real asset is not recommendations but the intent graph (budget, occasion, party, vibe, zone, free-text confession, plus accept/reject signals); every revenue engine prices access to composed intent.',
    tags: ['strategy', 'masterplan', 'thesis'], source: { path: 'docs/strategy/AI-MASTERPLAN.md', quote: "GoMojo's real asset is not recommendations — it is the intent graph." },
  },
  {
    id: 'gm-fit-gated-auction', tier: 'procedural', project: 'gomojo', title: 'Quality gates the sponsorship auction',
    text: 'A venue may only win sponsored placement if its organic fit-rank for that spin is within a threshold (top-8 for the slot); sponsorship breaks ties and buys the disclosed Featured slot, never overriding fit.',
    tags: ['rule', 'sponsorship', 'ads'], source: { path: 'docs/strategy/AI-MASTERPLAN.md', quote: 'quality gates the auction' },
  },
  {
    id: 'gm-sacred-moment', tier: 'procedural', project: 'gomojo', title: 'The sacred-moment rule',
    text: 'Never sell the anchor on proposals, anniversaries or make-up dates; the occasion field is an ad-suppression signal.',
    tags: ['rule', 'sponsorship', 'ads'], source: { path: 'docs/strategy/AI-MASTERPLAN.md', quote: 'Never sell the anchor on proposals, anniversaries, or make-up dates.' },
  },
  {
    id: 'gm-charge-on-outcomes', tier: 'procedural', project: 'gomojo', title: 'Charge partners on outcomes, not impressions',
    text: 'Partners pay per seated cover proven by QR or wallet redemption (valetTokens plus attributionStore), e.g. $6–12 per seated two-top from a $250 flat month.',
    tags: ['rule', 'partners', 'pricing'], source: { path: 'docs/strategy/AI-MASTERPLAN.md', quote: 'Charge on outcomes, not impressions.' },
  },
  {
    id: 'gm-night-rescue', tier: 'semantic', project: 'gomojo', title: 'Night Rescue is the killer membership feature',
    text: 'Night Rescue: mid-night the plan breaks and Romey re-plans the rest of the night in real time, preserving budget band, zone and occasion. It converts the membership pitch from more spins to your night is backed.',
    tags: ['feature', 'membership', 'masterplan'], source: { path: 'docs/strategy/AI-MASTERPLAN.md', quote: 'The killer feature: Night Rescue' },
  },
  {
    id: 'gm-price-tag', tier: 'semantic', project: 'gomojo', title: 'The Price-Protect Guarantee',
    text: 'The Price-Protect Guarantee underwrites the ±10% band for members at partner venues, credited in Mojo credit: the only night out in Vegas with a price tag.',
    tags: ['feature', 'membership', 'positioning'], source: { path: 'docs/strategy/AI-MASTERPLAN.md', quote: 'The only night out in Vegas with a price' },
  },
  {
    id: 'gm-budget-suite', tier: 'semantic', project: 'gomojo', title: 'Budget suite result',
    text: 'After the budget engine commit (9f63eaf) 48 of 48 spins landed in the ±10% band, from a 45% baseline; the Reno gate later passed 20 of 20.',
    tags: ['budget', 'tests', 'result'], source: { path: '.planning/STATE.md', quote: '48/48 spins in band (baseline 45%)' },
  },
  {
    id: 'gm-no-fake-prices', tier: 'procedural', project: 'gomojo', title: 'Catalog prices are the source of truth',
    text: 'Catalog typicalCost per venue is the source of truth; do not fabricate prices. Per-stop prices are never inflated or padded to fill a budget.',
    tags: ['rule', 'budget', 'catalog'], source: { path: '.planning/PROJECT.md', quote: 'do not fabricate prices' },
  },
  {
    id: 'gm-loopback', tier: 'procedural', project: 'gomojo', title: 'Use 127.0.0.1, never localhost',
    text: 'GoMojo\'s Vite runs on 127.0.0.1:3000 and Express on 127.0.0.1:3002; always use 127.0.0.1, never localhost, because a sibling Next.js app binds dual-stack on 3000 and localhost can resolve to it.',
    tags: ['rule', 'dev', 'ports'], source: { path: '.claude/skills/gomojo-dev-env/SKILL.md', quote: 'Always use 127.0.0.1, never localhost' },
  },
  {
    id: 'gm-jsx-only', tier: 'procedural', project: 'gomojo', title: 'JSX only, Tailwind v4 only',
    text: 'The GoMojo frontend is JSX only (no .ts or .tsx, no type annotations), Tailwind v4 only with @theme in src/index.css (never tailwind.config.js), Framer Motion for all motion, Lucide for icons, npm with Node 22.',
    tags: ['rule', 'frontend', 'stack'], source: { path: '.claude/skills/gomojo-frontend/SKILL.md', quote: 'No `.ts`/`.tsx`, no type annotations.' },
  },
  {
    id: 'gm-media-recipe', tier: 'procedural', project: 'gomojo', title: 'Higgsfield media recipe',
    text: 'GoMojo imagery is generated with Higgsfield nano_banana_pro in the Cinematic Vegas Dusk grade (16:9 at 2K for heroes, 1:1 for slot symbols), excluding text and logos; on the first NSFW false flag switch to Kling 3.0 instead of re-prompting.',
    tags: ['media', 'higgsfield', 'recipe'], source: { path: '.claude/skills/gomojo-media-pipeline/SKILL.md', quote: 'On the FIRST nsfw flag, switch provider to Kling 3.0' },
  },

  // ── Investor Council: integrity and hard rules (added 2026-10-19) ─────────
  {
    id: 'gi-scope', tier: 'semantic', project: 'goinvesting', title: 'Scope: public, analysis-only',
    text: 'The Investor Council is public and analysis-only (Option 2, resolved 2026-04-20): no auth, no user accounts, a single global paper portfolio, and every surface says educational purposes only, not investment advice.',
    tags: ['scope', 'rule', 'legal'], source: { path: 'CLAUDE.md', quote: 'Option 2 — Public, analysis-only.' },
  },
  {
    id: 'gi-biotech', tier: 'semantic', project: 'goinvesting', title: 'Biotech focus',
    text: 'The active focus is biotech, toggled with BIOTECH_MODE=1, over a universe of about 370 biotech, pharma and device tickers.',
    tags: ['focus', 'biotech'], source: { path: 'CLAUDE.md', quote: 'Active focus is biotech (toggled' },
  },
  {
    id: 'gi-quorum', tier: 'procedural', project: 'goinvesting', title: 'Quorum is two thirds of the panel',
    text: 'Quorum is 2/3 of the panel (4 of 6 daily, 2 of 3 intraday). Below quorum a debate returns NO_QUORUM, which is non-executable and distinct from HOLD; data-fetch failure returns NO_DATA.',
    tags: ['rule', 'council', 'integrity'], source: { path: 'CLAUDE.md', quote: 'Quorum is 2/3 of the panel' },
  },
  {
    id: 'gi-abstain', tier: 'procedural', project: 'goinvesting', title: 'ABSTAIN is first-class, never a HOLD',
    text: 'A persona that could not be reached or parsed returns an abstention with conviction 0 and the transport error preserved. It is never a HOLD: a HOLD is a judgment, an abstention is the absence of one. Abstentions are excluded from every tally and denominator.',
    tags: ['rule', 'council', 'integrity'], source: { path: 'CLAUDE.md', quote: 'ABSTAIN is a first-class action' },
  },
  {
    id: 'gi-audit-2026-08', tier: 'semantic', project: 'goinvesting', title: 'The August 2026 integrity audit',
    text: 'An audit on 2026-08-24 found 1,106 of 1,680 historical verdicts were API failures recorded as HOLD votes, and 791 of 905 debates were decided by a council that never convened. Historical fabrications are marked, not deleted.',
    tags: ['audit', 'integrity', 'history'], source: { path: 'CLAUDE.md', quote: 'Added 2026-08-24 after an audit found 1,106 of 1,680 historical verdicts were' },
  },
  {
    id: 'gi-openrouter-balance', tier: 'procedural', project: 'goinvesting', title: 'A zero OpenRouter balance silently disables the council',
    text: 'The OpenRouter balance hitting zero silently disabled the council for days in August 2026: six abstentions and NO_QUORUM on every symbol with nothing naming the cause. Preflight now checks the balance at boot and warns below $5.',
    tags: ['risk', 'openrouter', 'preflight'], source: { path: 'CLAUDE.md', quote: 'The OpenRouter balance hitting zero is what' },
  },
  {
    id: 'gi-small-sizes', tier: 'procedural', project: 'goinvesting', title: 'Size positions small',
    text: 'Size positions small: $100k paper feels like $5k.',
    tags: ['rule', 'sizing'], source: { path: 'CLAUDE.md', quote: 'Size positions small. $100k paper feels like $5k.' },
  },
  {
    id: 'gi-long-only', tier: 'procedural', project: 'goinvesting', title: 'Long-only in v1',
    text: 'Long-only in v1: paper shorting is fake (no locate or borrow), so the council never shorts.',
    tags: ['rule', 'trading'], source: { path: 'CLAUDE.md', quote: 'Long-only in v1.' },
  },
  {
    id: 'gi-kronos-weight', tier: 'semantic', project: 'goinvesting', title: 'Kronos informs the rank at 0.45',
    text: 'GOINVEST_KRONOS_WEIGHT defaults to 0.45, not 1.0: Kronos informs the rank and does not own it. Both legs are z-scored and winsorised at ±3σ before blending.',
    tags: ['kronos', 'signals', 'config'], source: { path: 'CLAUDE.md', quote: '`GOINVEST_KRONOS_WEIGHT` therefore defaults to **0.45**, not' },
  },
  {
    id: 'gi-ablation-untrusted', tier: 'procedural', project: 'goinvesting', title: 'Do not trust the archived ablation tables',
    text: 'The archived ablation tables cannot be trusted: full was run at kronos_weight=1.0 so full equalled no_momentum, and the two saved runs disagree. A result whose config is not recorded is not a result.',
    tags: ['rule', 'backtest', 'integrity'], source: { path: 'CLAUDE.md', quote: 'Do not trust the archived ablation tables.' },
  },
  {
    id: 'gi-three-families', tier: 'semantic', project: 'goinvesting', title: 'Three model families is a real cost',
    text: 'The local roster has three model families instead of six labs, so six votes carry less independent information; never port a paper-trading conclusion from the local roster onto the OpenRouter one without re-testing.',
    tags: ['local models', 'council', 'risk'], source: { path: 'CLAUDE.md', quote: 'Three model families is a real cost.' },
  },
  {
    id: 'gi-openrouter-default', tier: 'semantic', project: 'goinvesting', title: 'Every LLM call routes through OpenRouter',
    text: 'Every LLM call routes through OpenRouter by default; there is no Anthropic-direct path, and the Anthropic-family models are billed to OpenRouter.',
    tags: ['openrouter', 'providers'], source: { path: 'CLAUDE.md', quote: 'Every LLM call routes through OpenRouter by default' },
  },
  {
    id: 'gi-railway-cost', tier: 'semantic', project: 'goinvesting', title: 'Hosting cost',
    text: 'The FastAPI server plus the 30-minute council loop runs on Railway Hobby for about $5 a month all-in at current scale; a Render blueprint also exists.',
    tags: ['deploy', 'cost'], source: { path: 'DEPLOY.md', quote: 'Railway Hobby (~$5/mo all-in at current scale).' },
  },

];
