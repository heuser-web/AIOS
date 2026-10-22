#!/usr/bin/env node
/**
 * Two founders, one hosted HQ: signs Roman and Jansen in from separate browser profiles
 * and checks that the founders' board, presence, voice-equivalent commands and sign-out
 * work between them. Screenshots land in artifacts/hq-e2e/.
 *
 * Run against a hosted build (AIOS_HOSTED=1) with throwaway state, e.g.
 *   AIOS_HOSTED=1 AIOS_SESSION_SECRET=… AIOS_ACCESS_ROMAN=… AIOS_ACCESS_JANSEN=… \
 *     AIOS_DATA_DIR=$(mktemp -d) PORT=3340 npm run start:hosted
 *   HQ_URL=http://127.0.0.1:3340 HQ_ROMAN=… HQ_JANSEN=… node scripts/hq-e2e.mjs
 */
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const BASE = process.env.HQ_URL ?? 'http://127.0.0.1:3340';
const CODES = { roman: process.env.HQ_ROMAN ?? '', jansen: process.env.HQ_JANSEN ?? '' };
const OUT = join(new URL('..', import.meta.url).pathname, 'artifacts', 'hq-e2e');
mkdirSync(OUT, { recursive: true });

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  if (!existsSync(cache)) return undefined;
  const builds = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const build of builds) {
    for (const app of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
      const candidate = join(cache, build, app);
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

const results = [];
const errors = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`) });

async function signIn(browser, member, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && errors.push(`${member}: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${member}: pageerror ${e.message}`));
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  check(`${member}: signed-out visit lands on /login`, page.url().endsWith('/login'), page.url());
  await page.locator('.login-who label', { hasText: member === 'roman' ? 'Roman' : 'Jansen' }).click();
  await page.fill('.login-code input', CODES[member]);
  await Promise.all([page.waitForURL(`${BASE}/`), page.click('.login-go')]);
  await page.goto(`${BASE}/?boot=skip`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.team-thread', { timeout: 15_000 });
  return { context, page };
}

async function say(page, text) {
  await page.fill('#command-input', text);
  await page.press('#command-input', 'Enter');
  await page.waitForFunction((t) => {
    const reply = document.querySelector('.subtitle-jarvis')?.textContent ?? '';
    return reply.length > 20 && !reply.includes(t);
  }, text, { timeout: 20_000 }).catch(() => undefined);
  await page.waitForTimeout(600);
  return (await page.locator('.subtitle-jarvis').last().textContent().catch(() => '')) ?? '';
}

const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  // The front door, as Jansen first sees it on a phone.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
    const page = await context.newPage();
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
    await shot(page, '01-login-phone');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('login fits a phone without sideways scroll', overflow <= 0, `${overflow}px`);
    await page.locator('.login-who label', { hasText: 'Jansen' }).click();
    await page.fill('.login-code input', 'definitely-wrong');
    await page.click('.login-go');
    await page.waitForSelector('.login-error', { timeout: 8_000 });
    check('a wrong code is refused on the page', /does not match/.test((await page.textContent('.login-error')) ?? ''));
    await context.close();
  }

  const roman = await signIn(browser, 'roman');
  const jansen = await signIn(browser, 'jansen');
  await shot(roman.page, '02-roman-hud');

  await roman.page.waitForSelector('.team-chip-mate.is-online', { timeout: 10_000 }).catch(() => undefined);
  check("Roman sees Jansen online", (await roman.page.locator('.team-chip-mate.is-online').count()) === 1);

  // Roman leaves an ask on the board; Jansen gets it live.
  await roman.page.locator('.team-compose [role="radio"]', { hasText: 'Ask' }).click();
  await roman.page.selectOption('.team-compose select', 'jansen');
  await roman.page.fill('.team-compose textarea', 'Send the Henderson firm the pilot terms before Thursday');
  await roman.page.press('.team-compose textarea', 'Enter');
  await roman.page.waitForSelector('.team-msg.kind-ask', { timeout: 8_000 });
  check("Roman's ask is on his board", (await roman.page.locator('.team-msg.kind-ask').count()) === 1);

  await jansen.page.waitForSelector('.team-asks li', { timeout: 10_000 }).catch(() => undefined);
  check('Jansen gets the ask live, under "Waiting on you"', /Henderson firm/.test((await jansen.page.textContent('.team-asks').catch(() => '')) ?? ''));
  const toast = await jansen.page.locator('.toast', { hasText: 'Roman asks' }).count();
  check('Jansen gets a toast (J.A.R.V.I.S. reads it aloud when voice is on)', toast >= 1);
  await shot(jansen.page, '03-jansen-ask-arrives');

  const needs = await say(jansen.page, 'What does Roman need from me?');
  check('Jansen asks J.A.R.V.I.S. what Roman needs', /One ask waiting on you, Jansen\. The oldest, from Roman/.test(needs), needs);

  await jansen.page.locator('.team-asks .team-done').first().click();
  await roman.page.waitForSelector('.team-msg.is-done', { timeout: 10_000 }).catch(() => undefined);
  check("Jansen marks it done; Roman's board shows it", /Done by Jansen/.test((await roman.page.textContent('.team-thread')) ?? ''));

  const told = await say(jansen.page, 'Tell Roman the Henderson firm signed the pilot');
  check('Jansen tells Roman something by command', /^J\.A\.R\.V\.I\.S\.\s*Sent to Roman, Jansen\. Roman is online, so it's on screen now\./.test(told.trim()), told);
  await roman.page.waitForSelector('.toast >> text=Jansen says', { timeout: 10_000 }).catch(() => undefined);
  check('Roman gets it live', (await roman.page.locator('.toast', { hasText: 'Jansen says' }).count()) >= 1);
  await shot(roman.page, '04-roman-receives');

  const brief = await say(roman.page, 'Brief me');
  check('Roman\'s brief leads with the kill criterion', /Boss, (?:LifeSwitch has \d+ of \d+ conversations|\d+ days to LifeSwitch's kill criterion)/.test(brief), brief);

  const tests = await say(jansen.page, 'Run the LifeSwitch tests');
  check('checkout work is sent to the Mac, not run on the server', /runs on Roman's Mac/.test(tests), tests);
  const approvals = await jansen.page.locator('.gate-card').count();
  check('no approval card appears on the hosted HQ', approvals === 0);

  // Phone-width HUD for Jansen.
  {
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, storageState: await jansen.context.storageState() });
    const page = await phone.newPage();
    await page.goto(`${BASE}/?boot=skip`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.team-thread', { timeout: 15_000 });
    await page.waitForTimeout(1_500);
    await shot(page, '05-jansen-phone');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('the HUD fits a phone without sideways scroll', overflow <= 0, `${overflow}px`);
    await phone.close();
  }

  await jansen.page.locator('.team-chip button[aria-label^="Sign out"]').click();
  await jansen.page.waitForURL(`${BASE}/login`, { timeout: 8_000 }).catch(() => undefined);
  check('sign-out returns to /login', jansen.page.url().endsWith('/login'));
  const after = await jansen.page.evaluate(async () => (await fetch('/api/system')).status);
  check('the API refuses the signed-out browser', after === 401, String(after));
} finally {
  await browser.close();
}

const relevant = errors.filter((e) => !/THREE\.Clock|WebGL|GPU stall|Failed to load resource: the server responded with a status of 401/.test(e));
check('no console errors', relevant.length === 0, relevant.slice(0, 3).join(' | '));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed · screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
