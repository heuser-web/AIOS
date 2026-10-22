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
  type EnvDriftReport,
  type GitSnapshot,
  type InvestorSnapshot,
  type PortfolioService,
  type PortfolioSnapshot,
  type SalesSnapshot,
  type ServiceHealth,
  type WorkingDiff,
} from '@aios/portfolio';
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
    name: 'sales.snapshot', title: 'Read the LifeSwitch sales link', tier: 'AUTO', risk: 'low',
    description: "Kill-criterion progress, pipeline, pilots and recent stage moves from LifeSwitch's private sales link (counts and firm names only).",
    args: z.object({ force: z.boolean().default(false) }),
    // The link itself is a credential: it is read from the environment here and never appears in args or effects.
    effects: () => ["Reads LifeSwitch's private sales link (read-only)"],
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
