import { execFile } from 'node:child_process';
import { readJsonFile, writeJsonFile } from './json-file';
import type { EnvLike } from './router';

/**
 * Push notifications: how AIOS reaches the owner when no HUD is open — the morning digest,
 * an overdue promise, a service that went down overnight.
 *
 * Channels are opt-in, configured in the environment:
 * - macOS notification (AIOS_NOTIFY_MAC=1) and iMessage to yourself (AIOS_NOTIFY_IMESSAGE=<your
 *   number or Apple ID>) are private: they stay on Apple's end-to-end path and get the full text.
 * - ntfy (AIOS_NOTIFY_NTFY_URL), Telegram (AIOS_TELEGRAM_BOT_TOKEN + AIOS_TELEGRAM_CHAT_ID) and a
 *   generic webhook (AIOS_NOTIFY_WEBHOOK_URL, Slack/Discord-compatible) pass through a third
 *   party, so they get the public text: no firm names, people or meeting titles.
 *
 * Mac channels run /usr/bin/osascript with a fixed script and the text passed as arguments
 * (no shell, no string interpolation into the script).
 */

export type PushSeverity = 'info' | 'warn' | 'critical';

export interface Push {
  /** Dedupe key (the routine interrupt's key, or digest-YYYY-MM-DD). */
  key: string;
  title: string;
  /** Full text, for private channels. */
  text: string;
  /** Text safe for third-party servers. Defaults to `text` (callers set this whenever `text` names a firm or a person). */
  publicText?: string;
  severity: PushSeverity;
  kind: 'interrupt' | 'digest';
}

export interface Channel {
  id: string;
  /** What the owner sees in status: "iMessage to •••1234". */
  label: string;
  trust: 'private' | 'third-party';
  send(title: string, text: string, severity: PushSeverity): Promise<void>;
}

export type ExecLike = (file: string, args: readonly string[]) => Promise<void>;

const defaultExec: ExecLike = (file, args) =>
  new Promise((resolve, reject) => {
    // A minimal environment: no keys from this process reach the child.
    const env = { PATH: '/usr/bin:/bin', HOME: process.env.HOME ?? '' } as unknown as NodeJS.ProcessEnv;
    execFile(file, [...args], { timeout: 15_000, env }, (error: Error | null) => (error ? reject(error) : resolve()));
  });

const NOTIFY_SCRIPT = ['on run argv', 'display notification (item 1 of argv) with title (item 2 of argv)', 'end run'];
const IMESSAGE_SCRIPT = [
  'on run argv',
  'tell application "Messages"',
  'set targetService to 1st account whose service type = iMessage',
  'send (item 1 of argv) to participant (item 2 of argv) of targetService',
  'end tell',
  'end run',
];

function osascriptArgs(script: readonly string[], args: readonly string[]): string[] {
  // `--` ends option parsing, so text starting with "-" is never read as a flag.
  return [...script.flatMap((line) => ['-e', line]), '--', ...args];
}

function masked(value: string): string {
  return value.length <= 4 ? '•••' : `•••${value.slice(-4)}`;
}

export interface ChannelOptions {
  env: EnvLike;
  /** process.platform; Mac channels exist only on darwin. */
  platform?: string;
  /** A hosted server has no Messages app or notification centre. */
  hosted?: boolean;
  fetchImpl?: typeof fetch;
  exec?: ExecLike;
}

/** The channels the environment configures. None by default. */
export function channelsFromEnv(options: ChannelOptions): Channel[] {
  const { env } = options;
  const exec = options.exec ?? defaultExec;
  const doFetch = options.fetchImpl ?? fetch;
  const mac = (options.platform ?? process.platform) === 'darwin' && !options.hosted;
  const channels: Channel[] = [];
  const post = async (url: string, body: unknown, headers: Record<string, string> = {}) => {
    const response = await doFetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`answered ${response.status}`);
  };

  if (mac && env.AIOS_NOTIFY_MAC === '1') {
    channels.push({
      id: 'mac', label: 'macOS notification', trust: 'private',
      send: (title, text) => exec('/usr/bin/osascript', osascriptArgs(NOTIFY_SCRIPT, [text.slice(0, 900), title.slice(0, 120)])),
    });
  }
  const imessage = (env.AIOS_NOTIFY_IMESSAGE ?? '').trim();
  if (mac && imessage) {
    channels.push({
      id: 'imessage', label: `iMessage to ${masked(imessage)}`, trust: 'private',
      send: (title, text) => exec('/usr/bin/osascript', osascriptArgs(IMESSAGE_SCRIPT, [`${title}\n${text}`.slice(0, 1_800), imessage])),
    });
  }
  const ntfy = (env.AIOS_NOTIFY_NTFY_URL ?? '').trim();
  if (/^https?:\/\/[^/]+\/[\w-]{6,}$/.test(ntfy)) {
    const url = new URL(ntfy);
    const topic = url.pathname.slice(1);
    const token = (env.AIOS_NOTIFY_NTFY_TOKEN ?? '').trim();
    channels.push({
      id: 'ntfy', label: `ntfy (${url.host})`, trust: 'third-party',
      send: (title, text, severity) =>
        post(`${url.origin}/`, { topic, title, message: text.slice(0, 3_500), priority: severity === 'critical' ? 5 : severity === 'warn' ? 4 : 3, tags: [severity === 'info' ? 'information_source' : 'warning'] }, token ? { authorization: `Bearer ${token}` } : {}),
    });
  }
  const tgToken = (env.AIOS_TELEGRAM_BOT_TOKEN ?? '').trim();
  const tgChat = (env.AIOS_TELEGRAM_CHAT_ID ?? '').trim();
  if (/^\d+:[\w-]{20,}$/.test(tgToken) && /^-?\d+$/.test(tgChat)) {
    channels.push({
      id: 'telegram', label: `Telegram chat ${masked(tgChat)}`, trust: 'third-party',
      send: (title, text) => post(`https://api.telegram.org/bot${tgToken}/sendMessage`, { chat_id: tgChat, text: `${title}\n${text}`.slice(0, 3_900), disable_web_page_preview: true }),
    });
  }
  const hook = (env.AIOS_NOTIFY_WEBHOOK_URL ?? '').trim();
  if (/^https:\/\//.test(hook)) {
    channels.push({
      id: 'webhook', label: `webhook (${new URL(hook).host})`, trust: 'third-party',
      send: (title, text, severity) => post(hook, { title, text: `${title}\n${text}`, content: `**${title}**\n${text}`, severity }),
    });
  }
  return channels;
}

export type NotifyLevel = 'digest' | 'warn' | 'info';

export interface NotifierOptions {
  /** digest: the morning digest only · warn (default): plus warnings · info: everything. */
  level?: NotifyLevel;
  /** Local hours [start, end) when only critical pushes go out. Default 22–7. */
  quiet?: [number, number] | null;
  /** Non-critical pushes per rolling hour. */
  maxPerHour?: number;
  clock?: () => number;
  log?: (line: string) => void;
}

export interface PushResult {
  sent: string[];
  failed: string[];
  skipped?: 'not-configured' | 'level' | 'hud-open' | 'quiet-hours' | 'rate-limit';
}

/** Parses AIOS_NOTIFY_QUIET ("22-7", "off"). */
export function parseQuiet(raw: string | undefined): [number, number] | null {
  if (!raw) return [22, 7];
  if (/^(?:off|none|0)$/i.test(raw.trim())) return null;
  const m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(raw.trim());
  return m ? [Number(m[1]) % 24, Number(m[2]) % 24] : [22, 7];
}

function inQuiet(hour: number, quiet: [number, number] | null): boolean {
  if (!quiet) return false;
  const [start, end] = quiet;
  return start <= end ? hour >= start && hour < end : hour >= start || hour < end;
}

const SEVERITY_RANK: Record<PushSeverity, number> = { info: 0, warn: 1, critical: 2 };

export class Notifier {
  private readonly recent: number[] = [];
  private readonly history: Array<{ at: number; key: string; title: string; sent: string[]; failed: string[] }> = [];

  constructor(private readonly channels: readonly Channel[], private readonly options: NotifierOptions = {}) {}

  get configured(): boolean {
    return this.channels.length > 0;
  }

  describe(): Array<{ id: string; label: string; trust: Channel['trust'] }> {
    return this.channels.map(({ id, label, trust }) => ({ id, label, trust }));
  }

  /** The last pushes (for status and the HUD). */
  log(): Array<{ at: number; key: string; title: string; sent: string[]; failed: string[] }> {
    return this.history.slice(-20).map((h) => ({ ...h }));
  }

  /**
   * Sends a push to every channel, if policy allows: interrupts go out only when no HUD is
   * open (an open HUD already speaks them), at or above the configured level, outside quiet
   * hours (critical excepted), and at most `maxPerHour` an hour.
   */
  async push(push: Push, context: { hudOpen: boolean }): Promise<PushResult> {
    if (!this.channels.length) return { sent: [], failed: [], skipped: 'not-configured' };
    const level = this.options.level ?? 'warn';
    const now = this.options.clock?.() ?? Date.now();
    if (push.kind === 'interrupt') {
      if (level === 'digest') return { sent: [], failed: [], skipped: 'level' };
      if (level === 'warn' && SEVERITY_RANK[push.severity] < SEVERITY_RANK.warn) return { sent: [], failed: [], skipped: 'level' };
      if (context.hudOpen) return { sent: [], failed: [], skipped: 'hud-open' };
    }
    const critical = push.severity === 'critical';
    if (!critical && push.kind === 'interrupt' && inQuiet(new Date(now).getHours(), this.options.quiet === undefined ? [22, 7] : this.options.quiet)) {
      return { sent: [], failed: [], skipped: 'quiet-hours' };
    }
    while (this.recent.length && now - (this.recent[0] as number) > 3_600_000) this.recent.shift();
    if (!critical && this.recent.length >= (this.options.maxPerHour ?? 6)) return { sent: [], failed: [], skipped: 'rate-limit' };
    if (!critical) this.recent.push(now);
    const sent: string[] = [];
    const failed: string[] = [];
    await Promise.all(
      this.channels.map(async (channel) => {
        const text = channel.trust === 'private' ? push.text : push.publicText ?? push.text;
        try {
          await channel.send(push.title, text, push.severity);
          sent.push(channel.id);
        } catch (error) {
          failed.push(channel.id);
          // Never log the text or the address: only which channel failed.
          this.options.log?.(`[aios] push via ${channel.label} failed: ${error instanceof Error ? error.message.slice(0, 120) : 'error'}`);
        }
      }),
    );
    this.history.push({ at: now, key: push.key, title: push.title, sent, failed });
    if (this.history.length > 50) this.history.shift();
    return { sent, failed };
  }
}

/** Builds the notifier from the environment. */
export function notifierFromEnv(options: ChannelOptions & { clock?: () => number }): Notifier {
  const level = (options.env.AIOS_NOTIFY_LEVEL ?? 'warn').trim().toLowerCase();
  return new Notifier(channelsFromEnv(options), {
    level: level === 'digest' || level === 'info' ? level : 'warn',
    quiet: parseQuiet(options.env.AIOS_NOTIFY_QUIET),
    ...(options.clock ? { clock: options.clock } : {}),
    log: (line) => console.warn(line),
  });
}

/**
 * Teammate pushes: the same private Mac channel (iMessage), addressed to another founder. Opt-in
 * per person with AIOS_NOTIFY_TEAM_IMESSAGE="jansen=+15551234567,…" (team member id = number or
 * Apple ID). What goes out is counts and a CRM link, never the owner's own firm list. Each message
 * is sent once per key (kept on disk across restarts), only outside quiet hours.
 */
export function teamChannelsFromEnv(options: ChannelOptions & { members: readonly string[] }): Map<string, Channel> {
  const exec = options.exec ?? defaultExec;
  const mac = (options.platform ?? process.platform) === 'darwin' && !options.hosted;
  const out = new Map<string, Channel>();
  if (!mac) return out;
  for (const pair of (options.env.AIOS_NOTIFY_TEAM_IMESSAGE ?? '').split(',')) {
    const [rawId, ...rest] = pair.split('=');
    const id = (rawId ?? '').trim().toLowerCase();
    const handle = rest.join('=').trim();
    if (!id || !handle || !options.members.includes(id) || !/^(?:\+?[\d\s().-]{7,20}|[^\s@]+@[^\s@]+\.[^\s@]+)$/.test(handle)) continue;
    out.set(id, {
      id: `imessage:${id}`, label: `iMessage to ${id} (${masked(handle)})`, trust: 'private',
      send: (title, text) => exec('/usr/bin/osascript', osascriptArgs(IMESSAGE_SCRIPT, [`${title}\n${text}`.slice(0, 1_800), handle])),
    });
  }
  return out;
}

export type TeamSendResult = 'sent' | 'failed' | 'duplicate' | 'quiet-hours' | 'no-channel';

export class TeamNotifier {
  private sent: string[];

  constructor(
    private readonly channels: ReadonlyMap<string, Channel>,
    private readonly options: { quiet?: [number, number] | null; clock?: () => number; log?: (line: string) => void; file?: string | null } = {},
  ) {
    const data = readJsonFile<unknown>(options.file ?? null, []);
    this.sent = Array.isArray(data) ? data.filter((k): k is string => typeof k === 'string') : [];
  }

  has(member: string): boolean {
    return this.channels.has(member);
  }

  members(): string[] {
    return [...this.channels.keys()];
  }

  describe(): Array<{ member: string; label: string }> {
    return [...this.channels.entries()].map(([member, c]) => ({ member, label: c.label }));
  }

  async send(member: string, key: string, title: string, text: string): Promise<TeamSendResult> {
    const channel = this.channels.get(member);
    if (!channel) return 'no-channel';
    if (this.sent.includes(key)) return 'duplicate';
    const hour = new Date(this.options.clock?.() ?? Date.now()).getHours();
    if (inQuiet(hour, this.options.quiet === undefined ? [22, 7] : this.options.quiet)) return 'quiet-hours';
    try {
      await channel.send(title, text, 'info');
    } catch (error) {
      this.options.log?.(`[aios] teammate push via ${channel.label} failed: ${error instanceof Error ? error.message.slice(0, 120) : 'error'}`);
      return 'failed';
    }
    this.sent.push(key);
    if (this.sent.length > 300) this.sent.splice(0, this.sent.length - 300);
    writeJsonFile(this.options.file ?? null, this.sent);
    return 'sent';
  }
}

export function teamNotifierFromEnv(options: ChannelOptions & { members: readonly string[]; file?: string | null; clock?: () => number }): TeamNotifier {
  return new TeamNotifier(teamChannelsFromEnv(options), {
    quiet: parseQuiet(options.env.AIOS_NOTIFY_QUIET),
    ...(options.clock ? { clock: options.clock } : {}),
    file: options.file ?? null,
    log: (line) => console.warn(line),
  });
}
