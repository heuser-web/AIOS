import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isSecretPath } from './files';
import type { GithubCommit, GithubPull, GithubSnapshot, GithubSource, ProjectConfig } from './schemas';

const API = 'https://api.github.com';
const MAX_FILE_BYTES = 400_000;
const COMMIT_DAYS = 30;

export interface MirroredFile {
  text: string;
  /** Display path: github:owner/repo@branch/rel */
  path: string;
  mtimeMs: number;
}

interface MirrorEntry {
  repo: string;
  branch: string;
  ok: boolean;
  detail?: string;
  fetchedAt: number | null;
  files: Record<string, { text: string; fetchedAt: number }>;
  commits: GithubCommit[];
  /** Commits on the branch in the last 30 days (the API page is capped at 100). */
  commits30d: number;
  pulls: GithubPull[];
}

export interface GithubMirrorOptions {
  /** A fine-grained token with read access to contents, metadata and pull requests. Public repos work without one. */
  token?: string;
  /** JSON cache so a restart starts warm instead of empty. */
  cachePath?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

type Json = Record<string, unknown>;

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

/** Contents API path: each segment encoded, slashes kept. */
function contentsPath(rel: string): string {
  return rel.split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

/** Turns an API failure into a sentence J.A.R.V.I.S. can say; never echoes the token. */
function explain(status: number, repo: string): string {
  if (status === 401) return 'GitHub rejected the token';
  if (status === 403) return 'GitHub refused the request (rate limit or token scope)';
  if (status === 404) return `GitHub can't see ${repo} (private repo without a token, or a wrong name)`;
  return `GitHub answered ${status}`;
}

/**
 * Read-only mirror of a project on GitHub, for an AIOS that has no checkout on disk:
 * the configured docs and planning files, the branch's recent commits and open pull
 * requests. Reads are synchronous from the last refresh; `refresh` fetches again.
 * Secrets are never requested (same filter as local reads).
 */
export class GithubMirror {
  private readonly entries = new Map<string, MirrorEntry>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly options: GithubMirrorOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.load();
  }

  get hasToken(): boolean {
    return Boolean(this.options.token);
  }

  read(projectId: string, rel: string): MirroredFile | null {
    const entry = this.entries.get(projectId);
    const file = entry?.files[rel];
    if (!entry || !file) return null;
    return { text: file.text, path: `github:${entry.repo}@${entry.branch}/${rel}`, mtimeMs: file.fetchedAt };
  }

  /** The snapshot slice for one project, or null when it was never mirrored. */
  snapshot(projectId: string): GithubSnapshot | null {
    const e = this.entries.get(projectId);
    if (!e) return null;
    return {
      repo: e.repo, branch: e.branch, ok: e.ok, fetchedAt: e.fetchedAt,
      commits: e.commits.slice(0, 30), pulls: e.pulls, files: Object.keys(e.files).length,
      ...(e.detail ? { detail: e.detail } : {}),
    };
  }

  commits30d(projectId: string): number {
    return this.entries.get(projectId)?.commits30d ?? 0;
  }

  /** Age of the last successful read, in ms (Infinity if never). */
  age(projectId: string): number {
    const at = this.entries.get(projectId)?.fetchedAt;
    return at ? this.now() - at : Number.POSITIVE_INFINITY;
  }

  /** Fetches files, commits and pull requests. A failed file keeps its previous copy. */
  async refresh(project: ProjectConfig, source: GithubSource, files: readonly string[], signal?: AbortSignal): Promise<GithubSnapshot> {
    const previous = this.entries.get(project.id);
    const sameSource = previous && previous.repo === source.repo && previous.branch === source.branch;
    const entry: MirrorEntry = {
      repo: source.repo,
      branch: source.branch,
      ok: true,
      fetchedAt: previous?.fetchedAt ?? null,
      files: sameSource ? { ...previous.files } : {},
      commits: sameSource ? previous.commits : [],
      commits30d: sameSource ? previous.commits30d : 0,
      pulls: sameSource ? previous.pulls : [],
    };
    try {
      const since = new Date(this.now() - COMMIT_DAYS * 86_400_000).toISOString();
      const [commits, pulls] = await Promise.all([
        this.json(`/repos/${source.repo}/commits?sha=${encodeURIComponent(source.branch)}&since=${since}&per_page=100`, signal),
        this.json(`/repos/${source.repo}/pulls?state=open&per_page=20&sort=updated`, signal),
      ]);
      if (!Array.isArray(commits)) throw new Error('unexpected commits response');
      entry.commits = commits.slice(0, 30).map(toCommit);
      entry.commits30d = commits.length;
      // A repo with no commits in 30 days still has a last commit worth showing.
      if (!entry.commits.length) {
        const last = await this.json(`/repos/${source.repo}/commits?sha=${encodeURIComponent(source.branch)}&per_page=1`, signal);
        if (Array.isArray(last)) entry.commits = last.map(toCommit);
      }
      entry.pulls = Array.isArray(pulls) ? pulls.map(toPull) : [];
      const wanted = [...new Set(files)].filter((rel) => !isSecretPath(rel));
      await Promise.all(
        wanted.map(async (rel) => {
          const text = await this.raw(`/repos/${source.repo}/contents/${contentsPath(rel)}?ref=${encodeURIComponent(source.branch)}`, signal);
          if (text !== null) entry.files[rel] = { text: text.slice(0, MAX_FILE_BYTES), fetchedAt: this.now() };
          else delete entry.files[rel];
        }),
      );
      entry.fetchedAt = this.now();
    } catch (error) {
      entry.ok = false;
      entry.detail = error instanceof HttpError ? explain(error.status, source.repo) : error instanceof Error && error.name === 'AbortError' ? 'the GitHub read was cancelled' : 'GitHub is not reachable';
    }
    this.entries.set(project.id, entry);
    this.save();
    return this.snapshot(project.id) as GithubSnapshot;
  }

  private headers(accept: string): HeadersInit {
    return {
      accept,
      'user-agent': 'aios-autoinherit-hq',
      'x-github-api-version': '2022-11-28',
      ...(this.options.token ? { authorization: `Bearer ${this.options.token}` } : {}),
    };
  }

  private async json(path: string, signal?: AbortSignal): Promise<unknown> {
    const response = await this.fetchImpl(`${API}${path}`, { headers: this.headers('application/vnd.github+json'), ...(signal ? { signal } : {}) });
    if (!response.ok) throw new HttpError(response.status);
    return response.json();
  }

  /** Raw file text, or null when the file does not exist on that branch. */
  private async raw(path: string, signal?: AbortSignal): Promise<string | null> {
    const response = await this.fetchImpl(`${API}${path}`, { headers: this.headers('application/vnd.github.raw+json'), ...(signal ? { signal } : {}) });
    if (response.status === 404) return null;
    if (!response.ok) throw new HttpError(response.status);
    return response.text();
  }

  private load(): void {
    const file = this.options.cachePath;
    if (!file || !existsSync(file)) return;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, MirrorEntry>;
      for (const [id, entry] of Object.entries(raw)) {
        if (entry && typeof entry.repo === 'string' && entry.files && typeof entry.files === 'object') this.entries.set(id, { ...entry, commits30d: entry.commits30d ?? entry.commits?.length ?? 0 });
      }
    } catch {
      // a corrupt cache only costs one cold refresh
    }
  }

  private save(): void {
    const file = this.options.cachePath;
    if (!file) return;
    try {
      const temp = `${file}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(Object.fromEntries(this.entries)), 'utf8');
      renameSync(temp, file);
    } catch {
      // the mirror still serves from memory
    }
  }
}

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

function toCommit(raw: unknown): GithubCommit {
  const c = (raw ?? {}) as Json;
  const commit = (c.commit ?? {}) as Json;
  const author = (commit.author ?? {}) as Json;
  const login = ((c.author ?? {}) as Json).login;
  const sha = str(c.sha);
  return {
    sha,
    short: sha.slice(0, 7),
    author: str(author.name) || str(login) || 'someone',
    date: str(author.date),
    subject: str(commit.message).split('\n')[0]?.trim() ?? '',
  };
}

function toPull(raw: unknown): GithubPull {
  const p = (raw ?? {}) as Json;
  const user = (p.user ?? {}) as Json;
  const head = (p.head ?? {}) as Json;
  return {
    number: typeof p.number === 'number' ? p.number : 0,
    title: str(p.title),
    author: str(user.login, 'someone'),
    branch: str(head.ref),
    draft: p.draft === true,
    updatedAt: str(p.updated_at),
    url: str(p.html_url),
  };
}
