import { statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { z } from 'zod';
import { MEMORY_TIERS, memoryOwnedBy, type MemoryHit, type MemoryStore } from '@aios/memory';
import type { PolicyGateway } from '@aios/policies';
import {
  analyzeEnvDrift,
  buildEnvTemplatePatch,
  gitApply,
  gitApplyCheck,
  gitSnapshot,
  gitWorkingDiff,
  isSecretPath,
  readProjectText,
  runCommand,
  tildify,
  type CalendarFeed,
  type CalendarSnapshot,
  type EnvDriftReport,
  type GitSnapshot,
  type InvestorSnapshot,
  type PortfolioService,
  type PortfolioSnapshot,
  type SalesSnapshot,
  type ServiceHealth,
  type WorkingDiff,
} from '@aios/portfolio';
import { type Commitment, type CommitmentStore } from './commitments';
import type { DossierStore } from './dossier-store';
import { DOSSIERS, dossierContext } from './dossiers';
import { gatherInsight, liveVentureState, ventureIds } from './insight';
import { feedOwner, ledgerTable, trendsText, type LedgerStore } from './ledger';
import { killReview } from './selling';
import type { Outbox, OutboxItem } from './outbox';
import { TEAM_KINDS, type TeamMessage } from './team';
import type { TeamOps } from './team-link';
import type { TeamStore } from './team-store';
import { parseTestSummary, type TestSummary } from './test-summary';

export interface ToolDeps {
  portfolio: PortfolioService;
  memory: MemoryStore;
  outbox: Outbox;
  /** Called after memory writes so persisted tiers reach disk. */
  persistMemory: () => void;
  today: () => string;
  /** The founders' channel, when a team is configured. */
  team?: TeamStore;
  /** Board writes (the hosted HQ's board when this Mac is linked). */
  teamOps?: TeamOps;
  /** A hosted server: no checkout, no shell, so no git, env, patch or test tools at all. */
  hosted?: boolean;
  /** The day-by-day record of the numbers (insight tools read it). */
  ledger?: LedgerStore;
  /** Promises and advice already given. */
  commitments?: CommitmentStore;
  /** The owner's calendars (AIOS_CALENDAR_ICS). */
  calendar?: CalendarFeed;
  /** Owner-approved dossier state updates. */
  dossiers?: DossierStore;
}

export interface UntrackedEntry {
  path: string;
  bytes: number | null;
  directory: boolean;
  media: boolean;
  preview?: string;
}

export interface DiffResult {
  git: GitSnapshot;
  diff: WorkingDiff;
  untracked: UntrackedEntry[];
}

export interface EnvPatchResult {
  report: EnvDriftReport;
  item: OutboxItem | null;
  patch: string | null;
  keys: string[];
}

export interface TestRunResult {
  project: string;
  command: string;
  cwd: string;
  exitCode: number | null;
  timedOut: boolean;
  aborted: boolean;
  durationMs: number;
  summary: TestSummary;
  tail: string[];
}

const TEXT_FILE = /\.(?:[cm]?[jt]sx?|json|md|mdx|css|scss|html|py|lua|luau|sh|ya?ml|toml|txt|sql)$/i;
const MEDIA_FILE = /\.(?:png|jpe?g|gif|webp|avif|mp4|mov|webm|pdf|zip|psd|heic|sketch|fig)$/i;

/** Registers every tool AIOS agents may call. Anything not registered here is denied. */
export function registerTools(gateway: PolicyGateway, deps: ToolDeps): void {
  const { portfolio, memory, outbox } = deps;
  const projectId = z.string().refine((id) => Boolean(portfolio.project(id)), { message: 'unknown project' });
  const name = (id: string) => portfolio.project(id)?.name ?? id;
  const allowed = () => portfolio.allowedRoots();

  gateway.register({
    name: 'portfolio.snapshot', title: 'Read portfolio state', tier: 'AUTO', risk: 'low',
    description: 'Git, planning state, activity and service health across every registered project.',
    args: z.object({ force: z.boolean().default(false) }),
    effects: () => ['Reads git and planning files across your projects (read-only)'],
    run: async ({ force }): Promise<PortfolioSnapshot> => portfolio.snapshot(force),
  });

  gateway.register({
    name: 'services.check', title: 'Probe local services', tier: 'AUTO', risk: 'low',
    description: 'GET health endpoints of local services (Ollama, Investor Council, Roblox proxy).',
    args: z.object({}),
    effects: () => ['Sends read-only GET requests to localhost health endpoints'],
    run: async (): Promise<ServiceHealth[]> => portfolio.services(),
  });

  gateway.register({
    name: 'investing.account', title: 'Read the investor account', tier: 'AUTO', risk: 'low',
    description: 'Equity, day and total return, and positions from the Investor Council API. AIOS holds no brokerage keys.',
    args: z.object({ force: z.boolean().default(false) }),
    effects: () => ['Sends read-only GETs to the Investor Council API (account, positions)'],
    run: async ({ force }): Promise<InvestorSnapshot | null> => portfolio.investing(force),
  });

  gateway.register({
    name: 'sales.snapshot', title: 'Read the AutoInherit sales link', tier: 'AUTO', risk: 'low',
    description: "Kill-criterion progress, pipeline, pilots and recent stage moves from AutoInherit's private sales link (counts and firm names only).",
    args: z.object({ force: z.boolean().default(false) }),
    // The link itself is a credential: it is read from the environment here and never appears in args or effects.
    effects: () => ["Reads AutoInherit's private sales link (read-only)"],
    run: async ({ force }): Promise<SalesSnapshot | null> => portfolio.sales(force),
  });

  // Repository tools read a checkout and run git or npm: they exist only where the code is on disk.
  if (!deps.hosted) {
    gateway.register({
      name: 'git.status', title: 'Read git status', tier: 'AUTO', risk: 'low',
      description: 'Branch, uncommitted files and recent commits for one project.',
      args: z.object({ project: projectId }),
      effects: ({ project }) => [`Reads git status in ${name(project)} (no index lock)`],
      run: async ({ project }, ctx): Promise<GitSnapshot> => gitSnapshot(portfolio.root(project), allowed(), ctx.signal),
    });

    gateway.register({
      name: 'git.log', title: 'Read recent commits', tier: 'AUTO', risk: 'low',
      description: 'The latest commits on the checked-out branch: short hash, date, author and subject.',
      args: z.object({ project: projectId, limit: z.number().int().min(1).max(30).default(10) }),
      effects: ({ project }) => [`Reads the commit log in ${name(project)} (no index lock)`],
      run: async ({ project, limit }, ctx) => {
        const result = await runCommand('git', ['--no-optional-locks', 'log', `-${limit}`, '--format=%h%x1f%aI%x1f%an%x1f%s'], { cwd: portfolio.root(project), allowedRoots: allowed(), timeoutMs: 8_000, signal: ctx.signal });
        if (result.code !== 0) throw new Error('git log failed');
        return result.stdout.trim().split('\n').filter(Boolean).map((line) => {
          const [short, date, author, subject] = line.split('\x1f');
          return { short: short ?? '', date: date ?? '', author: author ?? '', subject: subject ?? '' };
        });
      },
    });

    gateway.register({
      name: 'git.diff', title: 'Read working diff', tier: 'AUTO', risk: 'low',
      description: 'Tracked changes against HEAD plus a listing of untracked files.',
      args: z.object({ project: projectId }),
      effects: ({ project }) => [`Reads the uncommitted diff in ${name(project)}`],
      run: async ({ project }, ctx): Promise<DiffResult> => {
        const root = portfolio.root(project);
        const [git, diff] = await Promise.all([gitSnapshot(root, allowed(), ctx.signal), gitWorkingDiff(root, allowed(), 400_000, ctx.signal)]);
        const untracked: UntrackedEntry[] = git.files
          .filter((f) => f.kind === 'untracked')
          .slice(0, 60)
          .map((f) => {
            const directory = f.path.endsWith('/');
            let bytes: number | null = null;
            try {
              bytes = directory ? null : statSync(join(root, f.path)).size;
            } catch {
              bytes = null;
            }
            const entry: UntrackedEntry = { path: f.path, bytes, directory, media: MEDIA_FILE.test(f.path) };
            if (!directory && bytes !== null && bytes < 16_000 && TEXT_FILE.test(f.path) && !isSecretPath(f.path)) {
              const file = readProjectText(root, f.path, 3_000);
              if (file) entry.preview = file.text;
            }
            return entry;
          });
        return { git, diff, untracked };
      },
    });

    gateway.register({
      name: 'env.scan', title: 'Scan env usage', tier: 'AUTO', risk: 'low',
      description: 'Compares environment keys the code reads with the keys its template documents.',
      args: z.object({ project: projectId }),
      effects: ({ project }) => [`Reads source files and the env template in ${name(project)} (never real .env files)`],
      run: async ({ project }): Promise<EnvDriftReport> => {
        const config = portfolio.project(project);
        if (!config?.env) throw new Error(`${name(project)} has no env template configured`);
        return analyzeEnvDrift(portfolio.root(project), config.env.template, config.env.scan);
      },
    });

    gateway.register({
      name: 'env.draft_patch', title: 'Draft env template patch', tier: 'SCOPED', risk: 'low',
      description: 'Writes a patch documenting undocumented env keys into the AIOS outbox (your repo is untouched).',
      args: z.object({ project: projectId }),
      effects: ({ project }) => [`Writes a .patch file into the AIOS outbox for ${name(project)}`, 'Does not modify the project'],
      run: async ({ project }): Promise<EnvPatchResult> => {
        const config = portfolio.project(project);
        if (!config?.env) throw new Error(`${name(project)} has no env template configured`);
        const root = portfolio.root(project);
        const report = analyzeEnvDrift(root, config.env.template, config.env.scan);
        const built = buildEnvTemplatePatch(root, report, { repoRelativeTemplate: config.env.template, date: deps.today() });
        if (!built || !built.patch) return { report, item: null, patch: null, keys: [] };
        const item = outbox.stage({ project, kind: 'patch', title: `Document ${built.keys.length} env keys in ${config.env.template}`, content: built.patch, targets: [config.env.template] });
        return { report, item, patch: built.patch, keys: built.keys };
      },
    });

    gateway.register({
      name: 'patch.check', title: 'Verify patch applies', tier: 'AUTO', risk: 'low',
      description: 'git apply --check: proves a staged patch applies cleanly without touching the working tree.',
      args: z.object({ outboxId: z.string().regex(/^obx_[a-f0-9-]+$/) }),
      effects: () => ['Runs git apply --check (read-only)'],
      run: async ({ outboxId }, ctx) => {
        const item = outbox.get(outboxId);
        if (!item) throw new Error('No such outbox item');
        return gitApplyCheck(portfolio.root(item.project), allowed(), item.file, ctx.signal);
      },
    });

    gateway.register({
      name: 'patch.apply', title: 'Apply patch to repository', tier: 'APPROVAL_REQUIRED', risk: 'medium',
      description: 'git apply: writes a staged patch into the project working tree.',
      args: z.object({ outboxId: z.string().regex(/^obx_[a-f0-9-]+$/) }),
      effects: ({ outboxId }) => {
        const item = outbox.get(outboxId);
        const where = item ? name(item.project) : 'the project';
        const files = item?.targets.length ? item.targets.join(', ') : 'the patched files';
        return [`Writes ${files} in ${where}`, 'Leaves the change uncommitted — nothing is staged or pushed', `Undo with: git checkout -- ${item?.targets[0] ?? '<file>'}`];
      },
      run: async ({ outboxId }, ctx) => {
        const item = outbox.get(outboxId);
        if (!item) throw new Error('No such outbox item');
        if (item.applied) throw new Error('This patch was already applied');
        const result = await gitApply(portfolio.root(item.project), allowed(), item.file, ctx.signal);
        if (result.ok) outbox.markApplied(item.id);
        return { ...result, project: item.project, targets: item.targets };
      },
    });

    gateway.register({
      name: 'tests.run', title: 'Run project test suite', tier: 'APPROVAL_REQUIRED', risk: 'medium',
      description: "Runs the project's configured npm test script. Executes project code, so it needs authorization.",
      args: z.object({ project: projectId }),
      effects: ({ project }) => {
        const config = portfolio.project(project);
        const cwd = config?.tests ? tildify(join(portfolio.root(project), config.tests.cwd)) : '';
        return [
          `Runs npm run ${config?.tests?.script ?? '?'} in ${cwd}`,
          `Executes ${name(project)}'s own ${config?.tests?.label?.toLowerCase() ?? 'test code'} on this Mac with your user's permissions`,
          'Stops after 3 minutes; output streams to the HUD; no files are staged or committed',
        ];
      },
      run: async ({ project }, ctx): Promise<TestRunResult> => {
        const config = portfolio.project(project);
        if (!config?.tests) throw new Error(`${name(project)} has no test script configured`);
        const cwd = join(portfolio.root(project), config.tests.cwd);
        const tail: string[] = [];
        const result = await runCommand('npm', ['run', '--silent', config.tests.script], {
          cwd,
          allowedRoots: allowed(),
          timeoutMs: 180_000,
          maxBytes: 2_000_000,
          signal: ctx.signal,
          onLine: (line) => {
            if (!line.trim()) return;
            tail.push(line);
            if (tail.length > 400) tail.shift();
            ctx.log(line);
          },
        });
        return {
          project, command: `npm run ${config.tests.script}`, cwd: tildify(cwd), exitCode: result.code, timedOut: result.timedOut, aborted: result.aborted,
          durationMs: result.durationMs, summary: parseTestSummary(`${result.stdout}\n${result.stderr}`, result.code), tail: tail.slice(-60),
        };
      },
    });
  }

  const nameOf = (id: string) => portfolio.project(id)?.name ?? portfolio.config.team?.members.find((m) => m.id === id)?.name ?? id;
  const owner = z.string().max(40).nullable().default(null);
  const insightDeps = () => ({
    config: portfolio.config,
    ...(deps.ledger ? { ledger: deps.ledger } : {}),
    ...(deps.commitments ? { commitments: deps.commitments } : {}),
    ...(deps.calendar ? { calendar: deps.calendar } : {}),
    ...(deps.team ? { team: deps.team } : {}),
  });

  gateway.register({
    name: 'insight.trends', title: 'Read the ledger and trends', tier: 'AUTO', risk: 'low',
    description: 'Day-by-day numbers AIOS has recorded (conversations, outreach, commits, Claude sessions, meetings) and what changed.',
    args: z.object({ owner, days: z.number().int().min(1).max(90).default(14) }),
    effects: () => ['Reads the AIOS ledger and the live portfolio (read-only)'],
    run: async ({ owner: who, days }) => {
      const snapshot = await portfolio.snapshot();
      const insight = await gatherInsight(insightDeps(), snapshot, { owner: who });
      const venture = insight.venture;
      return {
        text: trendsText(insight.trends, nameOf),
        table: venture && deps.ledger ? ledgerTable(deps.ledger.list(), venture, days) : '',
        days: insight.trends.days,
      };
    },
  });

  gateway.register({
    name: 'sales.killReview', title: 'Draft the kill-criterion review', tier: 'AUTO', risk: 'low',
    description: 'The kill-criterion review as it would read today: the founders\' rule applied to the CRM numbers and the ledger.',
    args: z.object({}),
    effects: () => ['Reads the sales link and the AIOS ledger (read-only)'],
    run: async () => {
      const snapshot = await portfolio.snapshot();
      const feed = snapshot.feeds.sales?.ok ? snapshot.feeds.sales.feed : null;
      if (!feed) return { report: '', reportPublic: '', verdict: null, daysLeft: null };
      const venture = ventureIds(portfolio.config, snapshot)[0] ?? null;
      const members = portfolio.config.team?.members ?? [];
      const own = feedOwner(feed, members);
      const partner = members.find((m) => m.id !== own?.id)?.name ?? null;
      const rows = deps.ledger?.list() ?? [];
      const name = venture ? nameOf(venture) : 'The venture';
      const review = killReview(feed, rows, name, venture, partner);
      // The same review with pilot firms unnamed, for answers a cloud model writes.
      const anonymous = { ...feed, killCriterion: { ...feed.killCriterion, pilot: { ...feed.killCriterion.pilot, firms: feed.killCriterion.pilot.firms.map((f) => ({ ...f, name: 'a pilot firm' })) } } };
      return { report: review.report, reportPublic: killReview(anonymous, rows, name, venture, partner).report, verdict: review.verdict, daysLeft: feed.killCriterion.daysLeft };
    },
  });

  gateway.register({
    name: 'insight.venture', title: 'Read the venture profile', tier: 'AUTO', risk: 'low',
    description: 'The dossier (with any approved state update) and the live state computed from git, planning, the CRM link and the ledger.',
    args: z.object({ owner, project: projectId.optional() }),
    effects: () => ['Reads dossiers, git, planning files and the AIOS ledger (read-only)'],
    run: async ({ owner: who, project }) => {
      const snapshot = await portfolio.snapshot();
      const insight = await gatherInsight(insightDeps(), snapshot, { owner: who });
      const id = project ?? ventureIds(portfolio.config, snapshot)[0];
      const active = portfolio.projects.map((p) => p.id);
      return {
        live: id ? liveVentureState(insight, id, nameOf) : '',
        dossier: dossierContext({ focus: id ? [id] : [], budgetChars: 9_000, active, ...(deps.dossiers ? { overrides: deps.dossiers.all() } : {}) }),
        hasDossier: Boolean(id && DOSSIERS.some((d) => d.id === id)),
      };
    },
  });

  if (deps.commitments) {
    const store = deps.commitments;
    gateway.register({
      name: 'commitments.list', title: 'Read commitments', tier: 'AUTO', risk: 'low',
      description: "A founder's promises (with due dates) and the advice J.A.R.V.I.S. has already given.",
      args: z.object({ owner, status: z.enum(['open', 'done', 'dropped', 'stale', 'any']).default('open') }),
      effects: () => ['Reads AIOS commitments (read-only)'],
      run: async ({ owner: who, status }): Promise<Commitment[]> => {
        store.expire();
        return store.list({ owner: who, status });
      },
    });

    gateway.register({
      name: 'commitments.write', title: 'Update commitments', tier: 'SCOPED', risk: 'low',
      description: 'Files a promise, or marks one done or dropped (AIOS state only).',
      args: z.discriminatedUnion('action', [
        z.object({ action: z.literal('promise'), owner, text: z.string().min(2).max(300), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null), source: z.string().max(20).default('text') }),
        z.object({ action: z.enum(['done', 'dropped']), owner, id: z.string().regex(/^(?:cmt|adv)_[a-f0-9-]+$/) }),
      ]),
      effects: (args) => [args.action === 'promise' ? 'Adds a promise to your AIOS commitments' : `Marks a commitment ${args.action}`, 'Your projects are untouched'],
      run: async (args) => {
        if (args.action === 'promise') return store.promise({ text: args.text, due: args.due, owner: args.owner, source: args.source });
        const item = store.get(args.id);
        if (!item || (item.owner !== null && args.owner !== null && item.owner !== args.owner)) throw new Error('No such commitment of yours');
        return { item: store.close(args.id, args.action), restated: false };
      },
    });
  }

  if (deps.calendar?.configured) {
    const calendar = deps.calendar;
    gateway.register({
      name: 'calendar.read', title: 'Read the calendar', tier: 'AUTO', risk: 'low',
      description: "Meetings from the owner's iCal feeds: times, titles and how many outsiders are invited (no e-mail addresses).",
      args: z.object({ daysBack: z.number().int().min(0).max(14).default(7), daysAhead: z.number().int().min(0).max(30).default(7), force: z.boolean().default(false) }),
      effects: () => ["Reads your calendar's private iCal address (read-only)"],
      run: async ({ daysBack, daysAhead, force }): Promise<CalendarSnapshot> => {
        const snap = await calendar.snapshot(force);
        const now = Date.now();
        return { ...snap, events: snap.events.filter((e) => e.start >= now - daysBack * 86_400_000 && e.start <= now + daysAhead * 86_400_000) };
      },
    });
  }

  const google = deps.calendar?.google;
  if (google) {
    const feed = deps.calendar;
    const ownerId = google.client.config.owner ?? portfolio.config.team?.local ?? null;
    const memberName = (id: string | null) => (id ? portfolio.config.team?.members.find((m) => m.id === id)?.name ?? id : 'the owner');
    const clock = (hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number);
      return new Date(2000, 0, 1, h ?? 0, m ?? 0).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    };
    const when = (date: string, start: string | null, end: string | null) => {
      const [y, mo, d] = date.split('-').map(Number);
      const day = new Date(y ?? 1970, (mo ?? 1) - 1, d ?? 1).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      if (!start) return `${day}, all day`;
      const [h, m] = start.split(':').map(Number);
      const finish = end ?? `${String(((h ?? 0) + 1) % 24).padStart(2, '0')}:${String(m ?? 0).padStart(2, '0')}`;
      return `${day}, ${clock(start)}–${clock(finish)}`;
    };
    const hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
    gateway.register({
      name: 'calendar.add', title: 'Add a calendar event', tier: 'APPROVAL_REQUIRED', risk: 'low',
      description: "Adds an event to the connected founder's personal Google Calendar or to the shared calendar both founders see. No invitations are sent.",
      args: z.object({
        calendar: z.enum(['personal', 'shared']),
        title: z.string().min(1).max(200),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        start: hhmm.nullable(),
        end: hhmm.nullable().default(null),
        by: z.string().max(40).nullable().default(null),
      }),
      effects: ({ calendar, title, date, start, end }) => {
        const shared = google.client.config.shared;
        const where = calendar === 'personal'
          ? `${memberName(ownerId)}'s personal Google Calendar${google.client.config.account ? ` (${google.client.config.account})` : ''}`
          : `the shared “${shared?.name ?? 'team'}” calendar${shared?.sharedWith.length ? `, which ${shared.sharedWith.join(' and ')} also see${shared.sharedWith.length === 1 ? 's' : ''}` : ''}`;
        return [`Adds “${title}” to ${where}: ${when(date, start, end)}`, 'Sends no invitations; delete it in Google Calendar to undo'];
      },
      run: async ({ calendar, title, date, start, end, by }) => {
        // Only the founder who connected Google may write to their personal calendar.
        if (calendar === 'personal' && ownerId && by && by !== ownerId) throw new Error(`Only ${memberName(ownerId)}'s personal calendar is connected`);
        const target = google.calendars.find((c) => c.label === calendar);
        if (!target) throw new Error(calendar === 'shared' ? 'No shared calendar is connected yet' : 'The personal calendar is not connected');
        const created = await google.client.insert(target.id, { title, date, start, end, timeZone: google.client.timeZone(target.id) });
        feed?.invalidate();
        return { ...created, calendar, title, date, start, end };
      },
    });
  }

  if (deps.dossiers) {
    const dossiers = deps.dossiers;
    gateway.register({
      name: 'dossier.update', title: 'Update a venture dossier', tier: 'APPROVAL_REQUIRED', risk: 'low',
      description: "Replaces the State paragraph J.A.R.V.I.S. reasons from with a draft built from live data. The model's own facts change, so the owner approves it.",
      args: z.object({ project: projectId, state: z.string().min(20).max(1_600), by: z.string().max(40).nullable().default(null) }),
      effects: ({ project }) => [
        `Replaces the State paragraph of the ${name(project)} dossier that every answer reasons from (AIOS state only)`,
        'The hand-written dossier stays untouched in dossiers.ts; delete .aios/dossier-overrides.json to undo',
      ],
      run: async ({ project, state, by }) => dossiers.set(project, state, by),
    });
  }

  gateway.register({
    name: 'memory.search', title: 'Hybrid memory retrieval', tier: 'AUTO', risk: 'low',
    description: 'BM25 keyword + vector retrieval (neural when the local embedder answers) fused with reciprocal rank fusion.',
    args: z.object({
      query: z.string().min(1).max(400),
      actor: z.string().max(40).optional(),
      tiers: z.array(z.enum(MEMORY_TIERS)).optional(),
      project: projectId.optional(),
      limit: z.number().int().min(1).max(20).default(6),
    }),
    effects: () => ['Reads AIOS memory (read-only)'],
    // Archived ventures stay in the store for history but never come back in an answer.
    run: async ({ query, tiers, project, limit, actor }): Promise<MemoryHit[]> => {
      const active = new Set(portfolio.projects.map((p) => p.id));
      const hits = await memory.searchAsync(query, { actor: actor ?? null, limit: limit * 2, ...(tiers ? { tiers } : {}), ...(project ? { project } : {}) });
      return hits.filter((hit) => !hit.record.project || active.has(hit.record.project)).slice(0, limit);
    },
  });

  gateway.register({
    name: 'memory.write', title: 'Write memory', tier: 'SCOPED', risk: 'low',
    description: 'Stores a note in AIOS memory (reversible; AIOS state only).',
    args: z.object({
      text: z.string().min(1).max(2000),
      tier: z.enum(['episodic', 'semantic']),
      project: projectId.optional(),
      title: z.string().max(160).optional(),
      tags: z.array(z.string().max(40)).max(12).default([]),
      /** The owner's own words a learned note came from. */
      quote: z.string().min(1).max(400).optional(),
    }),
    effects: ({ tier }) => [`Adds a ${tier} memory to AIOS (your projects are untouched)`],
    run: async ({ text, tier, project, title, tags, quote }) => {
      const record = memory.upsert({
        id: `${tier === 'semantic' ? 'note' : 'epi'}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        tier, text, tags: tier === 'semantic' ? [...tags, 'user-note'] : tags, createdAt: Date.now(),
        ...(project ? { project } : {}), ...(title ? { title } : {}), ...(quote ? { source: { path: 'conversation', quote } } : {}),
      });
      deps.persistMemory();
      return record;
    },
  });

  gateway.register({
    name: 'memory.prune', title: 'Clean up memory', tier: 'SCOPED', risk: 'low',
    description: "Removes one founder's old conversation turns and old episode echoes (briefs and statuses whose numbers are stale). Notes, curated facts, documents and decisions stay.",
    args: z.object({ actor: z.string().max(40).optional(), workingDays: z.number().int().min(1).max(90).default(7), episodicDays: z.number().int().min(7).max(365).default(30) }),
    effects: ({ workingDays, episodicDays }) => [`Deletes conversation turns older than ${workingDays} days and episode logs older than ${episodicDays} days (decisions kept)`, 'Your projects are untouched'],
    run: async ({ actor, workingDays, episodicDays }) => {
      const now = Date.now();
      const mine = (r: { tags: string[] }) => (actor ? r.tags.includes(`actor:${actor}`) : !r.tags.some((t) => t.startsWith('actor:')));
      const working = memory.list({ tier: 'working' }).filter((r) => mine(r) && now - r.createdAt > workingDays * 86_400_000);
      const episodic = memory.list({ tier: 'episodic' }).filter((r) => mine(r) && !r.tags.includes('decision') && now - r.createdAt > episodicDays * 86_400_000);
      for (const record of [...working, ...episodic]) memory.remove(record.id);
      if (working.length || episodic.length) deps.persistMemory();
      return { working: working.length, episodic: episodic.length };
    },
  });

  gateway.register({
    name: 'memory.forget', title: 'Forget a note', tier: 'SCOPED', risk: 'low',
    description: 'Removes a note the owner taught AIOS (remembered or learned). Curated facts and documents are not removable.',
    args: z.object({ id: z.string().min(1).max(120), actor: z.string().max(40).optional() }),
    effects: () => ['Deletes one note from AIOS memory (your projects are untouched)'],
    run: async ({ id, actor }) => {
      const record = memory.get(id);
      if (!record || record.tier !== 'semantic' || !record.tags.includes('user-note') || !memoryOwnedBy(record, actor ?? null)) throw new Error('Only notes you taught me can be forgotten');
      memory.remove(id);
      deps.persistMemory();
      return record;
    },
  });

  const team = deps.team;
  if (!team) return;
  const memberId = z.string().refine((id) => Boolean(team.member(id)), { message: 'unknown team member' });
  const who = (id: string) => team.member(id)?.name ?? id;

  gateway.register({
    name: 'team.post', title: "Post to the founders' channel", tier: 'SCOPED', risk: 'low',
    description: 'Leaves a note, an ask or a decision on the board both founders share.',
    args: z.object({
      from: memberId,
      kind: z.enum(TEAM_KINDS),
      text: z.string().min(1).max(2000),
      to: memberId.optional(),
      replyTo: z.string().min(1).max(64).optional(),
      via: z.enum(['voice', 'text', 'board', 'mac']).default('text'),
    }),
    effects: ({ from, to, kind }) => [`Posts ${kind === 'ask' ? 'an ask' : `a ${kind}`} from ${who(from)}${to ? ` to ${who(to)}` : ' to the team'} (AIOS state only)`],
    run: async ({ from, kind, text, to, replyTo, via }): Promise<TeamMessage> => (deps.teamOps ? deps.teamOps.post({ from, kind, text, to, replyTo, via }) : team.post({ from, kind, text, to, replyTo, via })),
  });

  gateway.register({
    name: 'team.read', title: "Read the founders' channel", tier: 'AUTO', risk: 'low',
    description: 'The latest messages, and what is unread or waiting for one founder.',
    args: z.object({ member: memberId, markRead: z.boolean().default(false) }),
    effects: ({ member }) => [`Reads the channel for ${who(member)}`],
    run: async ({ member, markRead }) => {
      const messages = team.list();
      const lastRead = team.lastRead(member);
      if (markRead) await (deps.teamOps?.markRead(member, messages.at(-1)?.at ?? Date.now()) ?? team.markRead(member));
      return { messages, lastRead, online: team.online() };
    },
  });
}

/** Repo-relative display path for a file under a project root. */
export function displayPath(root: string, abs: string): string {
  return relative(root, abs) || abs;
}
