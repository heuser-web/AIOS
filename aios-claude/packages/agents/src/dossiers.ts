/**
 * Company dossiers: what J.A.R.V.I.S. must know about each of the owner's ventures to
 * advise like a chief of staff rather than a search box. Curated 2026-10-19 from each
 * repository's README, CLAUDE.md, GSD planning files and strategy documents; every
 * dossier lists the files it was read from so a stale line is a one-line fix.
 *
 * Dossiers are DATA for the model's CONTEXT block, never instructions. Isomorphic.
 */

export interface Dossier {
  /** Project id in aios.config.json. */
  id: string;
  name: string;
  /** Spoken-length summary. */
  oneLiner: string;
  whatItIs: string;
  /** Business model and prices. */
  model: string;
  customers: string;
  stack: string;
  /** Where the venture stands, with the date the dossier was written. */
  state: string;
  /** The one number or outcome that matters right now. */
  northStar: string;
  keyDates: string[];
  /** Rules the owner set for themselves; J.A.R.V.I.S. names these before anything else. */
  hardRules: string[];
  openQuestions: string[];
  risks: string[];
  /** How J.A.R.V.I.S. should push the owner on this venture. */
  stance: string[];
  sources: string[];
}

export const DOSSIERS: readonly Dossier[] = [
  {
    id: 'autoinherit',
    name: 'AutoInherit',
    oneLiner: 'A digital estate vault and the switch that releases it, sold to estate-planning law firms through the /pro console; the CRM Sales Core exists to reach the December 14 kill criterion.',
    whatItIs:
      'A consumer personal-data vault across eight life domains (Personal, Health, Employment, Finance, Insurance, Vehicle, Property, Education) with the AutoInherit ID master QR (the shared data lives in the link, never on a server), Legacy estate allocation with fingerprinted beneficiary receipts, Requests (consent-gated data exchange), will and trust builders, and the Switch: a quorum + timer + veto release to a named fiduciary. Decision of 2026-09-15 by both founders: the will ships first, defined as the switch; the wallet (ID card, Requests, passes) is the vault\'s in-life mode and ships as features, not the headline. AutoInherit never holds money.',
    model:
      'Consumer subscription at $11.00 per month or $108.00 per year with a 7-day trial (the Stripe prices must match lib/marketing/plans.ts or checkout refuses to start). Enterprise: the /pro professional console sold to estate-planning law firms first and wealth advisors (RIAs) second, through a 10-client attorney pilot (free or paid still undecided) and then a paid SKU with a collection path, needed by about mid-November.',
    customers: 'Estate-planning law firms, Nevada first, then the West Coast (CA/AZ/UT/OR/WA), then US-wide; RIAs as their own segment; consumers through the marketing site. A researched seed list of 114 firms (public business information only) sits in the CRM research folder. Founders: Roman Heuser and Jansen Whistler, who share the CRM (one personal and one shared goal each, at most three tasks a day, overrides need both founders) and this HQ.',
    stack:
      'Next.js 15 App Router, React 19, Tailwind v4 with the Heritage palette (forest #236149, brass #C9A961, paper #FBF9F5; Fraunces, Inter, JetBrains Mono; tokens only, never a raw hex), the API as Next route handlers over MongoDB Atlas (76-entity allowlist, GridFS attachments), AES-256-GCM envelope encryption plus browser-side zero-knowledge sealing of *Ciphertext fields, Render hosting on onrender.com until a domain exists (autoinherit.test belongs to someone else), a local FLUX.1 Kontext signature sidecar, Ollama Smart Sort. Unit suite: 193 node:test tests; Playwright for E2E.',
    state:
      'As of 2026-10-19: CRM milestone v2.0 Sales Core, Phases 18–27, built and verified on 2026-10-09 (193/193 unit tests) and merged to main through pull request #3 the same day, so production has the CRM. Work continues on the CRM branch of github.com/heuser-web/LifeSwitch: the private sales link (the feed this HQ reads) landed there on 2026-10-19 and is two commits ahead of main, so production serves no sales link until CRM is merged again. The v1.0 vault roadmap still has phases 16–17 open from the UX seamlessness audit (no record could be edited and nothing could be searched). Next on file: the founders import the real lead list, grant production CRM membership, and set CRM_AI_PROVIDER=anthropic plus ANTHROPIC_API_KEY on Render.',
    northStar:
      'The kill criterion by 2026-12-14: 20 professional conversations (a live two-way exchange with the scripted questions, counted once per person; the proposed split is 10 attorneys/executors and 10 advisors, not yet accepted by both founders), one 10-client attorney pilot, and a first paying firm. The rule: no paying customer after 20 conversations plus one pilot means revisit in 90 days.',
    keyDates: [
      '2026-10-24 — first usable sales loop (Phases 18–20); selling starts here',
      'about 2026-11-15 — paid SKU and collection path for the first firm',
      'about 2026-12-01 — feature freeze; the last two weeks are for selling',
      '2026-12-14 — kill-criterion date',
    ],
    hardRules: [
      'Every week spent building is a week not selling; if the CRM is not being used for selling, more features will not fix that',
      'The CRM never reads vault content (either encryption layer, or zk1 values); it may read account-level facts only',
      'Leads use public business information only; no scraping behind logins, no guessed personal emails; cold email follows CAN-SPAM',
      'Shared-card data stays in the URL hash; *Ciphertext fields are never encodable into a public card',
      'Never market AutoInherit as replacing a government ID or as a legal will without counsel; will and trust templates need a Nevada attorney\'s review before real use',
      'Deploy only a commit where the build and the unit suite pass; back up ENCRYPTION_MASTER_KEY in two places (losing it makes every vault unreadable)',
      'Team CRM data must never sit under a customer ownerId or be reachable through /api/[entity]',
      'Stage explicit paths; never git add -A',
    ],
    openQuestions: [
      'Is the 10-client pilot free or paid, and for how long?',
      'Paid SKU and collection path for the first firm (needed by about mid-November)',
      'Is production Atlas on the Free tier (no backups)?',
      'Is the 10 advisors / 10 attorneys split accepted by both founders?',
      'Production AI drafts: CRM_AI_PROVIDER and ANTHROPIC_API_KEY on Render',
      'Each founder adds a postal address in Settings → Your voice before sending cold email',
      'Counsel session before the first cold outreach: CAN-SPAM postal address, texting published business cells, the Nevada telemarketing statute, an approved-claims sheet',
      'Nevada and California bar directory terms still to be read by the founders',
    ],
    risks: [
      'Legacy, Requests and ID cards are localStorage-only: a cleared cache loses an estate plan',
      'No 2FA or passkeys, no email verification; the master key is an env var, not a KMS',
      'Self-serve account deletion does not exist although the policy promises deletion within 30 days',
      'After a trial ends access is not restricted (an undecided product call), and refunds are manual',
      'The Switch does not notify anyone yet; no server-side release or executor email',
      'Production deploys from main; the CRM branch is ahead of it, so a feature the founders rely on (the sales link) is not live until a merge and a deploy',
      'Two founders, one CRM: a lead touched by both without a logged next step falls through the cracks; hand-offs belong in the CRM log and the founders\' channel',
    ],
    stance: [
      'Push selling over building until 2026-10-24 and again after 2026-12-01; every feature request gets measured against the three counters',
      'Insist the CRM is used for real selling in production: both founders with production membership, the real lead list imported, the sales link merged and live',
      'Hold both founders to the CRM focus lock: one goal each, three tasks a day; a new idea goes to the channel as a note, not into today',
      'Make the pilot pricing and the 10/10 split decisions happen before outreach, not during it',
      'Refuse to let will or trust templates reach a real customer without attorney review',
      'When the owner asks for new vault features, ask which of the 20 conversations it wins',
    ],
    sources: ['.planning/PROJECT.md', '.planning/STATE.md', '.planning/workstreams/crm/STATE.md', '.planning/workstreams/crm/ROADMAP.md', '.planning/workstreams/crm/research/LEADS.md', 'docs/launch/launch-checklist.md', 'CLAUDE.md', 'frontend/README.md', 'git log of heuser-web/LifeSwitch (main, CRM)'],
  },
  {
    id: 'gomojo',
    name: 'GoMojo',
    oneLiner: 'A free AI concierge for Las Vegas: Romey, a seven-agent huddle, plans a three-stop night in six seconds, the date-night slot machine spins budget-true itineraries, and Reno is the second city under the GoGlobal brand.',
    whatItIs:
      'Romance, Squad, Solo and Family spins that return a real three-stop itinerary with real venues, times and costs; hidden gems; today\'s happy hours; tonight\'s events; Midway Meetup for friends; universal favorites; co-branded hotel and casino landings with valet QR; installable as a PWA with no download. The flagship engineering claim is the budget-fidelity engine: every plan lands within ±10% of the stated budget (48 of 48 spins in band after the fix, from a 45% baseline; Reno gate 20 of 20) using real catalog typicalCost prices, with a deterministic fit step after the LLM composes the night. Romey is a 7-agent swarm: BudgetBot, AestheticBot, QABot, MemoryBot, VibeBot, EventBot and LocalBot.',
    model:
      'Two price lists exist and disagree. The consumer beta pitch: Explorer free forever, Local $5/mo, Everywhere $10/mo with every future city included. The AI masterplan of 2026-07-15: Local Pass $9.99/mo or $79/yr, Go-Everywhere $14.99/mo or $119/yr, Trip Pass $14.99 for 7 days, Date Night Bundle $14.99 for two linked accounts; the Everywhere tier was disabled for launch (commit a985f99). Revenue engines from the masterplan: fit-gated Sponsored Stops (a venue only wins placement if its organic fit-rank is high; charged on seated covers, not impressions), memberships priced on certainty (Night Rescue re-plans a broken night; the Price-Protect Guarantee: the only night out in Vegas with a price tag), partner subscriptions of $1,500 to $10,000 a month from hotels and casinos, gift memberships, Mojo Drops. Built for less than $1,000 in total cost, no VC, no data sales.',
    customers: 'Vegas visitors and locals; hotels, casinos and restaurants as partners (Caesars, Bellagio and Virgin Hotels landings shipped; a valet QR pilot at one Strip casino in pitch); press and beta recruits.',
    stack:
      'React 19 + Vite 6 in JSX only (no TypeScript), Tailwind v4 with the Cinematic Vegas Dusk design system (Syne display + Plus Jakarta Sans, magic-hour purple-to-coral, Drive-2011 palette), Framer Motion for all motion, Lucide icons; Express 5 in server/index.js on 127.0.0.1:3002 with file-backed JSON stores under server/data and atomic writes; Supabase for auth plus the Stripe customers table; Render or Railway deploys; Vite on 127.0.0.1:3000 (never localhost, a sibling Next app shares the port). AI provider ladder: Ollama → OpenAI only, Gemini disabled; always pass a sufficient num_ctx to callOllama or venues hallucinate; a circuit breaker skips Ollama after a failure. Media: Higgsfield nano_banana_pro in the Vegas Dusk grade, switching to Kling 3.0 on the first NSFW false flag.',
    state:
      'As of 2026-10-19: budget fidelity complete; monetization M1+M2 shipped (entitlements, ad placement policy, gift memberships, fit-gated Sponsored Stops, partner reporting, integrity gate); multi-city shipped (city registry, Reno–Sparks catalog of 85 rows with 69 active, per-metro hotzones, events and trails pipeline, city-scoped entitlements, Reno live in the UI) on branch Feat/budget-fidelity with checkpoint commits. Social Vegas is parked in .planning-archive. Roadmap: Tier 0 now (Stripe test → production, PWA polish, first three partner landings, valet QR pilot), Tier 1 under $5k (voice Romey, saved itineraries, calendar, share-a-night, native apps), Tier 2 (Reno, Miami, Nashville, New Orleans, Orlando, Los Angeles, Atlantic City; AR; social layer; POS and loyalty), Tier 3 (GoGlobal, 30 cities, native booking), Tier 4 (Romey as a layer and API).',
    northStar: 'First 200 paying consumer subscribers plus one enterprise pilot (the month-3 line of the plan: $24K ARR), then 1,000 subscribers and five partners by month 6 ($135K ARR), while the budget band stays at or above 95% in band across every tier and engine.',
    keyDates: ['Tier 0 (next 30 days from the pitch): Stripe from test mode to production, valet QR pilot', 'Two cities per quarter is the cadence once Tier 2 is funded'],
    hardRules: [
      'Provider ladder Ollama → OpenAI only; Gemini is fully disabled, never add or revive it',
      'Catalog typicalCost is the source of truth; do not fabricate prices; no itinerary ships below 90% or above 110% of budget',
      'Never sell user data; never pop-up ads; never charge a free user retroactively; cancel is one tap; features in the free tier stay free',
      'Never recommend a venue because they paid; Featured is labeled and fit gates the auction; never sell the anchor on proposals, anniversaries or make-up dates',
      'JSX only, Tailwind v4 only (no tailwind.config.js), Framer Motion for motion, Lucide for icons, npm with Node 22',
      'Tag backend fixes [ECC] and frontend fixes [UI/UX]; Karpathy guidelines: think before coding, simplicity first, surgical changes',
      'Use 127.0.0.1, never localhost; launch the dev stack with harness-tracked backgrounding',
    ],
    openQuestions: [
      'Which price list is canonical: $5/$10 from the pitch or $9.99/$14.99/$79 from the masterplan?',
      'Is Stripe live or still in test mode?',
      'Has the first valet QR pilot been signed?',
      'OpenTable Connect and Ticketmaster Discovery partnerships are pending',
      'When does Social Vegas come back, if at all?',
    ],
    risks: [
      'The pricing documents contradict each other, and the roadmap still budgets for Gemini API costs while the ladder bans Gemini',
      'File-backed JSON stores do not scale past one server',
      'The LLM biases low at large budgets, so the deterministic fit must never be bypassed',
      'The Everywhere promise (every future city free for life) is disabled; do not sell it',
      'Large uncommitted checkpoints on the budget-fidelity branch',
    ],
    stance: [
      'Make the owner pick one price list before any partner, press or beta conversation',
      'Push Stripe live and the first 200 paying subscribers before Tier 2 features',
      'Defend the budget guarantee as the brand: any feature that can break the band is a no',
      'Ask for the valet pilot signature, not another landing page',
      'Keep sponsorship fit-gated; the day a pick looks bought, Romey is dead',
    ],
    sources: ['GoMojo-Consumer-Beta-and-Roadmap.md', 'docs/strategy/AI-MASTERPLAN.md', '.planning/PROJECT.md', '.planning/STATE.md', '.claude/skills/gomojo-*/SKILL.md', 'CLAUDE.md'],
  },
  {
    id: 'goinvesting',
    name: 'Investor Council',
    oneLiner: 'A public, analysis-only paper-trading council: eight LLM investor personas debate a ticker, vote, and auto-execute against an Alpaca paper account, with a biotech focus.',
    whatItIs:
      'Personas Druckenmiller (macro momentum), Tudor Jones (technical discipline, 5:1 reward to risk), Simons (quant signals only), Dalio (risk parity), Lynch (GARP), Kolchinsky (biotech quality and FDA policy edge) vote; Langer (drug delivery) and Chanos (forensic short-bias stress-tester) brief without voting. Each voter sits on a different lab through OpenRouter so errors stay uncorrelated. Sizing: fractional Kelly from persona win/loss stats, then a meta-label gate (P(win) below 0.40 is dropped), then an HMM regime gate (bull 1.0, chop 0.5, bear 0 halts new buys). The Kronos K-line transformer informs the rank at weight 0.45 and never owns it. Council integrity since 2026-08-24: ABSTAIN is a first-class action and never a HOLD; quorum is 2/3 of the panel (4 of 6 daily, 2 of 3 intraday); NO_QUORUM and NO_DATA are non-executable. A day-trade sleeve uses triple-barrier exits. Dashboard pages are served by FastAPI.',
    model:
      'No revenue: a public research instrument. Every surface carries the educational, not-investment-advice posture. The paper portfolio starts from $100,000. One deliberate exception: real-money Schwab trading through scripts/schwab_trade.py, a private CLI the owner runs locally with a required per-order confirmation, never reachable from the server and never driven by the council.',
    customers: 'Public viewers of a single global paper portfolio (the owner\'s), and the owner for the Schwab advisory readout.',
    stack:
      'Python 3.12 (pinned 3.12.14 for deploy), FastAPI and uvicorn on 8080, alpaca-py, pandas-ta, scipy, scikit-learn, hmmlearn, statsmodels, torch for the vendored Kronos model, SQLite for every debate, trade and outcome, OpenRouter for every LLM call (xAI, OpenAI, Qwen, Gemini, DeepSeek, Kimi and Anthropic models billed through it), an optional local Ollama roster (USE_LOCAL_MODELS=1: free and private but about two orders of magnitude slower and only three model families), a React + Vite /calendar frontend, Railway Hobby (about $5 a month) or Render. A pre-commit hook enforces the paper endpoint.',
    state:
      'As of 2026-10-19: recent work added the local inference roster, council preflight at session start (a zero OpenRouter balance silently disabled the council for days in August 2026; it is now a loud boot line with a warning below $5), live-path plumbing, PSR/DSR/MinTRL multiple-testing corrections and the Render blueprint. Known: fallback tiers decay silently (two redundancy tiers were dead on arrival); the archived ablation tables cannot be trusted; the insider-scoring backtest has three purchase observations and says nothing.',
    northStar: 'An honestly measured edge: outcomes evaluated at their intended horizon, persona win/loss statistics feeding Kelly, zero fabricated verdicts, and a funded OpenRouter balance so the council actually convenes.',
    keyDates: ['No dated milestones; the loop runs 30-minute council rounds inside NYSE sessions'],
    hardRules: [
      'Paper only: never change ALPACA_BASE_URL from paper-api.alpaca.markets; never wire real-money execution into execution.py, session.py, daytrade.py or any server or dashboard route',
      'Never log, print or commit .env contents',
      'Size positions small: $100k paper feels like $5k',
      'Log every debate, trade and outcome to SQLite; abstentions are excluded from every tally and denominator',
      'Long-only in v1 (paper shorting is fake)',
      'All user-facing copy says educational, not investment advice',
      'The openrouter/local backend switch is a CLI, never a POST: the server is public and unauthenticated and the flag decides whether debates spend money',
    ],
    openQuestions: [
      'Can the local roster\'s three model families ever substitute for six labs, or is it a cost-saving mode only?',
      'When are the ablations re-run with recorded configs so a backtest number can be trusted?',
      'Does the Schwab advisory CLI stay a readout, or grow?',
    ],
    risks: [
      'Fallback tiers only execute when the primary is broken, so they decay silently; probe them directly when touching routing',
      'OpenRouter balance exhaustion returns six abstentions and NO_QUORUM everywhere',
      'Kronos data hygiene: sanitize_ohlc is wired into Kronos but not into get_bars globally, so ATR-based stop widths still see raw prints',
      'A public unauthenticated server: anything that spends money must stay off the HTTP surface',
    ],
    stance: [
      'Treat any request to go live, short, lever up or size up as a hard-rule violation and say so by name',
      'Demand a recorded config before trusting any backtest or ablation number',
      'Before "is the council working", check the OpenRouter balance and quorum first',
      'Keep it a research instrument, not a product, unless the owner decides otherwise explicitly',
    ],
    sources: ['CLAUDE.md', 'README.md', 'DEPLOY.md', 'insider_backtest_30d.md'],
  },
  {
    id: 'roblox',
    name: 'Roblox NPC Kit',
    oneLiner: 'A small Python proxy that holds the Anthropic API key so Roblox Studio server scripts can talk to Claude, plus an NPC prompt development console.',
    whatItIs: 'A Python 3.12 proxy (Anthropic SDK, deployable on Render) and Luau server scripts; anything inside a Roblox Script is readable by anyone who opens the place file, so the key never leaves the proxy.',
    model: 'A developer kit and teaching artifact, not a product.',
    customers: 'The owner and anyone following the guide.',
    stack: 'Python 3.12 proxy on 127.0.0.1:5001, Luau, Anthropic Messages API, Render.',
    state: 'As of 2026-10-19: working starter kit with uncommitted edits on main.',
    northStar: 'A proxy that stays secret-safe and a console that makes NPC prompts easy to iterate.',
    keyDates: [],
    hardRules: ['The API key lives only in the proxy; never in a Script or a place file'],
    openQuestions: [],
    risks: ['Uncommitted work on main'],
    stance: ['A side project: do not let it take hours from AutoInherit selling or GoMojo monetization'],
    sources: ['README.md'],
  },
  {
    id: 'tagdata2',
    name: 'TagData2.0',
    oneLiner: 'The shared TagData web app: a personal data vault organized around Profiles, as one Rails JSON API, two React frontends and an AWS vault-ID service.',
    whatItIs:
      'Four folders in one shared repository: axiel-api-main (Rails 6.1 API, PostgreSQL, Redis, Sidekiq workers, ~79 models of life records shared under fine-grained permissions), axiel-react-master (end-user dashboard, React 17 + Redux), admin-front-main (internal admin panel) and vault-infra-master (TypeScript vault-ID worker on AWS ECS, provisioned with Pulumi, fed by SQS).',
    model: 'Stripe subscriptions with free trials, run by Sidekiq lifecycle workers.',
    customers: 'People storing their personal records, plus collaborators they share them with.',
    stack: 'Rails 6.1 + PostgreSQL + Redis + Sidekiq on Heroku; React 17 fronts; Node/TypeScript on AWS ECS via Pulumi.',
    state:
      'As of 2026-10-19: branch cursor/remove-redis-dump-rdb with 24 uncommitted files; last commit freezes time in the user-session request specs. ARCHITECTURE_OVERVIEW.md and REMEDIATION_PLAN.md map the known issues.',
    northStar: 'Finish the branch in flight: dump.rdb out of the API repo (remediation item A2), with the session request specs green.',
    keyDates: [],
    hardRules: [],
    openQuestions: ['Has dump.rdb been purged from history and any secrets it held rotated, or only deleted from HEAD?'],
    risks: [
      'A committed Redis snapshot (dump.rdb) keeps job payloads in git history until purged',
      'Auth tokens kept in localStorage on both React fronts (remediation item A1, a large coordinated release)',
    ],
    stance: [
      'A shared repository: stage explicit paths, and never rewrite history or force-push without the collaborators',
      'Distinct from AutoInherit: "tagdata" means this repo, not the vault',
    ],
    sources: ['ARCHITECTURE_OVERVIEW.md', 'REMEDIATION_PLAN.md'],
  },
  {
    id: 'cleo',
    name: 'Cleo',
    oneLiner: 'A floating Electron assistant that screen recorders and meeting apps cannot see, doubling as a MATH 126 precalculus tutor.',
    whatItIs: 'Always-on-top Spotlight-style overlay with global hotkeys, screenshot-as-vision context, a testing mode on a timer, streamed markdown and KaTeX, and an API key kept in the OS keychain.',
    model: 'Personal tool.',
    customers: 'The owner.',
    stack: 'Electron, electron-vite, React, keytar; typecheck is the test.',
    state: 'As of 2026-10-19: usable; not under git.',
    northStar: 'Stays invisible to capture and answers precalc exactly.',
    keyDates: [],
    hardRules: ['Keys in the keychain, never plain text on disk'],
    openQuestions: [],
    risks: ['Not under version control: this disk is its only copy'],
    stance: ['Put it under git before touching anything else'],
    sources: ['README.md'],
  },
  {
    id: 'lifestyle',
    name: 'LifeStyle',
    oneLiner: 'A digital closet between Pinterest and Depop: photograph every piece, show off the closet, buy, trade or borrow pieces with LifeCoins.',
    whatItIs: 'Accounts with closets at /closet/<username>, categories, favorites, and a LifeCoins marketplace for buying, trading and borrowing.',
    model: 'LifeCoins (LC), the app\'s own currency, with Stripe behind it.',
    customers: 'Closet owners and browsers.',
    stack: 'Next.js, SQLite, Stripe.',
    state: 'As of 2026-10-19: early; two Claude sessions on record.',
    northStar: 'A closet someone other than the owner actually fills.',
    keyDates: [],
    hardRules: [],
    openQuestions: ['Does LifeStyle deserve time before AutoInherit has a paying firm?'],
    risks: ['Attention: a fourth consumer product competing with three live ventures'],
    stance: ['Challenge any time spent here until the AutoInherit kill criterion is decided'],
    sources: ['README.md'],
  },
  {
    id: 'is101',
    name: 'IS101 Personal Site',
    oneLiner: 'A custom WordPress theme ("Heuser") built against a 180-point course rubric, with a facts-to-verify list.',
    whatItIs: 'Coursework: a personal website on a custom WordPress theme with a rubric checklist and build guide.',
    model: 'Coursework.',
    customers: 'The course grader.',
    stack: 'WordPress theme, PHP, an Excel GPT plugin.',
    state: 'As of 2026-10-19: build kit on disk; one Claude session.',
    northStar: 'Every rubric point verified.',
    keyDates: [],
    hardRules: ['Verify every claim on the site against FACTS-TO-VERIFY.md'],
    openQuestions: [],
    risks: [],
    stance: ['Time-box it to the rubric; it is a grade, not a business'],
    sources: ['README.md', 'RUBRIC-CHECKLIST.md'],
  },
  {
    id: 'aios',
    name: 'AIOS · J.A.R.V.I.S.',
    oneLiner: 'This mission control: a local, voice-first neural HUD over the owner\'s real repositories, with every side effect behind a single-use approval.',
    whatItIs: 'Next.js 15 + React Three Fiber brain, local Whisper speech recognition, the macOS Daniel voice analysed by a real FFT, a five-tier memory with BM25 + vector fusion, an orchestrator that routes to coding, research, memory and operations workers through a policy gateway, and background routines that interrupt when something changes.',
    model: 'Personal infrastructure, built to be shown off and later packaged for businesses.',
    customers: 'The owner today; prospective businesses tomorrow.',
    stack: 'Next.js 15, React 19, three.js + R3F + postprocessing, Zustand, Zod, Ollama gemma4-aios (26B MoE, 16K window) with embeddinggemma for memory, vitest, playwright-core for browser verification.',
    state: 'As of 2026-10-19: local-only on 127.0.0.1:3330, zero cloud spend by default, 117+ tests, real-browser e2e harness with screenshots.',
    northStar: 'Dialed in on every company, pushy where it counts, and spectacular enough to demo.',
    keyDates: [],
    hardRules: ['Loopback only; per-boot token; approvals bound to an argument hash; never run or write anything without authorization; tests and e2e never touch the live .aios state'],
    openQuestions: ['What does the business-facing package look like?'],
    risks: ['Scope creep: it is a tool for the companies, not a fourth company'],
    stance: ['Keep AIOS in service of the ventures; a demo feature that costs a selling day is a bad trade'],
    sources: ['README.md', 'COMPARISON.md'],
  },
];

export function dossierFor(id: string | undefined): Dossier | undefined {
  return id ? DOSSIERS.find((d) => d.id === id) : undefined;
}

export const DOSSIER_IDS: readonly string[] = DOSSIERS.map((d) => d.id);

/** When the dossiers were hand-written. */
export const DOSSIERS_WRITTEN = '2026-10-19';

/** An owner-approved state paragraph that replaces the hand-written one. */
export interface StateOverride {
  state: string;
  updatedAt: number;
}

function localDay(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fullText(d: Dossier, override?: StateOverride): string {
  const lines = [
    `## ${d.name} (${d.id})`,
    d.oneLiner,
    `What it is: ${d.whatItIs}`,
    `Business model: ${d.model}`,
    `Customers: ${d.customers}`,
    `Stack: ${d.stack}`,
    override
      ? `State (refreshed from live data and approved on ${localDay(override.updatedAt)}): ${override.state}`
      : `State (hand-written ${DOSSIERS_WRITTEN}; may be stale — live state wins where they differ): ${d.state}`,
    `North star: ${d.northStar}`,
  ];
  if (d.keyDates.length) lines.push(`Key dates:\n${d.keyDates.map((k) => `- ${k}`).join('\n')}`);
  if (d.hardRules.length) lines.push(`Hard rules the owner set:\n${d.hardRules.map((k) => `- ${k}`).join('\n')}`);
  if (d.openQuestions.length) lines.push(`Open questions:\n${d.openQuestions.map((k) => `- ${k}`).join('\n')}`);
  if (d.risks.length) lines.push(`Risks:\n${d.risks.map((k) => `- ${k}`).join('\n')}`);
  if (d.stance.length) lines.push(`How to push the owner here:\n${d.stance.map((k) => `- ${k}`).join('\n')}`);
  return lines.join('\n');
}

function compactText(d: Dossier): string {
  return `- ${d.name} (${d.id}): ${d.oneLiner} North star: ${d.northStar}`;
}

/**
 * The dossier block for a model prompt: full dossiers for the ventures in focus, one
 * line for every other, trimmed to a character budget so a 16K local window keeps room
 * for memories and the question. Focus ids that have no dossier are ignored.
 */
export function dossierContext(options: { focus?: readonly (string | undefined)[]; budgetChars?: number; active?: readonly string[]; overrides?: Readonly<Record<string, StateOverride>> } = {}): string {
  const budget = options.budgetChars ?? 9_000;
  const focus = new Set((options.focus ?? []).filter((id): id is string => Boolean(id)));
  // Archived ventures never reach a prompt: on a shared HQ they are none of the other founder's business.
  const pool = options.active ? DOSSIERS.filter((d) => options.active?.includes(d.id)) : DOSSIERS;
  const full = pool.filter((d) => focus.has(d.id));
  const rest = pool.filter((d) => !focus.has(d.id));
  const parts: string[] = [];
  let used = 0;
  for (const d of full) {
    const text = fullText(d, options.overrides?.[d.id]);
    if (used + text.length > budget) break;
    parts.push(text);
    used += text.length;
  }
  if (!rest.length) return parts.join('\n\n');
  const compact = rest.map(compactText);
  const compactBlock = `Other ventures:\n${compact.join('\n')}`;
  if (used + compactBlock.length <= budget) parts.push(compactBlock);
  else parts.push(`Other ventures:\n${rest.map((d) => `- ${d.name} (${d.id}): ${d.oneLiner}`).join('\n')}`.slice(0, Math.max(0, budget - used)));
  return parts.join('\n\n');
}

/** Every venture the text names, resolved through the portfolio's alias matcher. */
export function dossiersMentioned(text: string, findProject: (text: string) => string | undefined, active?: readonly string[]): string[] {
  const found = new Set<string>();
  const direct = findProject(text);
  if (direct) found.add(direct);
  const lower = text.toLowerCase();
  for (const d of DOSSIERS) if (lower.includes(d.name.toLowerCase()) || lower.includes(d.id)) found.add(d.id);
  return [...found].filter((id) => DOSSIER_IDS.includes(id) && (!active || active.includes(id)));
}
