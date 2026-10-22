import { activeVentures, personaFor, portfolioContext, projectName, sharedDiscussionContext, soleVenture, teamContext, type RunEnv } from '../context';
import { annotateDates } from '../dates';
import { dossierContext, dossiersMentioned } from '../dossiers';
import { buildCounselPrompt, splitSentences } from '../jarvis-persona';
import { playbookFor, PLAYBOOK_CATEGORIES } from '../playbook';
import { readSnapshot } from './briefing';
import { learn, recentConversation, retrieve } from './memory';

export interface CounselParts {
  /** What J.A.R.V.I.S. says aloud: verdict, the reason, the next action. */
  spoken: string;
  /** The full written counsel for the panel. */
  written: string;
  verdict: string | null;
}

const LABEL = /^\s*\**\s*(VERDICT|WHY|CONDITION|RISKS?|NEXT)\s*\**\s*:\s*(.*)$/i;

/**
 * Splits the model's structured counsel into speech and panel text. A reply that ignores
 * the format still speaks its first sentences and lands whole on the panel.
 */
export function splitCounsel(text: string): CounselParts {
  const clean = text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```[\s\S]*?```/g, '').trim();
  const fields: Record<string, string[]> = {};
  let current: string | null = null;
  for (const raw of clean.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const match = LABEL.exec(line);
    if (match) {
      current = (match[1] as string).toUpperCase().replace(/S$/, '');
      if (current === 'RISK') current = 'RISKS';
      fields[current] = match[2] ? [match[2].trim()] : [];
      continue;
    }
    if (current) (fields[current] ??= []).push(line);
  }
  const verdict = fields.VERDICT?.join(' ').trim() || null;
  const why = fields.WHY?.join(' ').trim() || '';
  const next = fields.NEXT?.join(' ').trim() || '';
  if (!verdict) {
    const sentences = splitSentences(clean.replace(/^[-*•]\s+/gm, '').replace(/\s+/g, ' '));
    return { spoken: sentences.slice(0, 3).join(' ') || clean.slice(0, 300), written: clean, verdict: null };
  }
  const spoken = [verdict, why, next].filter(Boolean).map((s) => (/[.!?]$/.test(s) ? s : `${s}.`)).join(' ');
  const written = ['VERDICT', 'WHY', 'CONDITION', 'RISKS', 'NEXT']
    .filter((k) => fields[k]?.length)
    .map((k) => (k === 'RISKS' ? `Risks:\n${(fields[k] as string[]).map((r) => (r.startsWith('-') ? r : `- ${r.replace(/^[*•]\s*/, '')}`)).join('\n')}` : `${k.charAt(0)}${k.slice(1).toLowerCase()}: ${(fields[k] as string[]).join(' ')}`))
    .join('\n');
  return { spoken, written, verdict };
}

/**
 * Counsel: the owner asks for a judgement ("should I…", "push back on…") and gets a verdict
 * first, measured against their own rules and dates from the dossiers, memories and the
 * live portfolio. The spoken part is three sentences; the full reasoning goes to the panel.
 */
export async function counsel(env: RunEnv, question: string, project?: string): Promise<void> {
  const { scope, callsign, router, portfolio } = env;
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Counsel');
  const active = activeVentures(env);
  const focus = new Set(dossiersMentioned(question, (t) => portfolio.findProject(t)?.id, active));
  if (project) focus.add(project);
  const sole = soleVenture(env);
  if (sole) focus.add(sole);
  const label = focus.size ? [...focus].map((id) => projectName(env, id)).join(', ') : 'the portfolio';
  const plan = scope.step('orchestrator', `Plan: counsel on ${label}`, { detail: 'Dossiers → recall → live numbers → verdict first' });
  const hits = await retrieve(env, question, { limit: 6, parentId: plan.id, ...(focus.size === 1 ? { project: [...focus][0] as string } : {}) });
  const snapshot = await readSnapshot(env, plan.id);
  plan.done(`${focus.size || 'all'} dossier${focus.size === 1 ? '' : 's'} · ${hits.length} memories`);
  const conversation = recentConversation(env, 4);
  const context = annotateDates(
    [
      teamContext(env),
      sharedDiscussionContext(env, 9_000, question),
      `Ventures (dossiers written ${'2026-10-19'}):\n${dossierContext({ focus: [...focus], budgetChars: focus.size ? 9_500 : 5_000, active })}`,
      snapshot ? `Live portfolio:\n${portfolioContext(snapshot)}` : '',
      hits.length ? `Memories:\n${hits.map((h) => `- (${h.record.tier}${h.record.project ? `, ${h.record.project}` : ''}) ${h.record.text.slice(0, 360)}`).join('\n')}` : '',
      conversation ? `Recent conversation:\n${conversation}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  const step = scope.step('orchestrator', 'Form a verdict', { detail: 'Reasoning route · structured counsel' });
  const completion = await router.complete(
    'reason',
    [
      { role: 'system', content: buildCounselPrompt(personaFor(env)) },
      { role: 'user', content: `CONTEXT:\n${context}\n\nOWNER ASKS FOR COUNSEL: ${question}` },
    ],
    { preference: env.route, signal: scope.signal, onToken: (t) => scope.token(t), maxTokens: 560, temperature: 0.35 },
  );
  if (!completion) {
    step.skip(router.lastRoute?.reason ?? 'No model online');
    scope.say(`I can't weigh that without a language model, ${callsign} — start Ollama or set a cloud key. The dossier facts are on your right panel meanwhile.`);
    scope.artifact({ kind: 'report', title: `Dossier — ${label}`, body: dossierContext({ focus: [...focus], budgetChars: 12_000, active }) });
    return;
  }
  step.done(completion.route.label);
  scope.model(completion.route);
  scope.cost(completion.usd, completion.inputTokens, completion.outputTokens, completion.route.model, completion.local);
  const parts = splitCounsel(completion.text);
  scope.artifact({
    kind: 'checklist',
    title: `Counsel — ${question.slice(0, 72)}`,
    ...(focus.size === 1 ? { project: [...focus][0] as string } : {}),
    body: parts.written || completion.text,
    meta: { counsel: true, verdict: parts.verdict ?? '' },
  });
  scope.say(parts.spoken || `I'm afraid I drew a blank, ${callsign}.`, { detail: parts.written });
  if (env.route !== 'deterministic') await learn(env, question);
}

/** The playbook: tailored prompts on the panel, filtered to one venture when asked. */
export async function playbook(env: RunEnv, project?: string): Promise<void> {
  const { scope, callsign } = env;
  scope.lobe('orchestrator', 0.7, 'Playbook');
  const entries = playbookFor(project);
  const name = project ? projectName(env, project) : null;
  const body = PLAYBOOK_CATEGORIES.map((category) => {
    const rows = entries.filter((p) => p.category === category);
    return rows.length ? `${category}\n${rows.map((p) => `- “${p.say}” — ${p.why}`).join('\n')}` : '';
  })
    .filter(Boolean)
    .join('\n\n');
  scope.artifact({ kind: 'checklist', title: name ? `Playbook · ${name}` : 'Playbook · every venture', ...(project ? { project } : {}), body });
  const counselCount = entries.filter((p) => p.kind === 'counsel').length;
  scope.say(
    name
      ? `${entries.length} prompts for ${name} are on your right panel, ${callsign}; ${counselCount} of them ask me for a verdict, and I will give one.`
      : `The full playbook is on your right panel, ${callsign}: ${entries.length} prompts across every venture, and ${counselCount} that ask me to push back.`,
  );
}
