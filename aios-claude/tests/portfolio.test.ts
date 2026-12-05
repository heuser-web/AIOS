import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  activityScore,
  analyzeEnvDrift,
  buildEnvTemplatePatch,
  daysUntil,
  encodeClaudeProjectDir,
  extractEnvReferences,
  isSecretPath,
  localDate,
  localStamp,
  parseEnvTemplateKeys,
  parsePlanningState,
  parsePorcelainZ,
  runCommand,
  sanitizeRemote,
  unifiedDiff,
} from '@aios/portfolio';

const root = mkdtempSync(join(tmpdir(), 'aios-portfolio-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('git porcelain', () => {
  it('parses branch tracking, renames and untracked entries', () => {
    const out = ['## CRM...autoinherit/CRM [ahead 2, behind 1]', ' M frontend/app/page.tsx', 'R  new name.ts', 'old name.ts', '?? .codex/', 'UU merge.ts', 'A  added.ts', ''].join('\0');
    const s = parsePorcelainZ(out);
    expect(s).toMatchObject({ branch: 'CRM', upstream: 'autoinherit/CRM', ahead: 2, behind: 1 });
    expect(s.files.map((f) => [f.kind, f.path])).toEqual([
      ['modified', 'frontend/app/page.tsx'],
      ['renamed', 'new name.ts'],
      ['untracked', '.codex/'],
      ['conflicted', 'merge.ts'],
      ['added', 'added.ts'],
    ]);
    expect(s.files[1]?.origPath).toBe('old name.ts');
    expect(parsePorcelainZ('## No commits yet on main\0').branch).toBe('main');
    expect(parsePorcelainZ('## HEAD (no branch)\0').detached).toBe(true);
  });

  it('strips credentials from remotes', () => {
    expect(sanitizeRemote('https://user:token@github.com/heuser-web/LifeSwitch.git')).toBe('https://github.com/heuser-web/LifeSwitch.git');
  });
});

describe('GSD planning state', () => {
  it('reads frontmatter, key dates, open questions and the next step', () => {
    const md = [
      '---', 'milestone_name: AutoInherit CRM — Sales Core', 'status: complete', 'progress:', '  completed_phases: 10', '  total_phases: 10', '  percent: 100', '---', '',
      '## Key Dates', '', '- Kill-criterion date: 2026-12-14', '- First usable sales loop (Phases 18–20): target about 2026-10-24', '',
      '## Open Questions (do not block planning)', '', '- Is production Atlas on the Free tier (no backups)?', '',
      '**Stopped At:** Milestone v2.0 complete. Next: the founders import the real lead list. Counsel items stay open.',
    ].join('\n');
    const p = parsePlanningState(md, 'STATE.md');
    expect(p).toMatchObject({ milestone: 'AutoInherit CRM — Sales Core', status: 'complete', percent: 100, completedPhases: 10, totalPhases: 10 });
    expect(p.keyDates).toEqual([
      { label: 'Kill-criterion date', date: '2026-12-14', approximate: false, line: 12 },
      { label: 'First usable sales loop (Phases 18–20)', date: '2026-10-24', approximate: true, line: 13 },
    ]);
    expect(p.openQuestions[0]?.text).toContain('Free tier');
    expect(p.stoppedAt).toContain('Next: the founders import the real lead list');
  });

  it('counts calendar days', () => {
    expect(daysUntil('2026-12-14', new Date(2026, 9, 17, 23, 30))).toBe(58);
    expect(daysUntil('2026-10-17', new Date(2026, 9, 17, 1))).toBe(0);
  });
});

describe('env drift', () => {
  it('finds direct, bracket, aliased, destructured and Vite env reads', () => {
    const src = [
      'const a = process.env.API_TOKEN;',
      "const b = process.env['DB_URL'];",
      'const env = process.env;',
      'const c = env.CRM_AI_PROVIDER;',
      'const { STRIPE_KEY, PORT: port = 3000 } = process.env;',
      'const d = import.meta.env.VITE_MAP_KEY;',
      'const model = process.env.AI_SORT_MODEL ?? "qwen2.5:7b";',
    ].join('\n');
    const refs = extractEnvReferences(src, 'src/app.ts');
    expect(refs.map((r) => r.key).sort()).toEqual(['AI_SORT_MODEL', 'API_TOKEN', 'CRM_AI_PROVIDER', 'DB_URL', 'PORT', 'STRIPE_KEY', 'VITE_MAP_KEY']);
    expect(refs.find((r) => r.key === 'AI_SORT_MODEL')?.defaultValue).toBe('qwen2.5:7b');
    expect(refs.find((r) => r.key === 'CRM_AI_PROVIDER')?.line).toBe(4);
  });

  it('builds a template patch that git applies cleanly', () => {
    const project = join(root, 'drift');
    mkdirSync(join(project, 'src'), { recursive: true });
    writeFileSync(join(project, 'src', 'drafts.ts'), ['/**', ' * `CRM_AI_PROVIDER` picks the model: ollama or anthropic.', ' */', 'const env = process.env;', 'export const p = env.CRM_AI_PROVIDER;', 'export const k = env.ANTHROPIC_API_KEY;', 'export const n = process.env.NODE_ENV;', 'export const m = process.env.AI_SORT_MODEL ?? "qwen2.5:7b";', ''].join('\n'));
    writeFileSync(join(project, '.env.example'), '# Database\nMONGODB_URI=\n# AI_SORT_MODEL documented? no\n');
    execFileSync('git', ['init', '-q'], { cwd: project });
    expect(parseEnvTemplateKeys('FOO=1\n# BAR=2\nexport BAZ=3\n')).toEqual(['FOO', 'BAR', 'BAZ']);
    const report = analyzeEnvDrift(project, '.env.example', ['src']);
    expect(report.platform).toContain('NODE_ENV');
    expect(report.missing.map((m) => m.key).sort()).toEqual(['AI_SORT_MODEL', 'ANTHROPIC_API_KEY', 'CRM_AI_PROVIDER']);
    expect(report.missing.find((m) => m.key === 'CRM_AI_PROVIDER')?.hint).toBe('CRM_AI_PROVIDER picks the model: ollama or anthropic.');
    expect(report.missing.find((m) => m.key === 'ANTHROPIC_API_KEY')?.category).toBe('secret');
    const patch = buildEnvTemplatePatch(project, report, { repoRelativeTemplate: '.env.example', date: '2026-10-17' });
    expect(patch?.patch).toContain('+CRM_AI_PROVIDER=');
    expect(patch?.patch).toContain('+# AI_SORT_MODEL=qwen2.5:7b');
    writeFileSync(join(root, 'drift.patch'), patch?.patch ?? '');
    execFileSync('git', ['apply', '--check', join(root, 'drift.patch')], { cwd: project });
  });
});

describe('unified diff', () => {
  it('produces git-applicable hunks, including the no-newline marker', () => {
    const dir = join(root, 'diff');
    mkdirSync(dir, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: dir });
    const before = 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj';
    const after = 'a\nB\nc\nd\ne\nf\ng\nh\ni\nj\nk\n';
    writeFileSync(join(dir, 'f.txt'), before);
    const patch = unifiedDiff(before, after, 'f.txt');
    expect(patch).toContain('\\ No newline at end of file');
    expect(patch.match(/^@@/gm)).toHaveLength(2);
    writeFileSync(join(dir, 'p.patch'), patch);
    execFileSync('git', ['apply', join(dir, 'p.patch')], { cwd: dir });
    expect(execFileSync('cat', [join(dir, 'f.txt')]).toString()).toBe(after);
    expect(unifiedDiff('same\n', 'same\n', 'f.txt')).toBe('');
  });
});

describe('guards and activity', () => {
  it('refuses secrets, foreign directories and non-allowlisted binaries', async () => {
    expect(isSecretPath('.env')).toBe(true);
    expect(isSecretPath('frontend/.env.local')).toBe(true);
    expect(isSecretPath('frontend/.env.local.example')).toBe(false);
    expect(isSecretPath('keys/server.pem')).toBe(true);
    await expect(runCommand('git', ['status'], { cwd: tmpdir(), allowedRoots: [join(root, 'drift')] })).rejects.toThrow(/outside the registered projects/);
    await expect(runCommand('rm' as 'git', ['-rf', '/'], { cwd: root, allowedRoots: [root] })).rejects.toThrow(/not allowlisted/);
    const ok = await runCommand('git', ['--version'], { cwd: root, allowedRoots: [root] });
    expect(ok.code).toBe(0);
  });

  it('encodes Claude project folders and scores activity', () => {
    expect(encodeClaudeProjectDir('/Users/romansmac/TagDataLatest/TagData_fullstack')).toBe('-Users-romansmac-TagDataLatest-TagData-fullstack');
    expect(encodeClaudeProjectDir('/Users/romansmac/GoMojo.../gomojo-beta')).toBe('-Users-romansmac-GoMojo----gomojo-beta');
    const now = Date.now();
    expect(activityScore({ sessions: 44, commits30d: 7, lastTouchedAt: now }, now)).toBeGreaterThan(activityScore({ sessions: 2, commits30d: 4, lastTouchedAt: now - 9 * 86_400_000 }, now));
  });
});

describe('local calendar dates', () => {
  it('uses the local day, not UTC (which is already tomorrow on a Pacific evening)', () => {
    const lateEvening = new Date(2026, 9, 18, 23, 30);
    expect(localDate(lateEvening)).toBe('2026-10-18');
    expect(localStamp(lateEvening)).toBe('2026-10-18 23:30');
    expect(localStamp(new Date(2026, 0, 2, 7, 5))).toBe('2026-01-02 07:05');
  });
});
