#!/usr/bin/env node
/** Two founders in real browser sessions against an isolated hosted server. Never point at live state.
 * HQ_URL=http://127.0.0.1:3340 HQ_ROMAN=… HQ_JANSEN=… node scripts/hq-e2e.mjs
 * The server must have throwaway MongoDB storage (or AIOS_PERSISTENT_DISK=1 and a temporary data dir).
 * After a successful run, restart with a fresh DATA_DIR and the same test DB/secret, then
 * rerun with HQ_VERIFY_RESTART=1 to verify persisted state without reposting fixtures.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const BASE = (process.env.HQ_URL ?? 'http://127.0.0.1:3340').replace(/\/$/, '');
const CODES = { roman: process.env.HQ_ROMAN ?? '', jansen: process.env.HQ_JANSEN ?? '' };
if (!CODES.roman || !CODES.jansen) throw new Error('Set HQ_ROMAN and HQ_JANSEN to the isolated server’s test access codes.');
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) throw new Error('HQ E2E writes fixture messages: run it against an isolated localhost server.');
const OUT = join(new URL('..', import.meta.url).pathname, 'artifacts', 'hq-e2e');
mkdirSync(OUT, { recursive: true });
const RESTART = process.env.HQ_VERIFY_RESTART === '1';
const restartPath = join(OUT, 'restart-state.json');
const restored = RESTART ? JSON.parse(readFileSync(restartPath, 'utf8')) : null;
if (restored && restored.base !== BASE) throw new Error('Restart fixture belongs to a different server.');
const stamp = restored?.stamp ?? Date.now().toString(36);
const idea = `Pilot onboarding idea ${stamp}\nGive each firm a short guided first session.`;
const reply = `Agreed ${stamp}. I can walk our first pilot firm through it.`;
const ask = `Send pilot terms before Thursday ${stamp}`;
const decision = `Our pilot includes a guided onboarding session ${stamp}`;
const privateRoman = `ROMAN_PERSONAL_${stamp}`;
const privateJansen = `JANSEN_PERSONAL_${stamp}`;
const romanFocus = `Ship founder onboarding ${stamp}`;
const jansenFocus = `Book three pilot conversations ${stamp}`;

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const builds = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1])) : [];
  for (const build of builds) for (const app of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
    const candidate = join(cache, build, app);
    if (existsSync(candidate)) return candidate;
  }
  const system = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  return existsSync(system) ? system : undefined;
}

const results = [];
const errors = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`) });
// Text matching on the paragraph itself avoids matching another message’s quoted parent.
const messageBy = (page, text) => page.locator('.team-msg').filter({ has: page.locator('.team-text', { hasText: text }) });
const nav = (page, name) => page.getByRole('navigation', { name: 'Shared workspace' }).getByRole('button', { name: new RegExp(`^${name}`) });
const personal = (page) => page.getByRole('complementary', { name: 'Your personal Jarvis' });

function observe(page, label) {
  page.on('console', (event) => event.type() === 'error' && errors.push(`${label}: ${event.text()}`));
  page.on('pageerror', (event) => errors.push(`${label}: ${event.message}`));
}
async function waitForWorkspace(page) {
  await page.getByRole('button', { name: 'Post', exact: true }).waitFor({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Your profile', exact: true }).waitFor();
}
async function loginPage(page, member) {
  await page.locator('.login-who label', { hasText: member === 'roman' ? 'Roman' : 'Jansen' }).click();
  await page.getByLabel('Access code', { exact: true }).fill(CODES[member]);
  await Promise.all([page.waitForURL(`${BASE}/`, { timeout: 20_000, waitUntil: 'commit' }), page.getByRole('button', { name: 'Enter HQ', exact: true }).click()]);
  await waitForWorkspace(page);
}
async function signIn(browser, member) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  observe(page, member);
  await page.goto(BASE, { waitUntil: 'commit' });
  await page.waitForURL(`${BASE}/login`, { waitUntil: 'commit' });
  check(`${member}: signed-out visit lands on /login`, page.url().endsWith('/login'));
  await loginPage(page, member);
  return { context, page };
}
async function post(page, text, kind = 'Note', to = '') {
  await page.getByRole('radio', { name: kind, exact: true }).click();
  await page.getByLabel('Addressed to', { exact: true }).selectOption(to);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await messageBy(page, text).waitFor({ timeout: 12_000 });
}
async function say(page, text) {
  const pane = personal(page);
  await page.locator('#founder-command').fill(text);
  const responsePromise = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/jarvis/command' && response.request().method() === 'POST', { timeout: 30_000 });
  await pane.getByRole('button', { name: 'Ask', exact: true }).click();
  const response = await responsePromise;
  if (!response.ok()) throw new Error(`Jarvis command failed: ${response.status()} ${await response.text()}`);
  await pane.getByRole('button', { name: 'Ask', exact: true }).waitFor({ timeout: 30_000 });
  // Assert the rendered answer. Chromium can evict streamed NDJSON response bodies.
  const answer = pane.locator('[class*=answer] > p').first();
  await answer.waitFor({ timeout: 12_000 });
  return answer.innerText();
}
async function profile(page, focus, callsign) {
  await page.getByRole('button', { name: 'Your profile', exact: true }).click();
  await page.locator('textarea[name=focus]').fill(focus);
  await page.locator('input[name=callsign]').fill(callsign);
  await page.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await page.getByText('Your preferences are saved.', { exact: true }).waitFor({ timeout: 12_000 });
}
async function openHistory(page) {
  const summary = personal(page).locator('summary', { hasText: 'Earlier conversations' });
  await summary.waitFor({ timeout: 12_000 });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (!await summary.evaluate((node) => node.parentElement.open)) await summary.click();
    // Startup profile/history responses can replace this disclosure between pointer events.
    try {
      await personal(page).locator('details[open] > p').first().waitFor({ timeout: 1500 });
      return;
    } catch (error) { if (attempt === 2) throw error; }
  }
}

async function verifyRestart(browser) {
  const roman = await signIn(browser, 'roman');
  const jansen = await signIn(browser, 'jansen');
  for (const { page } of [roman, jansen]) {
    for (const text of [idea, reply, ask, decision, `The pilot is signed ${stamp}`]) await messageBy(page, text).waitFor({ timeout: 12_000 });
  }
  check('restart: both accounts recover the idea, reply, ask, decision, and Jarvis relay', true);
  check('restart: reply keeps its original idea', (await messageBy(jansen.page, reply).locator('blockquote').innerText()).includes(`Pilot onboarding idea ${stamp}`));
  await messageBy(roman.page, ask).getByRole('button', { name: 'Done by Jansen · reopen', exact: true }).waitFor();
  check('restart: completed ask stays completed', true);
  for (const [member, session, focus, callsign, own, other] of [
    ['Roman', roman, romanFocus, 'Roman', privateRoman, privateJansen],
    ['Jansen', jansen, jansenFocus, 'Jay', privateJansen, privateRoman],
  ]) {
    await session.page.getByRole('button', { name: 'Your profile', exact: true }).click();
    await session.page.locator('textarea[name=focus]').waitFor();
    check(`restart: ${member} recovers their own profile`, await session.page.locator('textarea[name=focus]').inputValue() === focus && await session.page.locator('input[name=callsign]').inputValue() === callsign);
    await openHistory(session.page);
    await personal(session.page).locator('details p', { hasText: own }).waitFor({ timeout: 12_000 });
    check(`restart: ${member} recovers their private conversation without the other account’s`, !(await session.page.locator('body').innerText()).includes(other));
  }
  await shot(roman.page, '06-roman-after-restart');
  await shot(jansen.page, '07-jansen-after-restart');
}

const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  if (RESTART) {
    await verifyRestart(browser);
  } else {
  const front = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const frontPage = await front.newPage();
  await frontPage.goto(`${BASE}/login`, { waitUntil: 'commit' });
  await frontPage.getByRole('button', { name: 'Enter HQ', exact: true }).waitFor();
  await shot(frontPage, '01-login-phone');
  const frontOverflow = await frontPage.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check('login fits a 390px phone', frontOverflow <= 0, `${frontOverflow}px overflow`);
  await frontPage.locator('.login-who label', { hasText: 'Jansen' }).click();
  await frontPage.getByLabel('Access code', { exact: true }).fill('definitely-wrong');
  await frontPage.getByRole('button', { name: 'Enter HQ', exact: true }).click();
  await frontPage.locator('.login-error').waitFor();
  const loginError = await frontPage.locator('.login-error').innerText();
  check('wrong access code is refused', /does not match/.test(loginError), loginError);
  await front.close();

  const roman = await signIn(browser, 'roman');
  const jansen = await signIn(browser, 'jansen');
  // Make repeated runs independent of the previous run’s saved personal settings.
  await profile(roman.page, '', 'Roman');
  await profile(jansen.page, '', 'Jansen');
  await nav(roman.page, 'Conversation').click();
  await nav(jansen.page, 'Conversation').click();
  await roman.page.waitForFunction(() => [...document.querySelector('[aria-label="Founders"]').children].some((el) => el.textContent.includes('Jansen') && el.textContent.includes('Online')));
  check('Roman sees Jansen online in the roster', true);
  const crmLink = roman.page.getByRole('link', { name: 'Open AutoInherit CRM' });
  check('CRM entry opens the configured HTTPS site', (await crmLink.getAttribute('href')) === (process.env.HQ_CRM_URL ?? 'https://crm.example.test/crm'));

  await post(roman.page, idea, 'Idea');
  await messageBy(jansen.page, idea).waitFor({ timeout: 12_000 });
  check('Roman’s idea arrives live for Jansen, preserving line breaks', (await messageBy(jansen.page, idea).locator('.team-text').innerText()) === idea);
  const contrast = await messageBy(jansen.page, idea).locator('.team-text').evaluate((node) => {
    const parse = (color) => color.match(/[\d.]+/g).map(Number);
    const layers = [];
    for (let element = node; element; element = element.parentElement) layers.push(parse(getComputedStyle(element).backgroundColor));
    let background = [255, 255, 255];
    for (const layer of layers.reverse()) { const alpha = layer[3] ?? 1; background = background.map((value, i) => layer[i] * alpha + value * (1 - alpha)); }
    const text = parse(getComputedStyle(node).color);
    const foreground = text.slice(0, 3).map((value, i) => value * (text[3] ?? 1) + background[i] * (1 - (text[3] ?? 1)));
    const luminance = (rgb) => rgb.map((value) => { const s = value / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }).reduce((total, value, i) => total + value * [0.2126, 0.7152, 0.0722][i], 0);
    const a = luminance(foreground), b = luminance(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  check('conversation text has accessible contrast against its card', contrast >= 4.5, `${contrast.toFixed(2)}:1`);
  await messageBy(jansen.page, idea).getByRole('button', { name: 'Reply', exact: true }).click();
  await post(jansen.page, reply, 'Note', 'roman');
  await messageBy(roman.page, reply).waitFor({ timeout: 12_000 });
  check('Jansen’s reply retains the original idea as context', (await messageBy(roman.page, reply).locator('blockquote').innerText()).includes(`Pilot onboarding idea ${stamp}`));

  await post(roman.page, ask, 'Ask', 'jansen');
  await jansen.page.getByRole('region', { name: 'Waiting on you' }).getByText(ask, { exact: false }).waitFor({ timeout: 12_000 });
  check('addressed ask appears in Jansen’s Waiting on you', true);
  const needs = await say(jansen.page, 'What does Roman need from me?');
  check('Jarvis reads the addressed ask for Jansen', /ask.*waiting on you, Jansen/i.test(needs) && needs.includes(ask), needs);
  await messageBy(jansen.page, ask).getByRole('button', { name: 'Mark done', exact: true }).click();
  await messageBy(roman.page, ask).getByRole('button', { name: 'Done by Jansen · reopen', exact: true }).waitFor({ timeout: 12_000 });
  check('completing an ask updates Roman’s board live', true);

  await post(jansen.page, decision, 'Decision');
  await nav(roman.page, 'Decisions').click();
  await messageBy(roman.page, decision).waitFor({ timeout: 12_000 });
  check('Decisions view finds the recorded choice', await messageBy(roman.page, decision).count() === 1 && await messageBy(roman.page, idea).count() === 0);
  await nav(roman.page, 'Conversation').click();
  await roman.page.getByRole('searchbox', { name: 'Search conversations' }).fill(`Agreed ${stamp}`);
  await messageBy(roman.page, reply).waitFor();
  check('conversation search finds the reply', await roman.page.locator('.team-msg').count() === 1);
  await roman.page.getByRole('searchbox', { name: 'Search conversations' }).fill('');
  await shot(roman.page, '02-roman-shared-workspace');

  const told = await say(jansen.page, `Tell Roman the pilot is signed ${stamp}`);
  check('Jarvis sends a message on Jansen’s behalf', /Sent to Roman, Jansen/.test(told), told);
  await messageBy(roman.page, `The pilot is signed ${stamp}`).waitFor({ timeout: 12_000 });
  check('Jarvis-posted message reaches Roman live', true);

  await say(roman.page, `Explain ${privateRoman} and help me think it through`);
  await say(jansen.page, `Explain ${privateJansen} and help me think it through`);
  await roman.page.reload({ waitUntil: 'commit' });
  await waitForWorkspace(roman.page);
  await openHistory(roman.page);
  await personal(roman.page).locator('details p', { hasText: privateRoman }).waitFor({ timeout: 12_000 });
  check('Roman’s personal history survives a page reload', true);
  await jansen.page.reload({ waitUntil: 'commit' });
  await waitForWorkspace(jansen.page);
  await openHistory(jansen.page);
  await personal(jansen.page).locator('details p', { hasText: privateJansen }).waitFor({ timeout: 12_000 });
  check('Jansen’s history never includes Roman’s private conversation', !(await jansen.page.locator('body').innerText()).includes(privateRoman));

  await profile(roman.page, romanFocus, 'Roman');
  await profile(jansen.page, jansenFocus, 'Jay');
  await roman.page.reload({ waitUntil: 'commit' });
  await waitForWorkspace(roman.page);
  await roman.page.getByRole('button', { name: 'Your profile', exact: true }).click();
  await roman.page.locator('textarea[name=focus]').waitFor();
  check('Roman’s account restores his own saved focus', await roman.page.locator('textarea[name=focus]').inputValue() === romanFocus);
  await shot(jansen.page, '03-jansen-personal-profile');

  const romanStorageState = await roman.context.storageState();
  await roman.page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await roman.page.waitForURL(`${BASE}/login`, { waitUntil: 'commit' });
  check('sign-out returns to /login', true);
  const signedOutStatus = await roman.page.evaluate(async () => (await fetch('/api/system')).status);
  check('signed-out API request is refused', signedOutStatus === 401, `${signedOutStatus}`);
  // Reuse Roman’s entire browser profile to expose any cross-account localStorage carryover.
  await loginPage(roman.page, 'jansen');
  await roman.page.getByRole('button', { name: 'Your profile', exact: true }).click();
  await roman.page.locator('textarea[name=focus]').waitFor();
  check('same-browser account switch loads Jansen’s profile, not Roman’s', await roman.page.locator('textarea[name=focus]').inputValue() === jansenFocus && await roman.page.locator('input[name=callsign]').inputValue() === 'Jay');
  const switched = await say(roman.page, 'Any messages?');
  check('Jarvis uses Jansen’s personal callsign after account switch', switched.includes('Jay'), switched);
  await openHistory(roman.page);
  check('same-browser switch does not retain Roman’s private history', !(await roman.page.locator('body').innerText()).includes(privateRoman));

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, storageState: await jansen.context.storageState() });
  const phonePage = await phone.newPage();
  observe(phonePage, 'phone');
  await phonePage.goto(BASE, { waitUntil: 'commit' });
  await waitForWorkspace(phonePage);
  await shot(phonePage, '04-jansen-phone-conversation');
  const overflow = await phonePage.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check('shared workspace fits a 390px phone', overflow <= 0, `${overflow}px overflow`);
  await phonePage.getByRole('button', { name: 'Your Jarvis', exact: true }).click();
  await phonePage.locator('#founder-command').waitFor({ state: 'visible' });
  const phoneReply = await say(phonePage, 'Any messages?');
  check('Jarvis remains usable on a phone', phoneReply.includes('Jay'), phoneReply);
  await shot(phonePage, '05-jansen-phone-jarvis');
  const phoneOverflow = await phonePage.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check('personal Jarvis fits a 390px phone', phoneOverflow <= 0, `${phoneOverflow}px overflow`);
  await phone.close();
  if (results.every((result) => result.ok)) {
    writeFileSync(restartPath, JSON.stringify({ base: BASE, stamp, recordedAt: new Date().toISOString(), expected: { idea, reply, ask, decision, privateRoman, privateJansen, romanFocus, jansenFocus }, storageStates: { roman: romanStorageState, jansen: await jansen.context.storageState() } }, null, 2), { mode: 0o600 });
    check('restart fixture saved for verification against an empty data directory', true);
  }
  }
} catch (error) {
  check('E2E flow completes', false, error.stack ?? String(error));
  for (const [index, context] of browser.contexts().entries()) for (const [pageIndex, page] of context.pages().entries()) await shot(page, `failure-${index}-${pageIndex}`).catch(() => undefined);
} finally {
  await browser.close();
}

const relevant = errors.filter((error) => !/THREE\.Clock|WebGL|GPU stall|Failed to load resource: the server responded with a status of (401|429)/.test(error));
check('no browser console errors', relevant.length === 0, relevant.slice(0, 3).join(' | '));
const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed · screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
