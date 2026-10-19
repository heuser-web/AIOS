import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { chunkMarkdown, MemoryStore } from '@aios/memory';
import { AuditLog, KillSwitch, PolicyGateway, SessionBudget } from '@aios/policies';
import { expandHome, FeedService, isSecretPath, listCursorWorkspaces, loadConfig, localDate, localStamp, PortfolioService, readProjectText, withDiscoveredProjects, type AiosConfig } from '@aios/portfolio';
import { spokenLabel } from './context';
import { feedRoutines } from './feed-routines';
import { OllamaEmbedder } from './llm/ollama';
import { Orchestrator } from './orchestrator';
import { Outbox } from './outbox';
import { RoutineScheduler, type RoutineDefinition } from './routines';
import { ModelRouter, type EnvLike } from './router';
import { SEED_MEMORIES } from './seed-memories';
import type { SystemStatus } from './status';
import { registerTools } from './tools';

export interface RuntimeOptions {
  repoRoot: string;
  env?: EnvLike;
  /** Where memory, the audit log and the outbox live (default: <repo>/.aios). Tests use a temp dir. */
  dataDir?: string;
}

export interface AiosRuntime {
  bootId: string;
  startedAt: number;
  repoRoot: string;
  dataDir: string;
  config: AiosConfig;
  portfolio: PortfolioService;
  memory: MemoryStore;
  gateway: PolicyGateway;
  router: ModelRouter;
  budget: SessionBudget;
  outbox: Outbox;
  orchestrator: Orchestrator;
  scheduler: RoutineScheduler;
  seeds: { total: number; verified: number };
  archival: { documents: number; chunks: number };
  verifySeeds: () => { total: number; verified: number };
  status: () => Promise<SystemStatus>;
}

const SEED_DATE = Date.parse('2026-10-17T00:00:00Z');

function resolveSeedPath(config: AiosConfig, path: string, project?: string): string | null {
  if (path.startsWith('~') || isAbsolute(path)) return expandHome(path);
  const owner = project ? config.projects.find((p) => p.id === project) : undefined;
  return owner ? join(expandHome(owner.path), path) : null;
}

/** Seeds curated facts and re-checks each one against the line it was learned from. */
function seedMemories(memory: MemoryStore, config: AiosConfig): { total: number; verified: number } {
  let verified = 0;
  for (const seed of SEED_MEMORIES) {
    const abs = resolveSeedPath(config, seed.source.path, seed.project);
    let isVerified = false;
    let line: number | undefined;
    if (abs && !isSecretPath(abs) && existsSync(abs)) {
      try {
        const text = readFileSync(abs, 'utf8');
        const index = text.indexOf(seed.source.quote);
        if (index >= 0) {
          isVerified = true;
          line = text.slice(0, index).split('\n').length;
        }
      } catch {
        isVerified = false;
      }
    }
    if (isVerified) verified += 1;
    memory.upsert({
      id: `seed:${seed.id}`,
      tier: seed.tier,
      title: seed.title,
      text: seed.text,
      tags: seed.tags,
      createdAt: SEED_DATE,
      verified: isVerified,
      source: { path: abs ?? seed.source.path, quote: seed.source.quote, ...(line ? { line } : {}) },
      ...(seed.project ? { project: seed.project } : {}),
    });
  }
  return { total: SEED_MEMORIES.length, verified };
}

/** Archival tier: every configured doc, chunked with exact line spans for citations. */
function ingestArchival(memory: MemoryStore, portfolio: PortfolioService): { documents: number; chunks: number } {
  let documents = 0;
  let chunks = 0;
  for (const project of portfolio.projects) {
    const root = portfolio.root(project);
    if (!existsSync(root)) continue;
    for (const rel of project.docs) {
      const file = readProjectText(root, rel, 400_000);
      if (!file) continue;
      documents += 1;
      for (const chunk of chunkMarkdown(file.text, 900)) {
        memory.upsert({
          id: `arc:${project.id}:${rel}:${chunk.startLine}`,
          tier: 'archival',
          title: `${project.name} · ${rel}${chunk.heading ? ` · ${chunk.heading}` : ''}`.slice(0, 200),
          text: chunk.text.slice(0, 6000),
          project: project.id,
          tags: ['doc'],
          createdAt: Math.round(file.mtimeMs),
          source: { path: file.path, line: chunk.startLine, endLine: chunk.endLine },
        });
        chunks += 1;
      }
    }
  }
  return { documents, chunks };
}

const DEADLINE_MARKS = new Set([14, 7, 3, 2, 1, 0]);
const NUMBER_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen'];

export function createRuntime(options: RuntimeOptions): AiosRuntime {
  const env: EnvLike = options.env ?? process.env;
  const repoRoot = options.repoRoot;
  const dataDir = options.dataDir ?? join(repoRoot, '.aios');
  mkdirSync(dataDir, { recursive: true });
  const configured = loadConfig(repoRoot);
  // Folders opened in Cursor join the configured projects (read once per boot; restart to pick up new ones).
  const config = withDiscoveredProjects(configured, { workspaces: configured.discovery.cursor ? listCursorWorkspaces() : [] });
  const portfolio = new PortfolioService(config, { feeds: new FeedService(config, env) });
  const ollamaHost = (env.OLLAMA_HOST ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
  // Retrieval by meaning through a small local embedding model; "off" keeps the in-process retrievers only.
  const embedModel = (env.AIOS_EMBED_MODEL ?? '').trim() || 'embeddinggemma:300m';
  const memory = new MemoryStore({
    filePath: join(dataDir, 'memory.json'),
    persist: (record) => record.tier === 'episodic' || (record.tier === 'semantic' && record.tags.includes('user-note')),
    ...(embedModel === 'off' ? {} : { semantic: new OllamaEmbedder(ollamaHost, embedModel), semanticCachePath: join(dataDir, 'embeddings.json') }),
  });
  memory.load();
  const seeds = seedMemories(memory, config);
  const archival = ingestArchival(memory, portfolio);
  void memory.warmSemantic();
  const killSwitch = new KillSwitch();
  const gateway = new PolicyGateway({ killSwitch, audit: new AuditLog(join(dataDir, 'audit.jsonl')) });
  const outbox = new Outbox(join(dataDir, 'outbox'));
  const persistMemory = () => {
    try {
      memory.save();
    } catch {
      // memory stays in RAM; next save retries
    }
  };
  registerTools(gateway, { portfolio, memory, outbox, persistMemory, today: () => localDate() });
  const capUsd = Number(env.AIOS_SESSION_BUDGET_USD ?? '0.5');
  const budget = new SessionBudget(Number.isFinite(capUsd) && capUsd >= 0 ? capUsd : 0.5);
  const router = new ModelRouter({ ollamaHost, env, budget });
  const orchestrator = new Orchestrator({ config, portfolio, memory, gateway, router, outbox, persistMemory });
  let seedState = seeds;

  const previousServices = new Map<string, boolean>();
  const lastCommits = new Map<string, string>();
  const callsign = config.callsign;
  const routines: RoutineDefinition[] = [
    {
      id: 'service-watch', title: 'Service watch', lobe: 'operations', intervalMs: 30_000, initialDelayMs: 1_500,
      description: 'Health-checks Ollama, the Investor Council API and the Roblox proxy every 30 s.',
      run: async () => {
        const list = await portfolio.services();
        const interrupts = [];
        for (const s of list) {
          const before = previousServices.get(s.id);
          previousServices.set(s.id, s.ok);
          if (!s.alertOnDown) continue;
          if (before === undefined && !s.ok) interrupts.push({ key: `svc-boot-down-${s.id}-${localStamp().slice(0, 13)}`, text: `Heads up, ${callsign}: ${s.name} isn't answering.`, severity: 'warn' as const, lobe: 'operations' as const });
          if (before === true && !s.ok) interrupts.push({ key: `svc-down-${s.id}-${Date.now()}`, text: `Pardon the interruption, ${callsign}: ${s.name} just stopped answering.`, severity: 'warn' as const, lobe: 'operations' as const });
          if (before === false && s.ok) interrupts.push({ key: `svc-up-${s.id}-${Date.now()}`, text: `${s.name} is answering again.`, severity: 'info' as const, lobe: 'operations' as const });
        }
        const watched = list.filter((s) => s.alertOnDown);
        const up = watched.filter((s) => s.ok).length;
        return { status: up === watched.length ? 'ok' : 'warn', summary: `${up}/${watched.length} watched services answering`, interrupts };
      },
    },
    {
      id: 'repo-watch', title: 'Repository watch', lobe: 'coding', intervalMs: 120_000, initialDelayMs: 6_000,
      description: 'Re-reads git state across every project every 2 minutes and announces new commits.',
      run: async () => {
        const snapshot = await portfolio.snapshot(true);
        const interrupts = [];
        for (const p of snapshot.projects) {
          const commit = p.git?.lastCommit;
          if (!commit) continue;
          const before = lastCommits.get(p.id);
          lastCommits.set(p.id, commit.hash);
          if (before && before !== commit.hash) interrupts.push({ key: `commit-${commit.hash}`, text: `New commit in ${p.name}: “${commit.subject.slice(0, 80)}”.`, severity: 'info' as const, lobe: 'coding' as const });
        }
        const dirty = snapshot.projects.reduce((sum, p) => sum + (p.git?.dirty ?? 0), 0);
        const repos = snapshot.projects.filter((p) => p.git).length;
        return { status: 'ok', summary: `${repos} repos scanned · ${dirty} uncommitted entries`, interrupts };
      },
    },
    {
      id: 'deadline-watch', title: 'Deadline watch', lobe: 'orchestrator', intervalMs: 30 * 60_000, initialDelayMs: 12_000,
      description: 'Reads GSD key dates and speaks up at 14, 7, 3, 2, 1 and 0 days.',
      run: async () => {
        const snapshot = await portfolio.snapshot();
        const today = localDate();
        const upcoming = snapshot.deadlines.filter((d) => d.daysLeft >= 0);
        const interrupts = upcoming
          .filter((d) => DEADLINE_MARKS.has(d.daysLeft))
          .map((d) => ({
            key: `deadline-${d.id}-${today}`,
            text: d.daysLeft === 0
              ? `${callsign}, the ${spokenLabel(d.label)} for ${d.projectName} is today.`
              : `${NUMBER_WORDS[d.daysLeft] ?? d.daysLeft} day${d.daysLeft === 1 ? '' : 's'} to the ${spokenLabel(d.label)} for ${d.projectName}, ${callsign}.`,
            severity: d.daysLeft <= 2 ? ('warn' as const) : ('info' as const),
            lobe: 'orchestrator' as const,
          }));
        const next = upcoming[0];
        return { status: 'ok', summary: next ? `${upcoming.length} upcoming · next: ${next.label} in ${next.daysLeft}d` : 'No dated milestones', interrupts };
      },
    },
    {
      id: 'approval-watch', title: 'Approval watch', lobe: 'operations', intervalMs: 15_000, initialDelayMs: 4_000,
      description: 'Keeps every HUD in sync with pending approvals and reminds you after a minute.',
      run: async () => {
        const pending = orchestrator.pendingApprovals();
        scheduler.broadcast({ type: 'approvals', pending });
        const stale = orchestrator.takeStaleApprovals(60_000);
        return {
          status: pending.length ? 'warn' : 'ok',
          summary: pending.length ? `${pending.length} awaiting authorization` : 'No pending approvals',
          interrupts: stale.map((s) => ({ key: `remind-${s.card.id}`, text: `Still holding for your authorization on ${s.label}, ${callsign}.`, severity: 'warn' as const, lobe: 'operations' as const })),
        };
      },
    },
    {
      id: 'memory-verify', title: 'Memory verification', lobe: 'memory', intervalMs: 6 * 60 * 60_000, initialDelayMs: 25_000,
      description: 'Re-checks every curated memory against the source line it came from.',
      run: async () => {
        seedState = seedMemories(memory, config);
        const stale = seedState.total - seedState.verified;
        return { status: stale ? 'warn' : 'ok', summary: `${seedState.verified}/${seedState.total} seed memories verified against source`, interrupts: [] };
      },
    },
    ...feedRoutines({ portfolio, callsign }),
  ];
  const scheduler = new RoutineScheduler(routines, killSwitch, join(dataDir, 'announced.json'));
  const bootId = randomUUID().slice(0, 8);
  const startedAt = Date.now();

  const runtime: AiosRuntime = {
    bootId, startedAt, repoRoot, dataDir, config, portfolio, memory, gateway, router, budget, outbox, orchestrator, scheduler,
    get seeds() {
      return seedState;
    },
    archival,
    verifySeeds: () => {
      seedState = seedMemories(memory, config);
      return seedState;
    },
    status: async () => ({
      bootId,
      startedAt,
      owner: config.owner,
      callsign: config.callsign,
      killSwitch: killSwitch.snapshot(),
      router: await router.status(),
      memory: { counts: memory.counts(), embedder: memory.embedderId, seeds: seedState, archival },
      approvals: orchestrator.pendingApprovals(),
      activeRun: orchestrator.activeRun(),
      routines: scheduler.list(),
      tools: gateway.list(),
      audit: gateway.audit.tail(40).map((entry) => ({ ...entry })),
      outbox: outbox.list(12).map(({ id, project, title, createdAt, applied, targets }) => ({ id, project, title, createdAt, applied, targets })),
    }),
  };
  return runtime;
}

/** True when a path exists and is a directory (used by health checks). */
export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
