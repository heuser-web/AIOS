import { existsSync } from 'node:fs';
import { activityScore, claudeSessionStats } from './activity';
import { projectBlockers } from './blockers';
import { cursorAgentStats, cursorUserDir, listCursorWorkspaces } from './cursor';
import type { FeedService } from './feeds';
import { readProjectText } from './files';
import { emptyCounts, gitSnapshot } from './git';
import type { GithubMirror, MirroredFile } from './github';
import { expandHome, tildify } from './paths';
import { daysUntil, parsePlanningState } from './planning';
import type { AiosConfig, Deadline, FeedsSnapshot, GitSnapshot, GithubSnapshot, InvestorSnapshot, PlanningSnapshot, PortfolioSnapshot, ProjectConfig, ProjectSnapshot, SalesSnapshot, ServiceHealth } from './schemas';
import { checkService } from './services';

/** A loopback health URL means "on the owner's Mac": meaningless on a hosted server. */
const LOOPBACK_URL = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//i;

export interface PortfolioOptions {
  claudeHome?: string;
  /** ~/.cursor (agent chats) and Cursor's user dir (workspaces); defaults to this machine's. */
  cursorHome?: string;
  cursorUserDir?: string;
  /** Live investing and sales numbers; omitted, the snapshot reports both as not configured. */
  feeds?: FeedService;
  /** Reads projects that are not on this machine (those with `github` in the config). */
  mirror?: GithubMirror;
  /** How old a mirror read may be before a snapshot fetches again (default 5 minutes). */
  mirrorMaxAgeMs?: number;
  /** Hosted: skip services on loopback addresses (they live on the owner's Mac). */
  remoteOnly?: boolean;
  cacheMs?: number;
  now?: () => number;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Live, read-only view of the owner's projects: git, planning state, activity, services, deadlines. */
export class PortfolioService {
  private cache: { at: number; value: PortfolioSnapshot } | null = null;
  private inflight: Promise<PortfolioSnapshot> | null = null;
  private readonly cacheMs: number;
  private readonly now: () => number;

  constructor(readonly config: AiosConfig, private readonly options: PortfolioOptions = {}) {
    this.cacheMs = options.cacheMs ?? 15_000;
    this.now = options.now ?? Date.now;
  }

  /** The active registry: what ranking, speech, the palette and exec may see. */
  get projects(): readonly ProjectConfig[] {
    return this.config.projects.filter((p) => !p.archived);
  }

  root(project: ProjectConfig | string): string {
    const config = typeof project === 'string' ? this.project(project) : project;
    if (!config) throw new Error(`Unknown project: ${String(project)}`);
    return expandHome(config.path);
  }

  /** Roots that exist on disk; child processes may only run inside these. */
  allowedRoots(): string[] {
    return this.projects.map((p) => expandHome(p.path)).filter((root) => existsSync(root));
  }

  /** Resolves archived projects too: an explicit id (seed memories, owner lookups) is not noise. */
  project(id: string): ProjectConfig | undefined {
    return this.config.projects.find((p) => p.id === id);
  }

  /** Matches spoken or typed names: "auto inherit", "gomojo", "the roblox kit". */
  findProject(text: string): ProjectConfig | undefined {
    return this.match(text, this.projects);
  }

  /** An archived project the text names, so J.A.R.V.I.S. can say it is parked instead of guessing. */
  findArchived(text: string): ProjectConfig | undefined {
    return this.match(text, this.config.projects.filter((p) => p.archived));
  }

  private match(text: string, projects: readonly ProjectConfig[]): ProjectConfig | undefined {
    const haystack = ` ${normalize(text)} `;
    const squashed = haystack.replace(/\s+/g, '');
    let best: { project: ProjectConfig; length: number } | undefined;
    for (const project of projects) {
      for (const name of [project.name, project.id, ...project.aliases]) {
        const needle = normalize(name);
        if (!needle) continue;
        const hit = haystack.includes(` ${needle} `) || squashed.includes(needle.replace(/\s+/g, ''));
        if (hit && (!best || needle.length > best.length)) best = { project, length: needle.length };
      }
    }
    return best?.project;
  }

  async snapshot(force = false): Promise<PortfolioSnapshot> {
    if (!force && this.cache && this.now() - this.cache.at < this.cacheMs) return this.cache.value;
    if (this.inflight) return this.inflight;
    this.inflight = this.build().finally(() => {
      this.inflight = null;
    });
    const value = await this.inflight;
    this.cache = { at: this.now(), value };
    return value;
  }

  async services(): Promise<ServiceHealth[]> {
    const services = this.options.remoteOnly ? this.config.services.filter((s) => !LOOPBACK_URL.test(s.url)) : this.config.services;
    return Promise.all(services.map((service) => checkService(service)));
  }

  /** A project file from disk, or from the GitHub mirror when the project is not on this machine. */
  readText(project: ProjectConfig, rel: string, maxBytes?: number): { text: string; path: string; mtimeMs: number } | null {
    const root = this.root(project);
    if (existsSync(root)) return readProjectText(root, rel, maxBytes);
    const mirrored: MirroredFile | null = this.options.mirror?.read(project.id, rel) ?? null;
    if (!mirrored) return null;
    return maxBytes && mirrored.text.length > maxBytes ? { ...mirrored, text: mirrored.text.slice(0, maxBytes) } : mirrored;
  }

  /** Projects read through GitHub: configured with `github` and not on this machine. */
  mirrored(): ProjectConfig[] {
    if (!this.options.mirror) return [];
    return this.projects.filter((p) => p.github && !existsSync(this.root(p)));
  }

  /** The last GitHub read of a project, or null when it is not mirrored. */
  mirrorSnapshot(id: string): GithubSnapshot | null {
    return this.options.mirror?.snapshot(id) ?? null;
  }

  /** Fetches every mirrored project again (docs, planning, commits, pull requests). */
  async refreshMirror(force = false, signal?: AbortSignal): Promise<GithubSnapshot[]> {
    const mirror = this.options.mirror;
    if (!mirror) return [];
    const maxAge = this.options.mirrorMaxAgeMs ?? 5 * 60_000;
    const due = this.mirrored().filter((p) => force || mirror.age(p.id) > maxAge);
    const out = await Promise.all(due.map((p) => mirror.refresh(p, p.github as NonNullable<ProjectConfig['github']>, [...p.docs, ...p.planning], signal)));
    if (out.length) this.cache = null;
    return out;
  }

  planning(project: ProjectConfig): PlanningSnapshot[] {
    return project.planning.flatMap((rel) => {
      const file = this.readText(project, rel);
      return file ? [parsePlanningState(file.text, rel)] : [];
    });
  }

  async feeds(force = false): Promise<FeedsSnapshot> {
    return this.options.feeds ? this.options.feeds.snapshot(force) : { investing: null, sales: null };
  }

  async investing(force = false): Promise<InvestorSnapshot | null> {
    return this.options.feeds ? this.options.feeds.investing(force) : null;
  }

  async sales(force = false): Promise<SalesSnapshot | null> {
    return this.options.feeds ? this.options.feeds.sales(force) : null;
  }

  /** Whether the sales link's env var is set at all (never its value). */
  salesLinkSet(): boolean {
    return this.options.feeds?.salesLinkSet() ?? false;
  }

  private async build(): Promise<PortfolioSnapshot> {
    await this.refreshMirror().catch(() => []);
    const allowed = this.allowedRoots();
    const servicesPromise = this.services();
    const feedsPromise = this.feeds();
    const opened = new Map(listCursorWorkspaces(this.options.cursorUserDir ?? cursorUserDir()).map((w) => [w.path, w.lastOpenedAt]));
    const projects: ProjectSnapshot[] = [];
    // Bounded concurrency: a handful of repos at a time keeps git cheap.
    const queue = [...this.projects];
    const workers = Array.from({ length: 4 }, async () => {
      for (let project = queue.shift(); project; project = queue.shift()) projects.push(await this.projectSnapshot(project, allowed, opened));
    });
    await Promise.all(workers);
    const order = new Map(this.projects.map((p, i) => [p.id, i]));
    const pins = new Map(this.projects.map((p) => [p.id, p.pin ?? Infinity]));
    // Pinned registry projects first, then registry by activity; Cursor-discovered folders always rank below the registry.
    projects.sort(
      (a, b) =>
        (a.source === 'cursor' ? 1 : 0) - (b.source === 'cursor' ? 1 : 0) ||
        (pins.get(a.id) ?? Infinity) - (pins.get(b.id) ?? Infinity) ||
        b.activity.score - a.activity.score ||
        (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
    );
    projects.forEach((project, index) => {
      project.activity.rank = index + 1;
    });
    const [services, feeds] = await Promise.all([servicesPromise, feedsPromise]);
    const deadlines = this.deadlines(projects);
    for (const project of projects) project.blockers = projectBlockers(project, services, deadlines);
    return {
      generatedAt: this.now(),
      owner: this.config.owner,
      callsign: this.config.callsign,
      projects,
      services,
      deadlines,
      feeds,
    };
  }

  private async projectSnapshot(project: ProjectConfig, allowed: string[], opened: Map<string, number | null>): Promise<ProjectSnapshot> {
    const root = this.root(project);
    const exists = existsSync(root);
    const github = !exists && project.github ? this.options.mirror?.snapshot(project.id) ?? null : null;
    const git = exists ? await gitSnapshot(root, allowed).catch(() => null) : github ? this.mirroredGit(project.id, github) : null;
    const planning = exists || github ? this.planning(project) : [];
    const sessions = claudeSessionStats(root, this.options.claudeHome, this.now());
    const cursor = cursorAgentStats(root, this.options.cursorHome);
    const lastCursorAt = Math.max(cursor.lastSessionAt ?? 0, opened.get(root) ?? 0) || null;
    const touched = [
      sessions.lastSessionAt,
      lastCursorAt,
      git?.lastCommit ? Date.parse(git.lastCommit.date) : null,
      ...(exists ? project.planning.map((rel) => readProjectText(root, rel, 1)?.mtimeMs ?? null) : []),
    ].filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
    const lastTouchedAt = touched.length ? Math.max(...touched) : null;
    return {
      id: project.id,
      name: project.name,
      tagline: project.tagline,
      accent: project.accent,
      stack: project.stack,
      path: github ? `github.com/${github.repo} (${github.branch})` : tildify(root),
      exists,
      git: git && git.isRepo ? git : null,
      planning,
      activity: {
        claudeSessions: sessions.sessions,
        lastSessionAt: sessions.lastSessionAt,
        claudeSessions7d: sessions.sessions7d,
        cursorSessions: cursor.sessions,
        lastCursorAt,
        lastTouchedAt: lastTouchedAt === null ? null : Math.round(lastTouchedAt),
        score: activityScore({ sessions: sessions.sessions + cursor.sessions, commits30d: git?.commits30d ?? 0, lastTouchedAt }, this.now()),
        rank: 0,
      },
      hasTests: Boolean(project.tests),
      hasEnvCheck: Boolean(project.env),
      services: project.services,
      source: project.source,
      blockers: [],
      github,
    };
  }

  /** The branch as GitHub reports it, in the shape the rest of AIOS reads (no working tree, so nothing is dirty). */
  private mirroredGit(projectId: string, github: GithubSnapshot): GitSnapshot | null {
    if (!github.fetchedAt) return null;
    const last = github.commits[0];
    return {
      isRepo: true, branch: github.branch, upstream: null, ahead: 0, behind: 0, dirty: 0, counts: emptyCounts(), files: [],
      lastCommit: last ? { hash: last.sha, short: last.short, author: last.author, date: last.date, subject: last.subject } : null,
      commits30d: this.options.mirror?.commits30d(projectId) ?? github.commits.length,
      remote: `github.com/${github.repo}`,
    };
  }

  private deadlines(projects: ProjectSnapshot[]): Deadline[] {
    const today = new Date(this.now());
    const out = new Map<string, Deadline>();
    for (const project of projects) {
      for (const plan of project.planning) {
        for (const date of plan.keyDates) {
          const key = `${project.id}:${date.date}:${date.label.toLowerCase()}`;
          out.set(key, {
            id: key, project: project.id, projectName: project.name, label: date.label, date: date.date,
            approximate: date.approximate, daysLeft: daysUntil(date.date, today), source: `${plan.file}:${date.line}`,
          });
        }
      }
    }
    for (const extra of this.config.deadlines) {
      const project = this.project(extra.project);
      const key = `${extra.project}:${extra.date}:${extra.label.toLowerCase()}`;
      if (!out.has(key)) {
        out.set(key, {
          id: extra.id, project: extra.project, projectName: project?.name ?? extra.project, label: extra.label,
          date: extra.date, approximate: extra.approximate, daysLeft: daysUntil(extra.date, today),
        });
      }
    }
    return [...out.values()].filter((d) => d.daysLeft >= -3).sort((a, b) => a.daysLeft - b.daysLeft);
  }
}
