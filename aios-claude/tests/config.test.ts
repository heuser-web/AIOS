import { describe, expect, it } from 'vitest';
import { correctTranscript } from '@aios/agents/speech';
import { findRepoRoot, loadConfig, parseConfig, PortfolioService } from '@aios/portfolio';

/**
 * The registry is the allowlist: AutoInherit is the one active project (AutoInherit HQ),
 * every other venture is archived (kept for history, off every surface), and no spoken
 * name could route to two projects. The alias collision here is not hypothetical:
 * "tagdata" once lived on AutoInherit and hijacked every TagData2.0 command.
 */

const config = loadConfig(findRepoRoot(process.cwd()));
const portfolio = new PortfolioService(config);

describe('registry (aios.config.json)', () => {
  it('holds exactly one active project: AutoInherit', () => {
    expect(portfolio.projects.map((p) => p.id)).toEqual(['autoinherit']);
  });

  it('keeps archived entries resolvable by id but off every surface', () => {
    for (const id of ['tagdata2', 'gomojo', 'roblox', 'cleo', 'is101', 'goinvesting', 'aios', 'lifestyle', 'aios-openai']) {
      expect(config.projects.find((p) => p.id === id)?.archived).toBe(true);
      expect(portfolio.project(id)).toBeDefined();
    }
    expect(portfolio.findProject('status on lifestyle')).toBeUndefined();
    expect(portfolio.findProject('status on gomojo')).toBeUndefined();
    expect(portfolio.allowedRoots()).not.toContain(portfolio.project('lifestyle')!.path.replace('~', process.env.HOME ?? ''));
  });
});

describe('spoken-name routing', () => {
  it.each(['tagdata', 'tag data', 'check env drift in TagData2.0'])('"%s" never routes to AutoInherit', (text) => {
    expect(portfolio.findProject(text)).toBeUndefined();
  });

  it.each([
    ['auto inherit', 'autoinherit'],
    ['live switch', 'autoinherit'],
    ['the vault', 'autoinherit'],
    ['status on the crm', 'autoinherit'],
  ])('"%s" → %s', (text, id) => {
    expect(portfolio.findProject(text)?.id).toBe(id);
  });

  it('rejects a config whose spoken names collide across active projects', () => {
    const raw = JSON.parse(JSON.stringify(config)) as { projects: Array<{ id: string; aliases: string[]; archived?: boolean }> };
    raw.projects.find((p) => p.id === 'tagdata2')!.archived = false;
    raw.projects.find((p) => p.id === 'autoinherit')!.aliases.push('tag data');
    expect(() => parseConfig(raw)).toThrow(/collides/);
  });

  it('allows an archived project to keep aliases an active one took over', () => {
    expect(() => parseConfig(JSON.parse(JSON.stringify(config)))).not.toThrow();
  });
});

describe('speech corrections for the split', () => {
  const vocab = config.projects.map((p) => ({ name: p.name, aliases: p.aliases }));
  it.each(['check env drift in tag data two', 'status on tag data 2.0', 'review the uncommitted changes in tagged data'])('canonicalizes "%s"', (said) => {
    expect(correctTranscript(said, vocab)).toContain('TagData2.0');
  });
});

describe('team (AutoInherit HQ)', () => {
  it('is the two founders, running the one active venture', () => {
    expect(config.team?.venture).toBe('autoinherit');
    expect(config.team?.members.map((m) => m.id)).toEqual(['roman', 'jansen']);
    expect(config.team?.local).toBe('roman');
    expect(portfolio.project(config.team!.venture)?.archived).toBe(false);
  });

  it('reads AutoInherit through GitHub when it is not on this machine', () => {
    expect(portfolio.project('autoinherit')?.github).toEqual({ repo: 'heuser-web/LifeSwitch', branch: 'CRM' });
  });

  it('watches only AutoInherit numbers: no investing feed, no Cursor discovery', () => {
    expect(config.feeds.investing).toBeUndefined();
    expect(config.feeds.sales?.project).toBe('autoinherit');
    expect(config.discovery.cursor).toBe(false);
    expect(config.services.map((s) => s.id).sort()).toEqual(['autoinherit-dev', 'ollama']);
  });
});
