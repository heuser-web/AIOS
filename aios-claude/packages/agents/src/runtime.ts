import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { chunkMarkdown, MemoryStore } from '@aios/memory';
import { AuditLog, KillSwitch, PolicyGateway, SessionBudget } from '@aios/policies';
import { CalendarFeed, calendarSources, GoogleCalendar, loadGoogleCalendarConfig, expandHome, FeedService, GithubMirror, isSecretPath, listCursorWorkspaces, loadConfig, localDate, localStamp, PortfolioService, withDiscoveredProjects, type AiosConfig, type TeamMember } from '@aios/portfolio';
import { CommitmentStore } from './commitments';
import { DossierStore } from './dossier-store';
import { insightRoutines, parseDigestHour } from './insight-routines';
import { LedgerStore } from './ledger';
import { notifierFromEnv, teamNotifierFromEnv, type Notifier } from './notify';
import { parseCheckHour, sellingRoutines } from './selling-routines';
import { spokenLabel } from './context';
import { feedRoutines } from './feed-routines';
import { OllamaEmbedder } from './llm/ollama';
import { Orchestrator } from './orchestrator';
import { Outbox } from './outbox';
import { ProfileStore } from './profile-store';
import { RoutineScheduler, type RoutineDefinition } from './routines';
import { ModelRouter, type EnvLike } from './router';
import { SEED_MEMORIES } from './seed-memories';
import type { SystemStatus } from './status';
import { localTeamOps, TeamLink, type TeamOps } from './team-link';
import { TeamStore } from './team-store';
import { registerTools } from './tools';

export interface RuntimeOptions {
  repoRoot: string;
  env?: EnvLike;
  /** Where memory, the audit log and the outbox live (default: <repo>/.aios). Tests use a temp dir. */
  dataDir?: string;
  /**
   * A server both founders sign in to (AIOS_HOSTED=1): no checkout and no shell, so no git,
   * env, patch or test tools; projects are read through GitHub; loopback services are skipped.
   */
  hosted?: boolean;
  /** GitHub reads, injectable for tests. */
  fetchImpl?: typeof fetch;
  /** Hosted collaboration writes are committed by the authoritative database before acknowledgment. */
  teamOpsFactory?: (store: TeamStore) => TeamOps;
  durability?: () => boolean;
}

export interface AiosRuntime {
  bootId: string;
  startedAt: number;
  repoRoot: string;
  dataDir: string;
  config: AiosConfig;
  portfolio: PortfolioService;
  memory: MemoryStore;
  profiles: ProfileStore;
  gateway: PolicyGateway;
  router: ModelRouter;
  budget: SessionBudget;
  outbox: Outbox;
  /** The local owner's orchestrator (the team's `local` member on a Mac; nobody in particular when hosted). */
  orchestrator: Orchestrator;
  /** Each founder gets their own: one person's long run never makes the other wait, and conversations stay apart. */
  orchestratorFor: (memberId?: string | null) => Orchestrator;
  /** Approval cards waiting across every founder's orchestrator. */
  pendingApprovals: () => ReturnType<Orchestrator['pendingApprovals']>;
  team: TeamStore | null;
  /** Board writes: the local store, or the hosted HQ when linked. */
  teamOps: TeamOps | null;
  /** This Mac's link to the hosted HQ, when AIOS_HQ_URL and AIOS_HQ_CODE are set. */
  link: TeamLink | null;
  hosted: boolean;
  /** Resolves when the first GitHub read (if any) has been folded into memory. */
  ready: Promise<void>;
  scheduler: RoutineScheduler;
  /** The day-by-day record of the numbers. */
  ledger: LedgerStore;
  /** Promises and advice already given. */
  commitments: CommitmentStore;
  /** Owner-approved dossier state updates. */
  dossiers: DossierStore;
  /** The owner's calendars (empty when AIOS_CALENDAR_ICS is unset). */
  calendar: CalendarFeed;
  /** Push channels for when no HUD is open. */
  notifier: Notifier;
  seeds: { total: number; verified: number };
  archival: { documents: number; chunks: number };
  verifySeeds: () => { total: number; verified: number };
  status: (memberId?: string | null) => Promise<SystemStatus>;
}

const SEED_DATE = Date.parse('2026-10-17T00:00:00Z');

/** A seed's source text: a global file on this Mac, or a project file (on disk, else through the GitHub mirror). */
function readSeedSource(portfolio: PortfolioService, path: string, project?: string): { text: string; path: string } | null {
  if (path.startsWith('~') || isAbsolute(path)) {
    const abs = expandHome(path);
    if (isSecretPath(abs) || !existsSync(abs)) return null;
    try {
      return { text: readFileSync(abs, 'utf8'), path: abs };
    } catch {
      return null;
    }
  }
  const owner = project ? portfolio.project(project) : undefined;
  return owner ? portfolio.readText(owner, path, 2_000_000) : null;
}

/**
 * Seeds curated facts and re-checks each one against the line it was learned from.
 * Only seeds of active ventures (and portfolio-wide ones) are planted; an archived venture's
 * facts are removed, so they never reach an answer.
 */
function seedMemories(memory: MemoryStore, portfolio: PortfolioService): { total: number; verified: number } {
  const active = new Set(portfolio.projects.map((p) => p.id));
  let verified = 0;
  let total = 0;
  for (const seed of SEED_MEMORIES) {
    if (seed.project && !active.has(seed.project)) {
      memory.remove(`seed:${seed.id}`);
      continue;
    }
    total += 1;
    const source = readSeedSource(portfolio, seed.source.path, seed.project);
    let isVerified = false;
    let line: number | undefined;
    const index = source ? source.text.indexOf(seed.source.quote) : -1;
    if (source && index >= 0) {
      isVerified = true;
      line = source.text.slice(0, index).split('\n').length;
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
      source: { path: source?.path ?? seed.source.path, quote: seed.source.quote, ...(line ? { line } : {}) },
      ...(seed.project ? { project: seed.project } : {}),
    });
  }
  return { total, verified };
}

/** Archival tier: every configured doc, chunked with exact line spans for citations. */
function ingestArchival(memory: MemoryStore, portfolio: PortfolioService): { documents: number; chunks: number } {
  let documents = 0;
  let chunks = 0;
  for (const project of portfolio.projects) {
    for (const rel of project.docs) {
      const file = portfolio.readText(project, rel, 400_000);
      if (!file) continue;
      documents += 1;
      // A re-read document replaces its old chunks: lines move when a document is edited.
      const prefix = `arc:${project.id}:${rel}:`;
      for (const old of memory.list({ tier: 'archival', project: project.id })) if (old.id.startsWith(prefix)) memory.remove(old.id);
      for (const chunk of chunkMarkdown(file.text, 900)) {
        memory.upsert({
          id: `${prefix}${chunk.startLine}`,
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
  const discovered = withDiscoveredProjects(configured, { workspaces: configured.discovery.cursor ? listCursorWorkspaces() : [] });
  // AIOS_LOCAL_MEMBER: which founder this laptop belongs to. aios.config.json is shared through git,
  // so its "local" is only the default; Jansen's clone sets AIOS_LOCAL_MEMBER=jansen in .env.local.
  const localOverride = (env.AIOS_LOCAL_MEMBER ?? '').trim().toLowerCase();
  if (localOverride && discovered.team && !discovered.team.members.some((m) => m.id === localOverride)) {
    throw new Error(`AIOS_LOCAL_MEMBER="${localOverride}" is not a team member in aios.config.json (members: ${discovered.team.members.map((m) => m.id).join(', ')}).`);
  }
  const config = localOverride && discovered.team ? { ...discovered, team: { ...discovered.team, local: localOverride } } : discovered;
  const hosted = options.hosted ?? env.AIOS_HOSTED === '1';
  // Projects not on this machine are read through GitHub (the hosted HQ; or a Mac without the checkout).
  const mirror = config.projects.some((p) => p.github)
    ? new GithubMirror({ cachePath: join(dataDir, 'github-cache.json'), ...(env.GITHUB_TOKEN ? { token: env.GITHUB_TOKEN } : {}), ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) })
    : undefined;
  const portfolio = new PortfolioService(config, { feeds: new FeedService(config, env), ...(mirror ? { mirror } : {}), remoteOnly: hosted });
  const ollamaHost = (env.OLLAMA_HOST ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
  // Retrieval by meaning through a small local embedding model; "off" keeps the in-process retrievers only.
  const embedModel = (env.AIOS_EMBED_MODEL ?? '').trim() || 'embeddinggemma:300m';
  const memory = new MemoryStore({
    filePath: join(dataDir, 'memory.json'),
    persist: (record) => record.tier === 'episodic' || (record.tier === 'working' && record.tags.includes('conversation')) || (record.tier === 'semantic' && record.tags.includes('user-note')),
    ...(embedModel === 'off' ? {} : { semantic: new OllamaEmbedder(ollamaHost, embedModel), semanticCachePath: join(dataDir, 'embeddings.json') }),
  });
  memory.load();
  // Bound each founder's restored conversation even when an older build wrote more history.
  for (const actor of [null, ...(config.team?.members.map((member) => member.id) ?? [])]) {
    for (const record of memory.list({ tier: 'working', actor }).slice(24)) memory.remove(record.id);
  }
  // A renamed project keeps its history: memories filed under a former id move to the current one.
  const renames = config.projects.flatMap((p) => p.formerIds.map((from) => ({ from, to: p.id })));
  let movedMemories = 0;
  for (const { from, to } of renames) {
    for (const record of memory.list({}).filter((r) => r.project === from)) {
      memory.upsert({ ...record, project: to });
      movedMemories += 1;
    }
  }
  if (movedMemories) memory.save();
  const seeds = seedMemories(memory, portfolio);
  let archival = ingestArchival(memory, portfolio);
  void memory.warmSemantic();
  const team = config.team ? new TeamStore(config.team.members, join(dataDir, 'team.json')) : null;
  const profiles = new ProfileStore(config.team?.members ?? [], join(dataDir, 'profiles.json'));
  // A founder's Mac linked to the hosted HQ shares its board and notes instead of keeping its own.
  const hqUrl = (env.AIOS_HQ_URL ?? '').trim();
  const link = team && !hosted && hqUrl && env.AIOS_HQ_CODE && config.team?.local
    ? new TeamLink(team, { url: hqUrl, member: config.team.local, code: env.AIOS_HQ_CODE, memory, present: () => scheduler.subscribers > 0, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) })
    : null;
  const teamOps: TeamOps | null = link ?? (team ? options.teamOpsFactory?.(team) ?? localTeamOps(team) : null);
  const killSwitch = new KillSwitch();
  const gateway = new PolicyGateway({ killSwitch, audit: new AuditLog(join(dataDir, 'audit.jsonl')) });
  const outbox = new Outbox(join(dataDir, 'outbox'));
  const persistMemory = () => {
    try {
      memory.save();
    } catch {
      // A hosted caller must never hear "saved" when the durable snapshot was not written.
      if (hosted) throw new Error('Your conversation could not be saved. Please try again.');
      // Local memory stays in RAM; the next save retries.
    }
  };
  // What AIOS keeps over time, and how it reaches the owner when no HUD is open.
  const ledger = new LedgerStore(join(dataDir, 'ledger.json'));
  for (const { from, to } of renames) ledger.renameProject(from, to);
  const commitments = new CommitmentStore(join(dataDir, 'commitments.json'));
  const dossiers = new DossierStore(join(dataDir, 'dossier-overrides.json'));
  // Google Calendar (npm run calendar:connect writes .aios/google-calendar.json; AIOS_GOOGLE_* env wins, for the hosted HQ).
  const googleConfig = loadGoogleCalendarConfig(join(dataDir, 'google-calendar.json'), env);
  const googleClient = googleConfig ? new GoogleCalendar(googleConfig, options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) : null;
  const calendar = new CalendarFeed({
    sources: calendarSources(env.AIOS_CALENDAR_ICS),
    ownDomains: (env.AIOS_CALENDAR_OWN_DOMAINS ?? '').split(',').map((d) => d.trim()).filter(Boolean),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(googleClient && googleConfig
      ? { google: { client: googleClient, calendars: [{ id: 'primary', label: 'personal' }, ...(googleConfig.shared ? [{ id: googleConfig.shared.id, label: 'shared' }] : [])] } }
      : {}),
  });
  const notifier = notifierFromEnv({ env, hosted, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
  // The other founder, by iMessage, when AIOS_NOTIFY_TEAM_IMESSAGE names them (counts and a CRM link only).
  const teamNotifier = teamNotifierFromEnv({ env, hosted, members: (config.team?.members ?? []).map((m) => m.id).filter((id) => id !== config.team?.local), file: join(dataDir, 'team-pushes.json') });
  registerTools(gateway, {
    portfolio, memory, outbox, persistMemory, today: () => localDate(), ...(team ? { team } : {}), ...(teamOps ? { teamOps } : {}), hosted,
    ledger, commitments, dossiers, ...(calendar.configured ? { calendar } : {}),
  });
  const capUsd = Number(env.AIOS_SESSION_BUDGET_USD ?? '0.5');
  const budget = new SessionBudget(Number.isFinite(capUsd) && capUsd >= 0 ? capUsd : 0.5, { daily: env.AIOS_BUDGET_PERIOD === 'day' });
  const router = new ModelRouter({ ollamaHost, env, budget });
  const member = (id?: string | null): TeamMember | undefined => (id ? config.team?.members.find((m) => m.id === id) : undefined);
  const deps = {
    config, portfolio, memory, profiles, gateway, router, outbox, persistMemory, hosted, ledger, commitments, dossiers, notifier,
    ...(calendar.configured ? { calendar } : {}), ...(team ? { team } : {}), ...(teamOps ? { teamOps } : {}), ...(link ? { link } : {}),
  };
  // On a Mac the loopback session is the team's `local` member; hosted, every request names its founder.
  const localActor = hosted ? undefined : member(config.team?.local);
  const orchestrator = new Orchestrator({ ...deps, ...(localActor ? { actor: localActor } : {}) });
  const orchestrators = new Map<string, Orchestrator>(localActor ? [[localActor.id, orchestrator]] : []);
  const orchestratorFor = (memberId?: string | null): Orchestrator => {
    const actor = member(memberId);
    if (!actor) return orchestrator;
    let found = orchestrators.get(actor.id);
    if (!found) {
      found = new Orchestrator({ ...deps, actor });
      orchestrators.set(actor.id, found);
    }
    return found;
  };
  const pendingApprovals = () => {
    const all = new Set<Orchestrator>([orchestrator, ...orchestrators.values()]);
    return [...all].flatMap((o) => o.pendingApprovals());
  };
  let seedState = seeds;
  // GitHub-read projects: once the first read lands, their documents and seed sources are in reach.
  let mirrorAt = 0;
  const foldMirror = () => {
    const latest = Math.max(0, ...portfolio.mirrored().map((p) => portfolio.mirrorSnapshot(p.id)?.fetchedAt ?? 0));
    if (latest <= mirrorAt) return;
    mirrorAt = latest;
    archival = ingestArchival(memory, portfolio);
    seedState = seedMemories(memory, portfolio);
  };
  const ready = portfolio.mirrored().length
    ? portfolio.refreshMirror(true).then(foldMirror, () => undefined)
    : Promise.resolve();

  const previousServices = new Map<string, boolean>();
  const lastCommits = new Map<string, string>();
  // Spoken to whoever has a HUD open: on a shared server that is the whole team.
  const callsign = hosted && config.team ? 'team' : config.callsign;
  const routines: RoutineDefinition[] = [
    {
      id: 'service-watch', title: 'Service watch', lobe: 'operations', intervalMs: 30_000, initialDelayMs: 1_500,
      description: hosted ? 'Health-checks the services this server can reach every 30 s.' : 'Health-checks Ollama and the AutoInherit dev server every 30 s.',
      run: async () => {
        const list = await portfolio.services();
        if (!list.length) return { status: 'ok', summary: 'No services to watch from here', interrupts: [] };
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
      description: hosted
        ? 'Reads the tracked branch on GitHub (at most every 5 minutes), refreshes the documents in memory and announces new commits.'
        : 'Re-reads git state every 2 minutes and announces new commits.',
      run: async () => {
        const snapshot = await portfolio.snapshot(true);
        foldMirror();
        const interrupts = [];
        for (const p of snapshot.projects) {
          const commit = p.git?.lastCommit;
          if (!commit) continue;
          const before = lastCommits.get(p.id);
          lastCommits.set(p.id, commit.hash);
          const by = p.github && commit.author ? ` by ${commit.author}` : '';
          if (before && before !== commit.hash) interrupts.push({ key: `commit-${commit.hash}`, text: `New commit in ${p.name}${by}: “${commit.subject.slice(0, 80)}”.`, publicText: `New commit in ${p.name}.`, severity: 'info' as const, lobe: 'coding' as const });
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
        const pending = pendingApprovals();
        scheduler.broadcast({ type: 'approvals', pending });
        const stale = [...new Set([orchestrator, ...orchestrators.values()])].flatMap((o) => o.takeStaleApprovals(60_000));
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
        seedState = seedMemories(memory, portfolio);
        const stale = seedState.total - seedState.verified;
        return { status: stale ? 'warn' : 'ok', summary: `${seedState.verified}/${seedState.total} seed memories verified against source`, interrupts: [] };
      },
    },
    ...feedRoutines({ portfolio, callsign }),
    ...insightRoutines({
      config, portfolio, ledger, commitments, dossiers, callsign,
      ...(calendar.configured ? { calendar } : {}), ...(team ? { team } : {}),
      // On a Mac the promises and digest are the local founder's; a shared server's are the team's.
      owner: hosted ? null : config.team?.local ?? null,
      ...(() => {
        const hour = parseDigestHour(env.AIOS_DIGEST_AT);
        return hour === null ? {} : { digestHour: hour };
      })(),
    }),
    // The daily selling loop: quota, the building-instead-of-selling alarm, the 5pm check, the other founder's texts, the kill review.
    ...sellingRoutines({
      config, portfolio, ledger, commitments, callsign,
      owner: hosted ? null : config.team?.local ?? null,
      ...(teamNotifier.members().length ? { team: teamNotifier } : {}),
      morningHour: parseDigestHour(env.AIOS_DIGEST_AT) ?? 8,
      checkHour: parseCheckHour(env.AIOS_SELL_CHECK_AT) ?? 25,
      reviewsDir: join(dataDir, 'reviews'),
    }),
  ];
  const scheduler = new RoutineScheduler(routines, killSwitch, join(dataDir, 'announced.json'), {
    // New interrupts reach the phone when nobody has a HUD open (digests always).
    deliver: (item, listeners) => {
      if (!notifier.configured) return;
      void notifier.push(
        {
          key: item.key,
          title: item.push?.title ?? (item.severity === 'info' ? 'J.A.R.V.I.S.' : 'J.A.R.V.I.S. · heads up'),
          text: item.push?.text ?? item.text,
          publicText: item.push?.publicText ?? item.publicText ?? item.text,
          severity: item.severity,
          kind: item.push?.kind ?? 'interrupt',
        },
        { hudOpen: listeners > 0 },
      );
    },
  });
  // AIOS_ALWAYS_ON=1: the brainstem runs with no HUD open (the launchd service sets it).
  if (env.AIOS_ALWAYS_ON === '1') scheduler.startHeadless();
  const bootId = randomUUID().slice(0, 8);
  const startedAt = Date.now();

  // Team changes reach every open HUD the moment they happen.
  team?.subscribe((change) => {
    if (change.change === 'presence') scheduler.broadcast({ type: 'presence', online: change.online });
    else scheduler.broadcast({ type: 'team', change: change.change, message: change.message });
  });

  link?.start();

  const runtime: AiosRuntime = {
    bootId, startedAt, repoRoot, dataDir, config, portfolio, memory, profiles, gateway, router, budget, outbox, orchestrator, orchestratorFor, pendingApprovals, team, teamOps, link, hosted, ready, scheduler,
    ledger, commitments, dossiers, calendar, notifier,
    get seeds() {
      return seedState;
    },
    get archival() {
      return archival;
    },
    verifySeeds: () => {
      seedState = seedMemories(memory, portfolio);
      return seedState;
    },
    status: async (memberId?: string | null) => ({
      bootId,
      startedAt,
      owner: member(memberId)?.name ?? config.owner,
      callsign: (memberId ? profiles.get(memberId)?.callsign : undefined) ?? member(memberId)?.callsign ?? config.callsign,
      killSwitch: killSwitch.snapshot(),
      router: await router.status(),
      memory: { counts: memory.counts({ actor: memberId ?? localActor?.id ?? null }), embedder: memory.embedderId, seeds: seedState, archival },
      approvals: pendingApprovals(),
      activeRun: orchestratorFor(memberId).activeRun(),
      team: config.team
        ? {
            name: config.team.name,
            venture: config.team.venture,
            hosted,
            me: member(memberId)?.id ?? localActor?.id ?? null,
            members: config.team.members.map((m) => ({ id: m.id, name: m.name, ...(m.fullName ? { fullName: m.fullName } : {}), role: m.role, callsign: m.callsign })),
            online: team?.online() ?? [],
            link: link ? { url: link.url, ok: link.state.ok, at: link.state.at, ...(link.state.detail ? { detail: link.state.detail } : {}) } : null,
            // A hosted HQ without a database (or a persistent disk) forgets the board on every restart; say so.
            durable: !hosted || (options.durability?.() ?? env.AIOS_PERSISTENT_DISK === '1'),
          }
        : null,
      routines: scheduler.list(),
      tools: gateway.list(),
      // Tool arguments and failure text can quote a founder's personal conversation.
      audit: gateway.audit.tail(40).map(({ argsPreview, detail, ...entry }) => hosted ? entry : { ...entry, ...(argsPreview !== undefined ? { argsPreview } : {}), ...(detail !== undefined ? { detail } : {}) }),
      outbox: outbox.list(12).map(({ id, project, title, createdAt, applied, targets }) => ({ id, project, title, createdAt, applied, targets })),
      insight: (() => {
        const who = memberId ?? localActor?.id ?? null;
        const promises = commitments.list({ owner: who, kind: 'promise' });
        return {
          ledgerDays: ledger.list().length,
          openPromises: promises.length,
          overdue: commitments.overdue(who).length,
          alwaysOn: scheduler.headless,
          calendar: calendar.configured,
          calendars: [
            ...(calendar.google?.calendars.map((c) => (c.label === 'shared' ? `Google · shared “${googleConfig?.shared?.name ?? 'shared'}”` : `Google · personal${googleConfig?.account ? ` (${googleConfig.account})` : ''}`)) ?? []),
            ...calendarSources(env.AIOS_CALENDAR_ICS).map((_, i) => `iCal link ${i + 1}`),
          ],
          push: [...notifier.describe(), ...teamNotifier.describe().map(({ member, label }) => ({ id: `team:${member}`, label, trust: 'private' as const }))],
        };
      })(),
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
