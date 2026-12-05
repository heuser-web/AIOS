import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * A founder's Mac linked to the hosted HQ: one board, one set of shared notes. The HQ side is
 * the real /api/link route over a real hosted runtime; the Mac side is a real local runtime
 * whose fetch reaches that route in memory. GitHub is faked for both.
 */

process.env.AIOS_HOSTED = '1';
// This integration fixture persists to a throwaway disk; production uses MongoDB readiness.
process.env.AIOS_PERSISTENT_DISK = '1';
process.env.AIOS_SESSION_SECRET = 'z'.repeat(48);
process.env.AIOS_ACCESS_ROMAN = 'roman-correct-horse';
process.env.AIOS_ACCESS_JANSEN = 'jansen-battery-staple';

const { BrainEventSchema, createRuntime } = await import('@aios/agents');
type Runtime = ReturnType<typeof createRuntime>;

const github: typeof fetch = async (input) => {
  const url = new URL(String(input));
  if (url.pathname.endsWith('/commits') || url.pathname.endsWith('/pulls')) return Response.json([]);
  return new Response('', { status: 404 });
};

function repoWithoutCheckout(): string {
  const dir = mkdtempSync(join(tmpdir(), 'aios-link-repo-'));
  const config = JSON.parse(readFileSync(join(__dirname, '..', 'aios.config.json'), 'utf8')) as { projects: Array<{ id: string; path: string }> };
  config.projects.find((p) => p.id === 'autoinherit')!.path = '/nonexistent/AutoInherit';
  writeFileSync(join(dir, 'aios.config.json'), JSON.stringify(config));
  return dir;
}

const dirs: string[] = [];
const temp = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const env = { PATH: process.env.PATH, OLLAMA_HOST: 'http://127.0.0.1:9', AIOS_EMBED_MODEL: 'off' };
const hqRepo = repoWithoutCheckout();
const macRepo = repoWithoutCheckout();
dirs.push(hqRepo, macRepo);
const hq: Runtime = createRuntime({ repoRoot: hqRepo, dataDir: temp('aios-link-hq-'), hosted: true, fetchImpl: github, env });

// The HQ's route handlers serve the hosted runtime, as on Render.
const holder = globalThis as typeof globalThis & { __aiosRuntime?: Runtime; __aiosRuntimeFactory?: typeof createRuntime };
holder.__aiosRuntime = hq;
holder.__aiosRuntimeFactory = createRuntime;
const route = await import('@/app/api/link/route');

let code = 'roman-correct-horse';
const hqFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  if (!url.startsWith('https://hq.test/')) return github(input, init);
  const request = new Request(url, init);
  const handler = request.method === 'GET' ? route.GET : request.method === 'POST' ? route.POST : route.PUT;
  return handler(request);
};

let mac: Runtime;
beforeAll(async () => {
  mac = createRuntime({ repoRoot: macRepo, dataDir: temp('aios-link-mac-'), hosted: false, fetchImpl: hqFetch, env: { ...env, AIOS_HQ_URL: 'https://hq.test/', AIOS_HQ_CODE: code } });
  mac.link?.stop();
  await mac.link?.sync();
});

async function ask(runtime: Runtime, member: string | null, text: string, callsign: string): Promise<string> {
  const events: unknown[] = [];
  const orchestrator = member ? runtime.orchestratorFor(member) : runtime.orchestrator;
  await orchestrator.run({ text, source: 'text', callsign }, (e) => events.push(BrainEventSchema.parse(e)), new AbortController().signal);
  return events.filter((e): e is { type: 'say'; text: string } => (e as { type: string }).type === 'say').map((e) => e.text).join(' ');
}

describe('a Mac linked to the hosted HQ', () => {
  it('is linked as its local founder', () => {
    expect(mac.link).not.toBeNull();
    expect(mac.link?.state.ok).toBe(true);
    expect(mac.config.team?.local).toBe('roman');
  });

  it("posts from the Mac land on the HQ's board", async () => {
    const said = await ask(mac, null, 'Tell Jansen the demo is Thursday at ten', 'Boss');
    expect(said).toMatch(/^Sent to Jansen, Boss\./);
    expect(hq.team!.list().at(-1)).toMatchObject({ from: 'roman', to: 'jansen', text: 'The demo is Thursday at ten', via: 'mac' });
  });

  it("the HQ's posts reach the Mac, and are announced there", async () => {
    const heard: string[] = [];
    const stop = mac.team!.subscribe((c) => c.change === 'posted' && heard.push(c.message.text));
    await ask(hq, 'jansen', 'Ask Roman to send the pilot terms', 'Jansen');
    await mac.link!.sync();
    stop();
    expect(heard).toEqual(['Send the pilot terms']);
    expect(await ask(mac, null, 'What does Jansen need from me?', 'Boss')).toMatch(/^One ask waiting on you, Boss\. The oldest, from Jansen just now: Send the pilot terms\./);
  });

  it('closing an ask on the Mac closes it on the HQ', async () => {
    const pending = mac.team!.list().find((m) => m.kind === 'ask' && !m.done)!;
    await mac.teamOps!.setDone(pending.id, 'roman', true);
    expect(hq.team!.list().find((m) => m.id === pending.id)?.done?.by).toBe('roman');
  });

  it('notes taught on either side are shared, with who taught them', async () => {
    expect(await ask(mac, null, 'Remember that the Henderson firm prefers morning calls', 'Boss')).toBe("Noted, Boss. Jansen's J.A.R.V.I.S. knows it too.");
    const onHq = hq.memory.list({ tier: 'semantic' }).find((r) => r.text.includes('Henderson firm prefers morning calls'))!;
    expect(onHq.tags).toEqual(expect.arrayContaining(['remembered', 'actor:roman', 'user-note']));
    expect(onHq.title).toBe('Note from Roman');

    await ask(hq, 'jansen', 'Remember that the Reno firm wants a paid pilot', 'Jansen');
    await mac.link!.sync();
    const onMac = mac.memory.list({ tier: 'semantic' }).find((r) => r.text.includes('Reno firm wants a paid pilot'));
    expect(onMac?.tags).toEqual(expect.arrayContaining(['hq-note', 'actor:jansen']));
    expect(await ask(mac, null, 'What do you remember about the Reno firm?', 'Boss')).toMatch(/Reno firm wants a paid pilot/);
  });

  it('shows the Mac founder online on the HQ while a HUD is open there', async () => {
    expect(hq.team!.online()).not.toContain('roman');
    const close = mac.scheduler.subscribe(() => undefined);
    await mac.link!.sync();
    close();
    expect(hq.team!.online()).toContain('roman');
  });

  it('refuses a wrong code, and says so instead of pretending to share', async () => {
    const stranger = createRuntime({ repoRoot: macRepo, dataDir: temp('aios-link-bad-'), hosted: false, fetchImpl: hqFetch, env: { ...env, AIOS_HQ_URL: 'https://hq.test', AIOS_HQ_CODE: 'not-the-code' } });
    stranger.link?.stop();
    expect(await stranger.link?.sync()).toBe(false);
    expect(stranger.link?.state.detail).toMatch(/does not match/);
    expect(await ask(stranger, null, 'Remember that this should not be shared', 'Boss')).toBe("Noted on this Mac only, Boss: the HQ didn't answer, so it isn't shared yet.");
    expect(hq.memory.list({ tier: 'semantic' }).some((r) => r.text.includes('should not be shared'))).toBe(false);
    code = 'roman-correct-horse';
  });
});
