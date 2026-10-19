import { spawn } from 'node:child_process';
import { isInside } from './paths';

export type AllowedBinary = 'git' | 'npm';

export interface ExecOptions {
  cwd: string;
  /** cwd must resolve inside one of these roots (symlinks resolved). */
  allowedRoots: readonly string[];
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  onLine?: (line: string, stream: 'stdout' | 'stderr') => void;
}

export interface ExecResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  aborted: boolean;
  truncated: boolean;
}

const BINARIES: ReadonlySet<string> = new Set<AllowedBinary>(['git', 'npm']);

/**
 * Minimal environment: no provider keys or tokens from the AIOS process leak into
 * child tools, and AIOS's own NODE_ENV is deliberately not inherited — a project's
 * tests should behave exactly as they do in your terminal.
 */
function childEnv(): NodeJS.ProcessEnv {
  const pick = (key: string) => (process.env[key] ? { [key]: process.env[key] } : {});
  return <NodeJS.ProcessEnv>(<unknown>{
    ...pick('PATH'),
    ...pick('HOME'),
    ...pick('USER'),
    ...pick('TMPDIR'),
    ...pick('SHELL'),
    LANG: process.env.LANG ?? 'en_US.UTF-8',
    TERM: 'dumb',
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
  });
}

/**
 * Runs an allowlisted binary without a shell (arguments are never interpolated),
 * in its own process group so a timeout or the kill switch stops the whole tree.
 */
export function runCommand(binary: AllowedBinary, args: readonly string[], options: ExecOptions): Promise<ExecResult> {
  if (!BINARIES.has(binary)) return Promise.reject(new Error(`Binary not allowlisted: ${binary}`));
  if (!options.allowedRoots.some((root) => isInside(root, options.cwd))) {
    return Promise.reject(new Error(`Working directory is outside the registered projects: ${options.cwd}`));
  }
  const timeoutMs = options.timeoutMs ?? 20_000;
  const maxBytes = options.maxBytes ?? 512 * 1024;
  const started = Date.now();

  return new Promise((resolvePromise, reject) => {
    if (options.signal?.aborted) {
      reject(new Error('Cancelled before start'));
      return;
    }
    const child = spawn(binary, [...args], {
      cwd: options.cwd,
      env: childEnv(),
      shell: false,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let bytes = 0;
    let truncated = false;
    let timedOut = false;
    let aborted = false;
    const partial = { stdout: '', stderr: '' };

    const killTree = (sig: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, sig);
      } catch {
        try {
          child.kill(sig);
        } catch {
          // already gone
        }
      }
    };
    const stop = () => {
      killTree('SIGTERM');
      setTimeout(() => killTree('SIGKILL'), 2_000).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    const onAbort = () => {
      aborted = true;
      stop();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    const consume = (stream: 'stdout' | 'stderr') => (chunk: Buffer) => {
      bytes += chunk.length;
      const text = chunk.toString('utf8');
      if (bytes <= maxBytes) {
        if (stream === 'stdout') stdout += text;
        else stderr += text;
      } else {
        truncated = true;
      }
      if (options.onLine) {
        const combined = partial[stream] + text;
        const lines = combined.split('\n');
        partial[stream] = lines.pop() ?? '';
        for (const line of lines) options.onLine(line.replace(/\r$/, ''), stream);
      }
    };
    child.stdout.on('data', consume('stdout'));
    child.stderr.on('data', consume('stderr'));
    child.on('error', (error) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (options.onLine) {
        if (partial.stdout) options.onLine(partial.stdout, 'stdout');
        if (partial.stderr) options.onLine(partial.stderr, 'stderr');
      }
      resolvePromise({ code, signal, stdout, stderr, durationMs: Date.now() - started, timedOut, aborted, truncated });
    });
  });
}
