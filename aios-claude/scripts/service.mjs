#!/usr/bin/env node
/**
 * Keeps AIOS running on this Mac with no HUD open: a launchd agent that starts the production
 * server at login with AIOS_ALWAYS_ON=1 and restarts it if it crashes. The routines (ledger,
 * commitment watch, morning digest, sales and service watches) then run around the clock and
 * reach your phone through the push channels in apps/web/.env.local.
 *
 *   npm run service:install     build if needed, write ~/Library/LaunchAgents/com.aios.jarvis.plist, start it
 *   npm run service:restart     rebuild and restart (after pulling or editing code)
 *   npm run service:status      is it loaded, and is the server answering?
 *   npm run service:uninstall   stop it and remove the agent
 *   node scripts/service.mjs install --dry-run   print the plist and change nothing
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, platform, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LABEL = 'com.aios.jarvis';
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const plistPath = join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const logPath = join(repo, '.aios', 'service.log');
const domain = `gui/${userInfo().uid}`;
const port = 3330;
const [command = 'status', ...flags] = process.argv.slice(2);
const dryRun = flags.includes('--dry-run');

const xml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const shellQuote = (text) => `'${text.replace(/'/g, `'\\''`)}'`;

function plist() {
  // A login shell so PATH has node and npm however they were installed (Homebrew, nvm, …).
  const program = `cd ${shellQuote(repo)} && exec npm run start`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>/bin/zsh</string><string>-lc</string><string>${xml(program)}</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>AIOS_ALWAYS_ON</key><string>1</string><key>NODE_ENV</key><string>production</string></dict>
  <key>WorkingDirectory</key><string>${xml(repo)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(logPath)}</string>
  <key>StandardErrorPath</key><string>${xml(logPath)}</string>
</dict>
</plist>
`;
}

function launchctl(args, { quiet = false } = {}) {
  const result = spawnSync('launchctl', args, { encoding: 'utf8' });
  if (!quiet && result.status !== 0) process.stderr.write(result.stderr || result.stdout);
  return result;
}

function loaded() {
  return launchctl(['print', `${domain}/${LABEL}`], { quiet: true }).status === 0;
}

function portBusy() {
  const result = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
  return result.status === 0 && result.stdout.trim().length > 0;
}

function build() {
  console.log('Building the production server (npm run build)…');
  execFileSync('npm', ['run', 'build'], { cwd: repo, stdio: 'inherit' });
}

async function health() {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3_000) });
    return response.ok ? 'answering' : `answering with ${response.status}`;
  } catch {
    return 'not answering';
  }
}

async function main() {
  if (platform() !== 'darwin') {
    console.error('The AIOS service uses launchd, so it runs on macOS only. On a server, run AIOS_ALWAYS_ON=1 npm run start under your process manager.');
    process.exit(1);
  }
  if (command === 'install') {
    if (dryRun) {
      process.stdout.write(plist());
      console.log(`\n(dry run: would write ${plistPath} and run launchctl bootstrap ${domain})`);
      return;
    }
    if (loaded()) {
      console.log(`Already installed. Use "npm run service:restart" after code changes, or "npm run service:uninstall".`);
      return;
    }
    if (portBusy()) {
      console.error(`Something is already listening on port ${port} — probably "npm run jarvis" in a terminal. Stop it (Ctrl+C) and run this again.`);
      process.exit(1);
    }
    if (!existsSync(join(repo, 'apps', 'web', '.next', 'BUILD_ID'))) build();
    mkdirSync(dirname(plistPath), { recursive: true });
    mkdirSync(dirname(logPath), { recursive: true });
    writeFileSync(plistPath, plist(), 'utf8');
    const result = launchctl(['bootstrap', domain, plistPath]);
    if (result.status !== 0) process.exit(result.status ?? 1);
    console.log(`Installed. AIOS starts at login and stays up: http://127.0.0.1:${port}`);
    console.log(`Log: ${logPath}`);
    console.log('Push channels come from apps/web/.env.local (AIOS_NOTIFY_IMESSAGE, AIOS_NOTIFY_MAC, AIOS_NOTIFY_NTFY_URL, …); restart after changing them.');
    return;
  }
  if (command === 'restart') {
    if (!dryRun) build();
    if (!loaded()) {
      console.error('Not installed. Run "npm run service:install".');
      process.exit(1);
    }
    if (!dryRun) launchctl(['kickstart', '-k', `${domain}/${LABEL}`]);
    console.log(dryRun ? '(dry run: would rebuild and kickstart)' : 'Rebuilt and restarted.');
    return;
  }
  if (command === 'uninstall') {
    if (dryRun) {
      console.log(`(dry run: would bootout ${domain}/${LABEL} and remove ${plistPath})`);
      return;
    }
    if (loaded()) launchctl(['bootout', `${domain}/${LABEL}`]);
    if (existsSync(plistPath)) rmSync(plistPath);
    console.log('Uninstalled. AIOS runs only when you start it ("npm run jarvis").');
    return;
  }
  if (command === 'status') {
    console.log(`Agent: ${loaded() ? 'loaded' : existsSync(plistPath) ? 'installed but not loaded' : 'not installed'} (${LABEL})`);
    console.log(`Server: ${await health()} on http://127.0.0.1:${port}`);
    console.log(`Log: ${logPath}`);
    return;
  }
  console.error(`Unknown command "${command}". Use install, restart, status or uninstall.`);
  process.exit(1);
}

await main();
