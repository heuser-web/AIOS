import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DOSSIER_IDS, DOSSIERS, dossierContext, dossiersMentioned } from '@aios/agents/dossiers';
import { COMMAND_EXAMPLES, parseIntent, spokenMembers } from '@aios/agents/intents';
import { buildCounselPrompt, buildSystemPrompt, COUNSEL_RULES } from '@aios/agents/persona';
import { PLAYBOOK, PLAYBOOK_CATEGORIES, playbookFor, playbookMarkdown } from '@aios/agents/playbook';
import { splitCounsel } from '@aios/agents';

interface ConfigProject {
  id: string;
  name: string;
  aliases: string[];
  archived?: boolean;
}

interface ConfigFile {
  projects: ConfigProject[];
  team: { members: Array<{ id: string; name: string; fullName?: string; aliases: string[] }> };
}

const config = JSON.parse(readFileSync(new URL('../aios.config.json', import.meta.url), 'utf8')) as ConfigFile;

/** The same matcher the portfolio uses, over the real aios.config.json's active projects, so the playbook is tested against the owner's own nouns. */
function realFindProject(): (text: string) => string | undefined {
  const normalize = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return (text) => {
    const haystack = ` ${normalize(text)} `;
    const squashed = haystack.replace(/\s+/g, '');
    let best: { id: string; length: number } | undefined;
    for (const project of config.projects.filter((p) => !p.archived)) {
      for (const name of [project.name, project.id, ...project.aliases]) {
        const needle = normalize(name);
        if (!needle) continue;
        const hit = haystack.includes(` ${needle} `) || squashed.includes(needle.replace(/\s+/g, ''));
        if (hit && (!best || needle.length > best.length)) best = { id: project.id, length: needle.length };
      }
    }
    return best?.id;
  };
}

const findProject = realFindProject();
const members = spokenMembers(config.team.members);
const parse = (text: string) => parseIntent(text, { findProject, members });

describe('playbook', () => {
  it('has well over seventy unique AutoInherit prompts across every category', () => {
    const says = PLAYBOOK.map((p) => p.say);
    expect(says.length).toBeGreaterThan(70);
    expect(new Set(says.map((s) => s.toLowerCase())).size).toBe(says.length);
    for (const category of PLAYBOOK_CATEGORIES) expect(PLAYBOOK.some((p) => p.category === category)).toBe(true);
    for (const p of PLAYBOOK) expect(p.why.length).toBeGreaterThan(12);
  });

  it.each(PLAYBOOK.map((p) => [p.say, p] as const))('“%s” parses to the command it promises', (_say, entry) => {
    const intent = parse(entry.say);
    expect(intent.kind).toBe(entry.kind);
    if (entry.project && 'project' in intent) expect(intent.project).toBe(entry.project);
  });

  it('every command example still parses as advertised', () => {
    for (const example of COMMAND_EXAMPLES) expect(parse(example.say).kind).toBe(example.kind);
  });

  it('is AutoInherit-only: nothing about an archived venture ships to the shared HQ', () => {
    expect(playbookFor('autoinherit')).toHaveLength(PLAYBOOK.length);
    const text = PLAYBOOK.map((p) => `${p.say} ${p.why}`).join(' ').toLowerCase();
    for (const word of ['gomojo', 'romey', 'investor council', 'alpaca', 'roblox', 'cleo', 'reno launch', 'tagdata']) expect(text).not.toContain(word);
    for (const example of COMMAND_EXAMPLES) expect(`${example.say} ${example.hint}`.toLowerCase()).not.toMatch(/gomojo|roblox|investor|cleo/);
  });

  it('renders as Markdown', () => {
    const md = playbookMarkdown();
    expect(md).toContain('# J.A.R.V.I.S. playbook');
    for (const category of PLAYBOOK_CATEGORIES) expect(md).toContain(`## ${category}`);
    expect(md).toContain('Should I keep building the CRM or start selling?');
  });
});

describe('counsel grammar', () => {
  it.each([
    ['Should I keep building the CRM or start selling?', 'autoinherit'],
    ['Push back on my plan to add vault features', undefined],
    ['Is it worth cold calling before the counsel session?', undefined],
    ['What do you think about the attorney pilot?', undefined],
    ["Jarvis, what's your honest take on AutoInherit pricing?", 'autoinherit'],
    ['Would you ship the will templates unreviewed?', undefined],
    ['Give me a second opinion on the pilot size', undefined],
    ['Should we merge the CRM branch to main today?', 'autoinherit'],
  ])('%s → counsel', (text, project) => {
    const intent = parse(text);
    expect(intent.kind).toBe('counsel');
    if (project) expect('project' in intent ? intent.project : undefined).toBe(project);
  });

  it('never steals a command that already has an owner', () => {
    expect(parse('What should I focus on today?').kind).toBe('focus');
    expect(parse('Should I run the AutoInherit tests?').kind).toBe('run_tests');
    expect(parse('How many days until the kill criterion?').kind).toBe('deadlines');
    expect(parse('Is the AutoInherit dev server up?').kind).toBe('services');
    expect(parse('Review the uncommitted changes in AutoInherit').kind).toBe('review_changes');
    expect(parse('Tell me a joke about compilers').kind).toBe('ask');
    // Archived ventures are no longer projects the grammar can route to.
    expect(parse('Status on GoMojo').kind).not.toBe('project_status');
  });

  it('opens the playbook, for one venture or all', () => {
    expect(parse('What can I ask about AutoInherit?')).toEqual({ kind: 'playbook', project: 'autoinherit' });
    expect(parse('Show me the playbook')).toEqual({ kind: 'playbook' });
    expect(parse('what can you do')).toEqual({ kind: 'help' });
  });
});

describe('counsel parsing', () => {
  it('speaks the verdict, reason and next action and keeps the rest for the panel', () => {
    const parts = splitCounsel(['VERDICT: Sell first.', 'WHY: The sales loop lands on 2026-10-24.', 'CONDITION: A paying firm would change this.', 'RISKS:', '- The CRM is uncommitted', '- Pilot pricing is open', 'NEXT: Commit the CRM today.'].join('\n'));
    expect(parts.verdict).toBe('Sell first.');
    expect(parts.spoken).toBe('Sell first. The sales loop lands on 2026-10-24. Commit the CRM today.');
    expect(parts.written).toContain('Risks:\n- The CRM is uncommitted\n- Pilot pricing is open');
    expect(parts.written).toContain('Condition: A paying firm would change this.');
  });

  it('degrades gracefully when the model ignores the format', () => {
    const parts = splitCounsel('Honestly, sell. The date is close. Build later. And a fourth sentence.');
    expect(parts.verdict).toBeNull();
    expect(parts.spoken).toBe('Honestly, sell. The date is close. Build later.');
    expect(parts.written).toContain('fourth sentence');
  });
});

describe('persona stance', () => {
  it('bakes the counsel rules into every system prompt and the counsel shape into the counsel prompt', () => {
    const prompt = buildSystemPrompt({ callsign: 'Boss', owner: 'Roman', now: new Date(2026, 9, 19, 23, 30) });
    expect(prompt).toContain('Today is 2026-10-19');
    expect(prompt).toContain('not a yes-man and not a contrarian');
    expect(prompt).toContain('Lead with your verdict');
    expect(prompt).toContain('End with one concrete action');
    for (const line of COUNSEL_RULES) expect(prompt).toContain(line);
    expect(prompt).toContain('Vocal Brevity Law');
    const counsel = buildCounselPrompt({ callsign: 'Boss', owner: 'Roman' });
    expect(counsel).toContain('VERDICT:');
    expect(counsel).toContain('NEXT:');
  });

  it('knows which founder it is speaking with on a shared HQ, and serves the company', () => {
    const prompt = buildSystemPrompt({ callsign: 'Jansen', owner: 'Jansen', team: { name: 'AutoInherit HQ', venture: 'AutoInherit', founders: ['Roman Heuser', 'Jansen Whistler'] }, hosted: true });
    expect(prompt).toContain('chief of staff to the founders of AutoInherit (Roman Heuser and Jansen Whistler)');
    expect(prompt).toContain('You are speaking with Jansen');
    expect(prompt).toContain('Serve the company, not one founder');
    expect(prompt).not.toContain('running locally on their Mac');
    expect(prompt).not.toMatch(/paper-only|Gemini/);
  });
});

describe('dossiers', () => {
  it('covers every configured project and stays inside a local model window', () => {
    for (const project of config.projects) if (project.id !== 'aios-openai') expect(DOSSIER_IDS).toContain(project.id);
    for (const d of DOSSIERS) {
      expect(d.oneLiner.length).toBeGreaterThan(40);
      expect(d.northStar.length).toBeGreaterThan(20);
      expect(d.sources.length).toBeGreaterThan(0);
    }
    const focused = dossierContext({ focus: ['autoinherit'] });
    expect(focused).toContain('## AutoInherit');
    expect(focused).toContain('2026-12-14');
    expect(focused).toContain('Other ventures:');
    expect(focused.length).toBeLessThanOrEqual(9_000);
    const compact = dossierContext({ focus: [], budgetChars: 4_500 });
    expect(compact).not.toContain('## ');
    expect(compact.length).toBeLessThanOrEqual(4_500);
  });

  it('puts only active ventures into a prompt', () => {
    const hq = dossierContext({ focus: ['autoinherit'], active: ['autoinherit'] });
    expect(hq).toContain('## AutoInherit');
    expect(hq).toContain('Jansen Whistler');
    expect(hq).not.toContain('Other ventures');
    expect(hq).not.toMatch(/GoMojo|Investor Council|Roblox/);
    expect(dossierContext({ focus: [], active: ['autoinherit'], budgetChars: 4_500 })).not.toMatch(/GoMojo|Investor Council/);
  });

  it('resolves the ventures a question names through the real aliases', () => {
    expect(dossiersMentioned('Should I spend tomorrow on GoMojo or AutoInherit?', findProject, ['autoinherit'])).toEqual(['autoinherit']);
    expect(dossiersMentioned('How is the auto inherit pipeline?', findProject, ['autoinherit'])).toEqual(['autoinherit']);
    expect(dossiersMentioned('Tell me a joke', findProject)).toEqual([]);
  });
});
