#!/usr/bin/env node
/**
 * Connects AIOS to your Google Calendar, once:
 *   1. signs you in to Google in your browser (OAuth for desktop apps: PKCE + a loopback redirect
 *      to 127.0.0.1, so the code never leaves this Mac);
 *   2. stores the sign-in in .aios/google-calendar.json (owner-only permissions, git-ignored);
 *   3. creates the shared calendar (default: your team's name) and shares it with your co-founder,
 *      who gets Google's e-mail invitation to add it.
 *
 *   npm run calendar:connect -- --client ~/Downloads/client_secret_XXXX.json
 *   npm run calendar:connect -- --status          what is connected (no secrets)
 *   npm run calendar:connect -- --print-env       the AIOS_GOOGLE_* lines for the hosted HQ (contains the token)
 *   Options: --shared-name "AutoInherit HQ"  --share-with jansen@example.com  --no-shared  --new-shared
 *
 * Needs a Google OAuth client of type "Desktop app" (see the instructions this prints when none is found).
 */
import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events.owned',
  'https://www.googleapis.com/auth/calendar.app.created',
  'https://www.googleapis.com/auth/calendar.acls',
];
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/calendar/v3';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const base64url = (buffer) => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** PKCE (S256): a random verifier and its SHA-256 challenge. */
export function pkce() {
  const verifier = base64url(randomBytes(48));
  return { verifier, challenge: base64url(createHash('sha256').update(verifier).digest()) };
}

export function authUrl({ clientId, redirectUri, challenge, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    access_type: 'offline',
    prompt: 'consent',
  });
  return `${AUTH_URL}?${params}`;
}

/** The e-mail in an ID token we just received from Google's token endpoint over TLS. */
export function emailFromIdToken(idToken) {
  try {
    const payload = JSON.parse(Buffer.from(String(idToken).split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.email === 'string' ? payload.email : null;
  } catch {
    return null;
  }
}

/** A downloaded client_secret_*.json ("installed" for Desktop apps) → { clientId, clientSecret }. */
export function readClientFile(path) {
  const data = JSON.parse(readFileSync(path.replace(/^~(?=\/)/, homedir()), 'utf8'));
  const client = data.installed ?? data.web ?? data;
  if (!client.client_id) throw new Error('That file has no client_id. Download the JSON of an OAuth client of type "Desktop app".');
  if (data.web) console.warn('Note: this is a "Web application" client. A "Desktop app" client is the right type for this script.');
  return { clientId: client.client_id, clientSecret: client.client_secret };
}

export async function exchangeCode({ code, verifier, redirectUri, clientId, clientSecret, fetchImpl = fetch }) {
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri, client_id: clientId });
  if (clientSecret) body.set('client_secret', clientSecret);
  const response = await fetchImpl(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Google refused the sign-in code (${data.error ?? response.status}${data.error_description ? `: ${data.error_description}` : ''}).`);
  return data;
}

async function accessFromRefresh({ refreshToken, clientId, clientSecret }) {
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId });
  if (clientSecret) body.set('client_secret', clientSecret);
  const response = await fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error(`Google refused the stored sign-in (${data.error ?? response.status}).`);
  return data.access_token;
}

async function api(token, method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Google Calendar answered ${response.status}${data.error?.message ? `: ${data.error.message}` : ''}`);
  return data;
}

/**
 * A one-shot web server on 127.0.0.1 for Google's redirect. `ready` resolves with the redirect
 * URI (a random free port); `code` with the authorization code once Google sends the browser back.
 */
export function loopback({ state, timeoutMs = 5 * 60_000 }) {
  let server;
  let timer;
  const code = new Promise((resolveCode, reject) => {
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/') {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get('error');
      const received = url.searchParams.get('code');
      const ok = !error && received && url.searchParams.get('state') === state;
      res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
      res.end(`<!doctype html><title>AIOS</title><body style="font:16px system-ui;padding:3rem">${ok ? 'AIOS is connected to your Google Calendar. You can close this tab.' : 'Google did not sign you in. Go back to the terminal.'}</body>`);
      clearTimeout(timer);
      server.close();
      if (ok) resolveCode(received);
      else reject(new Error(error === 'access_denied' ? 'You declined the Google sign-in.' : `Google sign-in failed${error ? ` (${error})` : ' (state mismatch)'}.`));
    });
    timer = setTimeout(() => {
      server.close();
      reject(new Error('Timed out waiting for the Google sign-in (5 minutes).'));
    }, timeoutMs);
  });
  const ready = new Promise((resolveReady) => server.listen(0, '127.0.0.1', () => resolveReady(`http://127.0.0.1:${server.address().port}`)));
  return { ready, code };
}

function flag(name) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const value = process.argv[i + 1];
  return value && !value.startsWith('--') ? value : true;
}

function dataDir() {
  return process.env.AIOS_DATA_DIR ?? join(repo, '.aios');
}

function readStored(file) {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  } catch {
    return null;
  }
}

/** AIOS_LOCAL_MEMBER from the environment or apps/web/.env.local: which founder this laptop is. */
function localMember() {
  if (process.env.AIOS_LOCAL_MEMBER) return process.env.AIOS_LOCAL_MEMBER.trim().toLowerCase();
  try {
    const line = readFileSync(join(repo, 'apps', 'web', '.env.local'), 'utf8').split('\n').find((l) => l.startsWith('AIOS_LOCAL_MEMBER='));
    return line ? line.slice('AIOS_LOCAL_MEMBER='.length).trim().replace(/^["']|["']$/g, '').toLowerCase() || null : null;
  } catch {
    return null;
  }
}

function readTeam() {
  try {
    const team = JSON.parse(readFileSync(join(repo, 'aios.config.json'), 'utf8')).team ?? null;
    const me = localMember();
    return team && me && team.members.some((m) => m.id === me) ? { ...team, local: me } : team;
  } catch {
    return null;
  }
}

const SETUP = `
No Google OAuth client found. One-time setup in the Google Cloud console (about five minutes),
signed in as the Google account whose calendar AIOS should use:

  1. Create a project (any name, e.g. "AIOS"):   https://console.cloud.google.com/projectcreate
  2. Enable the Google Calendar API for it:      https://console.cloud.google.com/apis/library/calendar-json.googleapis.com
  3. OAuth consent screen ("Google Auth Platform"): choose the user type "Internal" if it is
     offered (your company's Google Workspace: no review, and the sign-in does not expire).
     If only External is offered, add yourself as a test user and then press "Publish app":
     sign-ins of External apps left in Testing expire after 7 days.
  4. Clients → Create client → Application type "Desktop app" → Create → Download JSON.
  5. Run:  npm run calendar:connect -- --client ~/Downloads/client_secret_<…>.json
`;

async function main() {
  const dir = dataDir();
  const file = join(dir, 'google-calendar.json');
  const stored = readStored(file);
  const team = readTeam();

  if (flag('status')) {
    if (!stored?.refreshToken) {
      console.log('Not connected. Run: npm run calendar:connect -- --client <client_secret.json>');
      return;
    }
    console.log(`Connected: ${stored.account ?? 'unknown account'} (personal calendar)`);
    console.log(stored.shared ? `Shared calendar: "${stored.shared.name}"${stored.shared.sharedWith?.length ? `, shared with ${stored.shared.sharedWith.join(', ')}` : ''}` : 'No shared calendar.');
    try {
      await accessFromRefresh(stored);
      console.log('Sign-in: valid');
    } catch (error) {
      console.log(`Sign-in: ${error.message} Run the connect again.`);
    }
    return;
  }

  if (flag('print-env')) {
    if (!stored?.refreshToken) throw new Error('Not connected yet.');
    console.log('# For the hosted HQ (Render dashboard ▸ Environment). These lines contain your Google sign-in: treat them as a password.');
    console.log(`AIOS_GOOGLE_CLIENT_ID=${stored.clientId}`);
    if (stored.clientSecret) console.log(`AIOS_GOOGLE_CLIENT_SECRET=${stored.clientSecret}`);
    console.log(`AIOS_GOOGLE_REFRESH_TOKEN=${stored.refreshToken}`);
    if (stored.account) console.log(`AIOS_GOOGLE_ACCOUNT=${stored.account}`);
    if (stored.owner) console.log(`AIOS_GOOGLE_OWNER=${stored.owner}`);
    if (stored.timeZone) console.log(`AIOS_GOOGLE_TIME_ZONE=${stored.timeZone}`);
    if (stored.shared) {
      console.log(`AIOS_GOOGLE_SHARED_CALENDAR_ID=${stored.shared.id}`);
      console.log(`AIOS_GOOGLE_SHARED_CALENDAR_NAME=${stored.shared.name}`);
    }
    return;
  }

  const clientPath = flag('client');
  let client = null;
  if (typeof clientPath === 'string') client = readClientFile(clientPath);
  else if (process.env.AIOS_GOOGLE_CLIENT_ID) client = { clientId: process.env.AIOS_GOOGLE_CLIENT_ID, clientSecret: process.env.AIOS_GOOGLE_CLIENT_SECRET };
  else if (stored?.clientId) client = { clientId: stored.clientId, clientSecret: stored.clientSecret };
  if (!client) {
    console.log(SETUP);
    process.exitCode = 1;
    return;
  }

  // 1. Sign in.
  const { verifier, challenge } = pkce();
  const state = base64url(randomBytes(16));
  const { ready, code: codePromise } = loopback({ state });
  const redirectUri = await ready;
  const url = authUrl({ clientId: client.clientId, redirectUri, challenge, state });
  console.log('Opening Google in your browser to sign in. If it does not open, paste this link into it:\n');
  console.log(`  ${url}\n`);
  execFile('open', [url], () => undefined);
  const code = await codePromise;
  const tokens = await exchangeCode({ code, verifier, redirectUri, ...client });
  const refreshToken = tokens.refresh_token ?? stored?.refreshToken;
  if (!refreshToken) throw new Error('Google returned no refresh token. Remove AIOS under https://myaccount.google.com/permissions and run this again.');
  const granted = String(tokens.scope ?? '').split(' ');
  const missing = SCOPES.filter((s) => s.startsWith('https://') && !granted.includes(s));
  if (missing.length) console.warn(`Warning: Google did not grant ${missing.map((s) => s.split('/').pop()).join(', ')}. Adding events or sharing may fail; run this again and tick every box.`);
  const account = emailFromIdToken(tokens.id_token) ?? stored?.account ?? null;
  const token = tokens.access_token;
  const probe = await api(token, 'GET', `/calendars/primary/events?${new URLSearchParams({ maxResults: '1', timeMin: new Date().toISOString() })}`);
  const timeZone = probe.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  console.log(`Signed in as ${account ?? 'your Google account'} (calendar time zone ${timeZone}).`);

  // 2. The shared calendar.
  let shared = flag('new-shared') ? null : stored?.shared ?? null;
  if (!flag('no-shared')) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      if (!shared) {
        const suggested = typeof flag('shared-name') === 'string' ? flag('shared-name') : team?.name ?? 'Shared';
        const name = (typeof flag('shared-name') === 'string' ? suggested : (await rl.question(`Name for the shared calendar [${suggested}]: `)).trim() || suggested);
        const id = await api(token, 'POST', '/calendars', { summary: name, timeZone }).then((c) => c.id);
        shared = { id, name, sharedWith: [] };
        console.log(`Created the shared calendar "${name}".`);
      } else {
        console.log(`Keeping the shared calendar "${shared.name}".`);
      }
      const domain = account?.includes('@') ? account.slice(account.lastIndexOf('@') + 1) : null;
      const mates = (team?.members ?? []).filter((m) => m.id !== team?.local);
      const requested = typeof flag('share-with') === 'string' ? flag('share-with').split(',').map((s) => s.trim()).filter(Boolean) : null;
      const targets = [];
      if (requested) targets.push(...requested);
      else {
        for (const mate of mates) {
          const guess = domain ? `${mate.name.toLowerCase()}@${domain}` : '';
          const already = shared.sharedWith.find((e) => e.toLowerCase().startsWith(`${mate.name.toLowerCase()}@`));
          if (already) continue;
          const answer = (await rl.question(`Share it with ${mate.fullName ?? mate.name} at [${guess || 'type their e-mail'}] (Enter to accept, "-" to skip): `)).trim();
          const email = answer === '-' ? '' : answer || guess;
          if (email) targets.push(email);
        }
      }
      for (const email of targets) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          console.warn(`Skipped "${email}": not an e-mail address.`);
          continue;
        }
        await api(token, 'POST', `/calendars/${encodeURIComponent(shared.id)}/acl?sendNotifications=true`, { role: 'writer', scope: { type: 'user', value: email } });
        if (!shared.sharedWith.includes(email)) shared.sharedWith.push(email);
        console.log(`Shared with ${email} (can add and edit events; Google e-mails them an invitation).`);
      }
    } finally {
      rl.close();
    }
  }

  // 3. Save.
  mkdirSync(dir, { recursive: true });
  const record = {
    clientId: client.clientId,
    ...(client.clientSecret ? { clientSecret: client.clientSecret } : {}),
    refreshToken,
    account,
    owner: team?.local ?? null,
    timeZone,
    ...(shared ? { shared } : {}),
    scopes: granted,
    connectedAt: new Date().toISOString(),
  };
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  chmodSync(file, 0o600);
  console.log(`\nSaved to ${file} (only your user can read it).`);
  console.log('Restart AIOS so it picks this up: Ctrl+C and "npm run jarvis", or "npm run service:restart".');
  console.log('Then try: "what\'s on my calendar?", "add my date on Thursday at 7 to my calendar", "put the Reno demo on the shared calendar Friday at 2".');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(`\n${error.message}`);
    process.exit(1);
  });
}
