import { describe, expect, it } from 'vitest';
import { correctTranscript } from '@aios/agents/speech';
import { findRepoRoot, loadConfig, parseConfig, PortfolioService } from '@aios/portfolio';

/**
 * The registry is the allowlist: exactly 8 active projects, archived entries off
 * every surface, and no spoken name that could route to two projects. The alias
 * collision here is not hypothetical: "tagdata" once lived on LifeSwitch and
 * hijacked every TagData2.0 command.
 */

const config = loadConfig(findRepoRoot(process.cwd()));
const portfolio = new PortfolioService(config);

describe('registry (aios.config.json)', () => {
  it('holds exactly the 8 active projects, in registry order', () => {
    expect(portfolio.projects.map((p) => p.id)).toEqual(['lifeswitch', 'tagdata2', 'gomojo', 'roblox', 'cleo', 'is101', 'goinvesting', 'aios']);
  });

  it('keeps archived entries resolvable by id but off every surface', () => {
    for (const id of ['lifestyle', 'aios-openai']) {
      expect(config.projects.find((p) => p.id === id)?.archived).toBe(true);
      expect(portfolio.project(id)).toBeDefined();
    }
    expect(portfolio.findProject('status on lifestyle')).toBeUndefined();
    expect(portfolio.allowedRoots()).not.toContain(portfolio.project('lifestyle')!.path.replace('~', process.env.HOME ?? ''));
  });
});

describe('spoken-name routing', () => {
  it.each([
    ['tagdata', 'tagdata2'],
    ['tag data', 'tagdata2'],
    ['check env drift in TagData2.0', 'tagdata2'],
    ['life switch', 'lifeswitch'],
    ['the vault', 'lifeswitch'],
    ['status on the crm', 'lifeswitch'],
  ])('"%s" → %s', (text, id) => {
    expect(portfolio.findProject(text)?.id).toBe(id);
  });

  it('rejects a config whose spoken names collide across active projects', () => {
    const raw = JSON.parse(JSON.stringify(config)) as { projects: Array<{ id: string; aliases: string[] }> };
    raw.projects.find((p) => p.id === 'lifeswitch')!.aliases.push('tag data');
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
