import { z } from 'zod';

/** Isomorphic contracts for portfolio data (safe to import in the browser). */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

/** Where a hosted AIOS (no checkout on disk) reads the project: docs, planning, commits and pull requests. */
export const GithubSourceSchema = z.object({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'expected owner/name'),
  branch: z.string().min(1).default('main'),
});
export type GithubSource = z.infer<typeof GithubSourceSchema>;

export const ProjectConfigSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1).max(60),
  path: z.string().min(1),
  tagline: z.string().max(160),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  stack: z.array(z.string()).default([]),
  aliases: z.array(z.string()).default([]),
  /** Docs (relative to the project root) ingested into archival memory. */
  docs: z.array(z.string()).default(['README.md']),
  /** GSD STATE.md files whose position, key dates and open questions are tracked. */
  planning: z.array(z.string()).default([]),
  tests: z.object({ cwd: z.string().default('.'), script: z.string().regex(/^[\w:.-]+$/), label: z.string().optional() }).optional(),
  env: z.object({ template: z.string(), scan: z.array(z.string()).min(1) }).optional(),
  services: z.array(z.string()).default([]),
  /** Where the project came from: listed in aios.config.json, or a folder opened in Cursor. */
  source: z.enum(['config', 'cursor']).default('config'),
  /** Kept in the file for history, hidden from every surface (ranking, speech, palette, exec). Resolves by id only. */
  archived: z.boolean().default(false),
  /** Pinned projects rank first (1 = topmost) regardless of activity score. */
  pin: z.number().int().positive().optional(),
  /** Read through the GitHub API when `path` is not on this machine (the hosted team build). */
  github: GithubSourceSchema.optional(),
  /** Ids this project had before a rename: AIOS moves their saved history to the current id at boot. */
  formerIds: z.array(z.string().regex(/^[a-z0-9-]+$/)).default([]),
});
export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;

export const TeamMemberSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  /** Spoken first name: "Jansen". */
  name: z.string().min(1).max(40),
  fullName: z.string().max(80).optional(),
  /** How J.A.R.V.I.S. addresses this member by default (each can change it in Settings). */
  callsign: z.string().min(1).max(24),
  role: z.string().max(60).default('Co-founder'),
  /** Other ways the name is said or misheard ("jensen"). */
  aliases: z.array(z.string()).default([]),
});
export type TeamMember = z.infer<typeof TeamMemberSchema>;

/**
 * The founders who share this AIOS. Locally it is the owner's Mac (`local` names who that is);
 * hosted, each member signs in with their own access code and gets their own J.A.R.V.I.S.
 */
export const TeamConfigSchema = z.object({
  name: z.string().min(1).max(60),
  /** The one venture this team runs; its dossier, rules and dates frame every answer. */
  venture: z.string(),
  members: z.array(TeamMemberSchema).min(1),
  /** The member a loopback session acts as. */
  local: z.string().optional(),
});
export type TeamConfig = z.infer<typeof TeamConfigSchema>;

export const ServiceConfigSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  url: z.string().url(),
  project: z.string().optional(),
  kind: z.enum(['http', 'ollama']).default('http'),
  /** Dev servers you start by hand: show them idle instead of raising an alarm. */
  alertOnDown: z.boolean().default(true),
});
export type ServiceConfig = z.infer<typeof ServiceConfigSchema>;

export const DeadlineConfigSchema = z.object({
  id: z.string(),
  project: z.string(),
  label: z.string(),
  date: isoDate,
  approximate: z.boolean().default(false),
});

export const DiscoveryConfigSchema = z.object({
  /** Every folder opened in Cursor becomes a read-only project (git, docs, planning). */
  cursor: z.boolean().default(false),
  /** Folders (~ allowed) never added, with everything inside them. */
  exclude: z.array(z.string()).default([]),
});

export const InvestingFeedConfigSchema = z.object({
  project: z.string(),
  /** Base URL of the Investor Council API; only GET /api/account and /api/positions are called. */
  url: z.string().url(),
  /** What the account started with: "percent up" is measured from here. */
  startingEquity: z.number().positive(),
  /** Day moves (percent) worth a spoken interruption, each announced once a day per direction. Default: 5, 3, 2. */
  dayMarks: z.array(z.number().positive()).min(1).optional(),
});

export const SalesFeedConfigSchema = z.object({
  project: z.string(),
  /** Env var holding the private sales link. The link carries a token, so it never goes in this file. */
  urlEnv: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
});

export const AiosConfigSchema = z.object({
  /** Bumped only when the file's shape changes incompatibly; `npm run config:check` validates. */
  configVersion: z.number().int().positive().default(1),
  owner: z.string().default('Boss'),
  callsign: z.string().min(1).max(24).default('Boss'),
  projects: z.array(ProjectConfigSchema).min(1),
  services: z.array(ServiceConfigSchema).default([]),
  deadlines: z.array(DeadlineConfigSchema).default([]),
  discovery: DiscoveryConfigSchema.default({}),
  feeds: z.object({ investing: InvestingFeedConfigSchema.optional(), sales: SalesFeedConfigSchema.optional() }).default({}),
  team: TeamConfigSchema.optional(),
});
export type AiosConfig = z.infer<typeof AiosConfigSchema>;

export const GitFileKindSchema = z.enum(['modified', 'added', 'deleted', 'renamed', 'copied', 'untracked', 'conflicted', 'typechange']);
export type GitFileKind = z.infer<typeof GitFileKindSchema>;

export const GitCountsSchema = z.object({
  modified: z.number(),
  added: z.number(),
  deleted: z.number(),
  renamed: z.number(),
  copied: z.number(),
  untracked: z.number(),
  conflicted: z.number(),
  typechange: z.number(),
});
export type GitCounts = z.infer<typeof GitCountsSchema>;

export const GitSnapshotSchema = z.object({
  isRepo: z.boolean(),
  branch: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number(),
  behind: z.number(),
  dirty: z.number(),
  counts: GitCountsSchema,
  files: z.array(z.object({ path: z.string(), kind: GitFileKindSchema, staged: z.boolean() })),
  lastCommit: z.object({ hash: z.string(), short: z.string(), author: z.string(), date: z.string(), subject: z.string() }).nullable(),
  commits30d: z.number(),
  remote: z.string().nullable(),
  /** Commits on HEAD in the last 7 days (absent from older servers and GitHub-mirrored projects). */
  commits7d: z.number().optional(),
  /**
   * How far the checked-out branch has drifted from the default branch: commits on HEAD that the
   * default branch lacks (`ahead`) and the reverse. Null when HEAD is the default branch or none exists.
   */
  mainGap: z.object({ base: z.string(), ahead: z.number(), behind: z.number() }).nullable().optional(),
  /** Who committed on HEAD in the last 7 days, most commits first. */
  authors7d: z.array(z.object({ name: z.string(), commits: z.number() })).optional(),
});
export type GitSnapshot = z.infer<typeof GitSnapshotSchema>;

export const KeyDateSchema = z.object({ label: z.string(), date: isoDate, approximate: z.boolean(), line: z.number() });
export const PlanningSnapshotSchema = z.object({
  file: z.string(),
  milestone: z.string().optional(),
  status: z.string().optional(),
  percent: z.number().optional(),
  completedPhases: z.number().optional(),
  totalPhases: z.number().optional(),
  lastActivity: z.string().optional(),
  currentFocus: z.string().optional(),
  phase: z.string().optional(),
  stoppedAt: z.string().optional(),
  keyDates: z.array(KeyDateSchema),
  openQuestions: z.array(z.object({ text: z.string(), line: z.number() })),
});
export type PlanningSnapshot = z.infer<typeof PlanningSnapshotSchema>;

export const GithubCommitSchema = z.object({ sha: z.string(), short: z.string(), author: z.string(), date: z.string(), subject: z.string() });
export type GithubCommit = z.infer<typeof GithubCommitSchema>;

export const GithubPullSchema = z.object({
  number: z.number(),
  title: z.string(),
  author: z.string(),
  branch: z.string(),
  draft: z.boolean(),
  updatedAt: z.string(),
  url: z.string(),
});
export type GithubPull = z.infer<typeof GithubPullSchema>;

/** The project as GitHub sees it: what a hosted AIOS knows instead of a working tree. */
export const GithubSnapshotSchema = z.object({
  repo: z.string(),
  branch: z.string(),
  ok: z.boolean(),
  /** Why the last read failed, in words fit to speak. */
  detail: z.string().optional(),
  fetchedAt: z.number().nullable(),
  /** Newest first, at most 30. */
  commits: z.array(GithubCommitSchema),
  pulls: z.array(GithubPullSchema),
  files: z.number(),
});
export type GithubSnapshot = z.infer<typeof GithubSnapshotSchema>;

export const ActivitySchema = z.object({
  claudeSessions: z.number(),
  lastSessionAt: z.number().nullable(),
  /** Claude Code sessions touched in the last 7 days (file times only). */
  claudeSessions7d: z.number().optional(),
  /** Cursor agent chats kept for this folder, and when Cursor last had it open. */
  // Defaults keep a HUD talking to a server from before Cursor discovery.
  cursorSessions: z.number().default(0),
  lastCursorAt: z.number().nullable().default(null),
  lastTouchedAt: z.number().nullable(),
  score: z.number(),
  rank: z.number(),
});
export type Activity = z.infer<typeof ActivitySchema>;

export const ProjectSnapshotSchema = z.object({
  id: z.string(),
  name: z.string(),
  tagline: z.string(),
  accent: z.string(),
  stack: z.array(z.string()),
  path: z.string(),
  exists: z.boolean(),
  git: GitSnapshotSchema.nullable(),
  planning: z.array(PlanningSnapshotSchema),
  activity: ActivitySchema,
  hasTests: z.boolean(),
  hasEnvCheck: z.boolean(),
  services: z.array(z.string()),
  source: z.enum(['config', 'cursor']).default('config'),
  /** Facts that put this project ahead of the rest (see blockers.ts); empty when nothing needs the owner. */
  blockers: z.array(z.string()).default([]),
  /** Present when the project is read through GitHub (no checkout on this machine). */
  github: GithubSnapshotSchema.nullable().default(null),
});
export type ProjectSnapshot = z.infer<typeof ProjectSnapshotSchema>;

export const ServiceHealthSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  project: z.string().optional(),
  ok: z.boolean(),
  alertOnDown: z.boolean(),
  httpStatus: z.number().nullable(),
  latencyMs: z.number().nullable(),
  detail: z.string().optional(),
  checkedAt: z.number(),
});
export type ServiceHealth = z.infer<typeof ServiceHealthSchema>;

export const DeadlineSchema = z.object({
  id: z.string(),
  project: z.string(),
  projectName: z.string(),
  label: z.string(),
  date: isoDate,
  approximate: z.boolean(),
  daysLeft: z.number(),
  source: z.string().optional(),
});
export type Deadline = z.infer<typeof DeadlineSchema>;

export const InvestorPositionSchema = z.object({
  symbol: z.string(),
  marketValue: z.number(),
  unrealizedPl: z.number(),
  unrealizedPlPct: z.number(),
  changeTodayPct: z.number(),
});

export const InvestorSnapshotSchema = z.object({
  project: z.string(),
  ok: z.boolean(),
  checkedAt: z.number(),
  /** Why it failed, in words fit to speak. */
  detail: z.string().optional(),
  equity: z.number().nullable(),
  lastEquity: z.number().nullable(),
  cash: z.number().nullable(),
  dayPl: z.number().nullable(),
  dayPlPct: z.number().nullable(),
  startingEquity: z.number(),
  totalPl: z.number().nullable(),
  totalPlPct: z.number().nullable(),
  positions: z.array(InvestorPositionSchema),
});
export type InvestorSnapshot = z.infer<typeof InvestorSnapshotSchema>;

export const SALES_STAGES = ['lead', 'contacted', 'conversation', 'demo', 'pilot', 'paying', 'parked', 'lost'] as const;
const SalesStageSchema = z.enum(SALES_STAGES);
export type SalesStage = z.infer<typeof SalesStageSchema>;

const SalesPlanFirmSchema = z.object({
  id: z.number(),
  firm: z.string(),
  city: z.string(),
  state: z.string(),
  segment: z.string(),
  band: z.enum(['A', 'B', 'C']),
  stage: SalesStageSchema,
  nextStepAt: isoDate.nullable(),
  overdue: z.boolean(),
  url: z.string(),
});

/** AutoInherit's private sales link, version 1 (lib/crm/sales-feed.ts in that repo). */
export const SalesFeedSchema = z.object({
  version: z.literal(1),
  generatedAt: z.string(),
  today: isoDate,
  tz: z.string(),
  member: z.string(),
  killCriterion: z.object({
    deadline: isoDate,
    startDate: isoDate,
    daysLeft: z.number(),
    conversations: z.object({
      total: z.number(), target: z.number(), attorneys: z.number(), advisors: z.number(),
      behindBy: z.number(), neededPerWeek: z.number(), recentPerWeek: z.number(), pace: z.string(),
    }),
    pilot: z.object({
      best: z.number(), target: z.number(),
      firms: z.array(z.object({ name: z.string(), status: z.string(), clientsConnected: z.number(), targetClients: z.number() })),
    }),
    paying: z.object({ count: z.number(), target: z.number(), monthlyUsd: z.number(), firms: z.array(z.string()) }),
  }),
  pipeline: z.record(SalesStageSchema, z.number()),
  touches: z.object({ thisWeek: z.number(), total: z.number() }),
  mine: z.object({
    weekStart: isoDate,
    conversations: z.object({ done: z.number(), target: z.number() }),
    touches: z.object({ done: z.number(), target: z.number() }),
  }),
  inbound: z.object({ newLeads: z.number() }),
  recentMoves: z.array(z.object({ id: z.number(), firm: z.string(), from: SalesStageSchema.nullable(), to: SalesStageSchema, at: z.string(), by: z.string().nullable() })),
  /**
   * The link owner's own Today view (added to v1; older CRMs omit it): who to reach next. Firm
   * names, place and a CRM link only; the people and their numbers stay in the CRM.
   */
  plan: z
    .object({
      date: isoDate,
      outreachPerDay: z.number(),
      touchesToday: z.number(),
      outreach: z.array(SalesPlanFirmSchema),
      due: z.array(SalesPlanFirmSchema),
      dueCount: z.number(),
      drafts: z.number(),
    })
    .optional(),
});
export type SalesFeed = z.infer<typeof SalesFeedSchema>;
export type SalesPlanFirm = z.infer<typeof SalesPlanFirmSchema>;

export const SalesSnapshotSchema = z.object({
  project: z.string(),
  ok: z.boolean(),
  checkedAt: z.number(),
  detail: z.string().optional(),
  feed: SalesFeedSchema.nullable(),
});
export type SalesSnapshot = z.infer<typeof SalesSnapshotSchema>;

export const FeedsSnapshotSchema = z.object({
  /** null: not configured in aios.config.json. */
  investing: InvestorSnapshotSchema.nullable(),
  sales: SalesSnapshotSchema.nullable(),
});
export type FeedsSnapshot = z.infer<typeof FeedsSnapshotSchema>;

export const PortfolioSnapshotSchema = z.object({
  generatedAt: z.number(),
  owner: z.string(),
  callsign: z.string(),
  projects: z.array(ProjectSnapshotSchema),
  services: z.array(ServiceHealthSchema),
  deadlines: z.array(DeadlineSchema),
  feeds: FeedsSnapshotSchema.default({ investing: null, sales: null }),
});
export type PortfolioSnapshot = z.infer<typeof PortfolioSnapshotSchema>;
