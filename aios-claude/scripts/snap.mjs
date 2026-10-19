#!/usr/bin/env node
// Quick visual check: node scripts/snap.mjs <out.png> [waitMs] [url]
// Loads the HUD in headless Chromium, prints console errors, saves a screenshot.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const [out = 'snap.png', wait = '6000', url = process.env.AIOS_URL ?? 'http://127.0.0.1:3330'] = process.argv.slice(2);
const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
const build = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().pop() : undefined;
const exe = build ? join(cache, build, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing') : undefined;
const browser = await chromium.launch({ headless: true, ...(exe && existsSync(exe) ? { executablePath: exe } : {}), args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.log(`[${m.type()}]`, m.text().slice(0, 300)));
page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 400)));
await page.goto(url, { waitUntil: 'load' });
await page.waitForSelector('.topbar', { timeout: 120_000 }).catch(() => console.log('no topbar'));
await page.waitForTimeout(Number(wait));
console.log('topbar visible:', await page.locator('.topbar').isVisible().catch(() => false), '· brain frames:', await page.evaluate(() => window.__aiosBrain?.frames ?? 0));
await page.screenshot({ path: out });
await browser.close();
