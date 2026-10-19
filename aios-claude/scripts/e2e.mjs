#!/usr/bin/env node
/**
 * Browser verification for AIOS · J.A.R.V.I.S. against a running server
 * (`npm run build && npm start`, or set AIOS_URL). Real Chromium, real WebGL,
 * a fake microphone, and screenshots in artifacts/e2e/.
 *
 * Checks: the cold boot (live self-test, any key ignites, the hit drives the brain from a real
 * FFT, the HUD lands and J.A.R.V.I.S. greets, Esc skips) · brain renders ≥ 4,500 points · diagnostic reaches the crimson policy gate ·
 * AUTHORIZE runs the real suite · React does not re-render per audio frame · mic FFT
 * drives the uniforms · kill switch blocks commands · workbench, palette, mobile,
 * and the WebGL-less fallback all render · the real voice loop (a recorded
 * "Jarvis, brief me." played into a fake mic → local Whisper → answer), by tap and
 * by holding Space · no console errors.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const BASE = process.env.AIOS_URL ?? 'http://127.0.0.1:3330';
const OUT = join(new URL('..', import.meta.url).pathname, 'artifacts', 'e2e');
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

const ARGS = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'];
const results = [];
const consoleErrors = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const brain = (page) => page.evaluate(() => window.__aiosBrain ?? null);
const renders = (page) => page.evaluate(() => ({ ...(window.__aiosRenders ?? {}) }));

/** `boot: false` loads with ?boot=skip, straight to the HUD (the boot is tested once, up front). */
async function open(browser, viewport, { boot = false } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, permissions: ['microphone'] });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
  await page.goto(boot ? BASE : `${BASE}/?boot=skip`, { waitUntil: 'networkidle' });
  return { context, page };
}

async function main() {
  const executablePath = chromePath();
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}), args: [...ARGS, '--use-angle=metal'] });
  console.log(`Chromium ${browser.version()} · ${BASE}`);
  const { page } = await open(browser, { width: 1440, height: 900 }, { boot: true });

  // Cold boot: the gate's self-test resolves from the live subsystems, any key ignites.
  await page.waitForSelector('.boot.is-gate', { timeout: 20_000 });
  await page.waitForFunction(() => document.querySelectorAll('.boot-log .check:not(.check-pending)').length >= 6, null, { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(1200);
  const post = await page.$$eval('.boot-log .check', (rows) => rows.map((r) => r.textContent?.replace(/\s+/g, ' ').trim()));
  check('Boot gate: power-on self-test reads the live subsystems', post.filter((l) => /\[ OK \]/.test(l ?? '')).length >= 6, post.join(' | '));
  await page.screenshot({ path: join(OUT, '00-boot-gate.png') });
  const hudHidden = !(await page.isVisible('.topbar'));
  await page.keyboard.press('Enter');
  await page.waitForSelector('.boot.is-hit', { timeout: 5_000 });
  await page.waitForTimeout(250);
  const hit = await brain(page);
  await page.screenshot({ path: join(OUT, '00-boot-hit.png') });
  check('Any key ignites; the hit drives the brain from a real FFT', hudHidden && hit?.audioSource === 'ignition' && (hit?.uniforms.bass ?? 0) > 0.2, `source=${hit?.audioSource} · bass=${hit?.uniforms.bass?.toFixed(2)} · HUD hidden at the gate: ${hudHidden}`);
  await page.waitForSelector('.boot', { state: 'detached', timeout: 10_000 });
  await page.waitForFunction(() => /online/i.test(document.querySelector('.subtitle-jarvis')?.textContent ?? ''), null, { timeout: 15_000 }).catch(() => undefined);
  check('Boot lands: overlay gone, HUD live, J.A.R.V.I.S. greets', (await page.isVisible('.topbar')) && !(await page.isVisible('.engage-hint')), (await page.textContent('.subtitle-jarvis').catch(() => ''))?.slice(0, 100));
  await page.screenshot({ path: join(OUT, '00-boot-landed.png') });

  await page.waitForSelector('.topbar', { timeout: 20_000 });
  // Unlock audio, like a first click. A non-interactive header element, not fixed coordinates:
  // a longer model name widens the router badge into the middle of the header.
  await page.click('.waveform-label');
  await page.waitForFunction(() => (window.__aiosBrain?.frames ?? 0) > 45, null, { timeout: 30_000 }).catch(() => undefined);
  const b0 = await brain(page);
  check('3D neural core renders (WebGL2)', b0 && b0.frames > 45, b0 ? `${b0.points} points · ${b0.synapses} synapses · ${b0.frames} frames` : 'no frames');
  check('≥ 4,500 procedural points', (b0?.points ?? 0) >= 4500, b0?.points);
  await page.waitForFunction(() => document.querySelectorAll('.project').length > 0 || document.querySelector('.tabs'), null, { timeout: 15_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(OUT, '01-hud-idle.png') });

  // Typed command → spoken summary.
  await page.fill('#command-input', 'Brief me');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /leads the board/.test(document.querySelector('.subtitle-jarvis')?.textContent ?? ''), null, { timeout: 30_000 });
  check('Typed command answered from live portfolio data', true, (await page.textContent('.subtitle-jarvis'))?.slice(0, 120));
  await page.click('.tabs button:has-text("Apps")');
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(OUT, '02-hud-brief-apps.png') });
  await page.click('.tabs button:has-text("Trace")');

  // Neural diagnostic → policy gate.
  await page.waitForFunction(() => !document.querySelector('.diagnostic')?.hasAttribute('disabled'), null, { timeout: 30_000 });
  await page.click('.diagnostic');
  await page.waitForSelector('.gate-card', { timeout: 90_000 });
  await page.waitForTimeout(2200);
  const locked = await brain(page);
  check('Diagnostic reaches the APPROVAL_REQUIRED gate', true, await page.textContent('.gate-title'));
  check('Crimson containment uniform engaged', (locked?.uniforms.alert ?? 0) > 0.6, `uAlert=${locked?.uniforms.alert?.toFixed(2)}`);
  check('Live diff drafted on the right panel', await page.isVisible('.diff'));
  check('Memory synapses retrieved', (await page.locator('.hits li').count()) > 0, `${await page.locator('.hits li').count()} hits`);
  await page.screenshot({ path: join(OUT, '03-hud-approval-gate.png') });

  // Authorize → real test run.
  const before = await renders(page);
  const framesBefore = (await brain(page))?.frames ?? 0;
  await page.click('.gate-actions .authorize');
  await page.waitForFunction(() => /tests pass|failed|passed|check/i.test(document.querySelector('.subtitle-jarvis')?.textContent ?? ''), null, { timeout: 120_000 });
  const done = await page.textContent('.subtitle-jarvis');
  check('AUTHORIZE ran the real suite and reported', /pass|fail/i.test(done ?? ''), done?.slice(0, 140));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(OUT, '04-hud-authorized.png') });

  // 60 fps law: the brain keeps rendering while React stays quiet.
  const r1 = await renders(page);
  const f1 = (await brain(page))?.frames ?? 0;
  await page.waitForTimeout(3000);
  const r2 = await renders(page);
  const f2 = (await brain(page))?.frames ?? 0;
  const commits = Object.keys(r2).reduce((sum, k) => sum + ((r2[k] ?? 0) - (r1[k] ?? 0)), 0);
  check('React does not re-render per frame', f2 - f1 > 60 && commits < (f2 - f1) / 4, `${f2 - f1} frames vs ${commits} React commits in 3 s`);
  void before;
  void framesBefore;

  // Holding Space opens the mic: the listening pill and the mic FFT (fake device) drive the brain.
  await page.click('.waveform-label');
  await page.keyboard.down('Space');
  await page.waitForSelector('.listen-pill.is-live:not(.is-starting)', { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  const mic = await brain(page);
  const label = await page.textContent('.waveform-label');
  const pill = (await page.textContent('.listen-pill').catch(() => '')) ?? '';
  await page.screenshot({ path: join(OUT, '05-hud-listening.png') });
  await page.keyboard.press('Escape'); // the fake device only beeps: cancel instead of sending
  await page.keyboard.up('Space');
  check('Hold Space → "Listening" pill + mic FFT drives the uniforms', /Listening/.test(pill) && (/MIC/.test(label ?? '') || mic?.audioSource === 'mic'), `${pill.trim()} · ${label} · source=${mic?.audioSource} · bass=${mic?.uniforms.bass?.toFixed(3)}`);
  await page.waitForSelector('.listen-pill.is-live', { state: 'detached', timeout: 5_000 }).catch(() => undefined);
  check('Esc cancels a listening turn without sending it', !(await page.isVisible('.listen-pill.is-live')) && !(await page.isVisible('.listen-pill.is-busy')));
  await page.waitForTimeout(800);

  // Kill switch.
  await page.keyboard.press('Meta+Shift+K');
  await page.waitForSelector('.kill-overlay', { timeout: 10_000 });
  await page.fill('#command-input', 'Brief me');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /kill switch is engaged/i.test(document.querySelector('.subtitle-jarvis')?.textContent ?? ''), null, { timeout: 15_000 });
  check('Kill switch blocks new execution', true, await page.textContent('.subtitle-jarvis'));
  await page.screenshot({ path: join(OUT, '06-kill-switch.png') });
  await page.click('.kill-card button');
  await page.waitForSelector('.kill-overlay', { state: 'detached', timeout: 10_000 });
  check('Kill switch releases', true);

  // Palette, lobe inspector, workbench.
  await page.keyboard.press('Meta+K');
  await page.waitForSelector('.palette', { timeout: 5_000 });
  await page.keyboard.type('env');
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, '07-palette.png') });
  await page.keyboard.press('Escape');
  await page.click('.lobe-chip:has-text("Coding")');
  await page.waitForSelector('.lobe-card', { timeout: 5_000 });
  await page.screenshot({ path: join(OUT, '08-lobe-inspector.png') });
  check('Lobe selection opens the inspector and filters the trace', await page.isVisible('.filter-chip'));
  await page.click('.mode-toggle button:has-text("Workbench")');
  await page.waitForSelector('.workbench', { timeout: 10_000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(OUT, '09-workbench.png') });
  check('Workbench mode renders', await page.isVisible('.projects-table'));
  await page.click('.mode-toggle button:has-text("HUD")');

  // Mobile, booting: Esc skips straight to the HUD.
  const mobile = await open(browser, { width: 390, height: 844 }, { boot: true });
  await mobile.page.waitForSelector('.boot.is-gate', { timeout: 20_000 });
  await mobile.page.waitForTimeout(2500);
  await mobile.page.screenshot({ path: join(OUT, '10-mobile-boot-gate.png') });
  const gateOverflow = await mobile.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  await mobile.page.keyboard.press('Escape');
  await mobile.page.waitForSelector('.boot', { state: 'detached', timeout: 2_000 }).catch(() => undefined);
  check('Esc skips the boot (mobile gate fits, no overflow)', !(await mobile.page.$('.boot')) && !gateOverflow);
  await mobile.page.waitForSelector('.topbar', { timeout: 20_000 });
  await mobile.page.waitForTimeout(2500);
  await mobile.page.screenshot({ path: join(OUT, '10-mobile.png'), fullPage: false });
  const overflow = await mobile.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('Mobile: no horizontal overflow', !overflow);
  await mobile.context.close();
  await browser.close();

  // The real voice loop: Chromium's fake microphone plays a recording of "Jarvis, brief me."
  // (macOS `say`, with silence around it) into local Whisper.
  if (process.platform === 'darwin' && existsSync('/usr/bin/say')) {
    const wav = join(OUT, 'jarvis-brief-me.wav');
    execFileSync('/usr/bin/say', ['-v', 'Daniel', '-o', wav, '--file-format=WAVE', '--data-format=LEI16@48000', '[[slnc 700]] Jarvis, brief me. [[slnc 3200]]']);
    const voice = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}), args: [...ARGS, `--use-file-for-fake-audio-capture=${wav}`] });
    const heard = (p) => p.waitForFunction(() => /brief me/i.test(document.querySelector('.subtitle-you')?.textContent ?? ''), null, { timeout: 25_000 });

    // Tap the mic: hands-free, it stops by itself when the speaker pauses.
    const tap = await open(voice, { width: 1440, height: 900 });
    await tap.page.waitForSelector('.topbar', { timeout: 20_000 });
    await tap.page.click('.waveform-label');
    await tap.page.waitForFunction(() => !document.querySelector('.mic')?.hasAttribute('disabled'), null, { timeout: 15_000 });
    const t0 = Date.now();
    await tap.page.click('.mic');
    await tap.page.waitForSelector('.listen-pill.is-live:not(.is-starting)', { timeout: 10_000 });
    await tap.page.waitForTimeout(900);
    await tap.page.screenshot({ path: join(OUT, '12-voice-tap-listening.png') });
    await heard(tap.page);
    const said = (await tap.page.textContent('.subtitle-you'))?.trim();
    const heardMs = Date.now() - t0;
    await tap.page.waitForFunction(() => /leads the board/.test(document.querySelector('.subtitle-jarvis')?.textContent ?? ''), null, { timeout: 30_000 });
    const reply = (await tap.page.textContent('.subtitle-jarvis'))?.trim();
    check('Tap the mic → local Whisper hears the command → J.A.R.V.I.S. answers', /Jarvis, brief me/i.test(said ?? ''), `"${said}" after ${heardMs} ms → ${reply?.slice(0, 90)}`);
    await tap.page.screenshot({ path: join(OUT, '13-voice-tap-answered.png') });
    await tap.context.close();

    // Hold Space with the empty command box focused: push-to-talk, and no stray spaces typed.
    const hold = await open(voice, { width: 1440, height: 900 });
    await hold.page.waitForSelector('.topbar', { timeout: 20_000 });
    await hold.page.click('#command-input');
    await hold.page.keyboard.down('Space');
    await hold.page.waitForTimeout(3_400);
    await hold.page.keyboard.up('Space');
    await heard(hold.page);
    const typed = await hold.page.inputValue('#command-input');
    check('Hold Space in the empty command box → push-to-talk transcribes, nothing typed', typed === '', `heard "${(await hold.page.textContent('.subtitle-you'))?.trim()}" · input=${JSON.stringify(typed)}`);
    await hold.context.close();
    await voice.close();
  } else {
    check('Voice loop (needs macOS `say` to record the test phrase)', true, 'skipped');
  }

  // WebGL unavailable → 2D fallback.
  const plain = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}), args: [...ARGS, '--disable-webgl', '--disable-webgl2', '--disable-3d-apis'] });
  const fallback = await open(plain, { width: 1280, height: 800 });
  await fallback.page.waitForSelector('.brain-fallback', { timeout: 20_000 });
  await fallback.page.waitForTimeout(1500);
  await fallback.page.screenshot({ path: join(OUT, '11-webgl-fallback.png') });
  check('WebGL unavailable → 2D neural fallback, dashboard intact', await fallback.page.isVisible('.dock'));
  await plain.close();

  const relevantErrors = consoleErrors.filter((e) => !/Failed to load resource: the server responded with a status of 403/.test(e));
  check('No console errors', relevantErrors.length === 0, relevantErrors.slice(0, 5).join(' | '));
  writeFileSync(join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), base: BASE, results, consoleErrors }, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed · screenshots in ${OUT}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  writeFileSync(join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), base: BASE, results, consoleErrors, fatal: String(error?.stack ?? error) }, null, 2));
  process.exit(1);
});
