import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PortfolioService, analyzeEnvDrift, buildEnvTemplatePatch, expandHome, loadConfig } from '@aios/portfolio';

/**
 * Live checks against the owner's real projects (read-only). Each test skips
 * itself when the project is not on this machine, so CI elsewhere stays green.
 */
const repoRoot = join(__dirname, '..');
const config = loadConfig(repoRoot);
const autoinherit = config.projects.find((p) => p.id === 'autoinherit');
const autoinheritRoot = autoinherit ? expandHome(autoinherit.path) : '';
const hasAutoInherit = Boolean(autoinherit && existsSync(autoinheritRoot));

describe('live portfolio (read-only)', () => {
  it('builds a snapshot of every active project; archived entries stay out', async () => {
    const service = new PortfolioService(config);
    const snapshot = await service.snapshot(true);
    expect(snapshot.projects).toHaveLength(service.projects.length);
    const archived = config.projects.filter((p) => p.archived).map((p) => p.id);
    expect(archived.length).toBeGreaterThan(0);
    for (const id of archived) expect(snapshot.projects.find((p) => p.id === id)).toBeUndefined();
    for (const project of snapshot.projects) expect(project.activity.rank).toBeGreaterThan(0);
    if (process.env.AIOS_PRINT) {
      for (const p of snapshot.projects) {
        console.log(`#${p.activity.rank} ${p.name.padEnd(22)} score=${p.activity.score} sessions=${p.activity.claudeSessions} commits30d=${p.git?.commits30d ?? '-'} branch=${p.git?.branch ?? '-'} dirty=${p.git?.dirty ?? '-'}`);
      }
      console.log(snapshot.deadlines.map((d) => `${d.label}: ${d.date} (${d.daysLeft}d)`).join('\n'));
      console.log(snapshot.services.map((s) => `${s.name}: ${s.ok ? 'up' : 'down'} ${s.latencyMs ?? ''}ms ${s.detail ?? ''}`).join('\n'));
    }
  }, 60_000);

  it.skipIf(!hasAutoInherit)('finds the undocumented CRM AI keys in AutoInherit and builds an applicable patch', () => {
    const env = autoinherit?.env;
    expect(env).toBeDefined();
    if (!env) return;
    const report = analyzeEnvDrift(autoinheritRoot, env.template, env.scan);
    const missing = report.missing.map((m) => m.key);
    if (process.env.AIOS_PRINT) {
      console.log(JSON.stringify(report.missing.map((m) => ({ key: m.key, category: m.category, hint: m.hint, ref: `${m.refs[0]?.file}:${m.refs[0]?.line}`, def: m.defaultValue })), null, 2));
    }
    expect(report.templateExists).toBe(true);
    expect(report.platform).toContain('NODE_ENV');
    const patch = buildEnvTemplatePatch(autoinheritRoot, report, { repoRelativeTemplate: env.template, date: '2026-10-17' });
    if (process.env.AIOS_PRINT && patch) console.log(patch.patch);
    // The keys the CRM launch checklist tells the founders to set, which the template lacks today.
    if (!report.documented.includes('CRM_AI_PROVIDER')) {
      expect(missing).toContain('CRM_AI_PROVIDER');
      expect(patch?.patch).toContain('+CRM_AI_PROVIDER=');
    }
  });
});
