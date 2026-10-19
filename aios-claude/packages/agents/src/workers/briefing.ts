import type { PortfolioSnapshot, ProjectSnapshot, ServiceHealth } from '@aios/portfolio';
import { ago, nextStepOf, projectName, sinceMonth, spokenDate, spokenLabel, type RunEnv } from '../context';
import { capitalize, humanList, pick, relativeDays, spokenCount } from '../jarvis-persona';
import { feedsSentence } from './feeds';

export async function readSnapshot(env: RunEnv, parentId: string | null, force = false): Promise<PortfolioSnapshot | null> {
  const { scope } = env;
  scope.route('orchestrator', 'operations');
  scope.lobe('operations', 0.9, 'Portfolio scan');
  const { result } = await scope.tool<PortfolioSnapshot>('operations', 'Read portfolio state (git · planning · services)', { tool: 'portfolio.snapshot', args: { force } }, { parentId });
  if (result.status !== 'ok') {
    scope.say(`I couldn't read the portfolio, ${env.callsign}: ${result.status === 'denied' ? result.reason : result.status === 'error' ? result.error : 'awaiting approval'}.`);
    return null;
  }
  return result.result;
}

/** "Roblox Claude proxy" → "the Roblox Claude proxy"; "Ollama" stays bare. */
export function serviceNoun(name: string): string {
  return /\b(?:API|proxy|server|daemon|service)\b/i.test(name) ? `the ${name}` : name;
}

export function servicesSentence(services: ServiceHealth[]): string {
  const watched = services.filter((s) => s.alertOnDown);
  const down = watched.filter((s) => !s.ok);
  const up = watched.filter((s) => s.ok);
  if (watched.length === 0) return '';
  if (down.length === 0) {
    const names = humanList(up.map((s) => serviceNoun(s.name)));
    return up.length === 1 ? `${capitalize(names)} is answering.` : `${capitalize(names)} are all answering.`;
  }
  if (up.length === 0) return `None of your services are answering — ${humanList(down.map((s) => serviceNoun(s.name)))} included.`;
  return `${capitalize(humanList(down.map((s) => serviceNoun(s.name))))} ${down.length === 1 ? "isn't" : "aren't"} answering; the rest are fine.`;
}

/** Commit subjects read aloud without conventional-commit prefixes or [TAGS]. */
export function speakableSubject(subject: string, max = 80): string {
  const clean = subject.replace(/^\w+(?:\([^)]*\))?!?:\s*/, '').replace(/\[[^\]]+\]\s*/g, '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).replace(/[\s,;:—-]+$/, '')}…`;
}

function projectTable(snapshot: PortfolioSnapshot): string {
  const header = ['#', 'Project', 'Claude', 'Cursor', 'Commits 30d', 'Branch', 'Uncommitted', 'Last commit', 'Planning'];
  const rows = snapshot.projects.map((p) => [
    String(p.activity.rank),
    p.name,
    String(p.activity.claudeSessions),
    String(p.activity.cursorSessions),
    p.git ? String(p.git.commits30d) : '—',
    p.git?.branch ?? 'no git',
    p.git ? String(p.git.dirty) : '—',
    p.git?.lastCommit ? `${p.git.lastCommit.date.slice(0, 10)} ${p.git.lastCommit.subject.slice(0, 48)}` : '—',
    p.planning[0] ? `${p.planning[0].milestone ?? ''} ${p.planning[0].status ?? ''}`.trim() : '—',
  ]);
  return [header, ...rows].map((r) => r.join('\t')).join('\n');
}

export async function brief(env: RunEnv): Promise<void> {
  const { scope, callsign } = env;
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Plan briefing');
  const plan = scope.step('orchestrator', 'Plan: portfolio briefing', { detail: 'Snapshot → deadlines → money → services → three sentences' });
  const snapshot = await readSnapshot(env, plan.id);
  if (!snapshot) return plan.fail('Portfolio unavailable');
  plan.done(`${snapshot.projects.length} projects, ${snapshot.deadlines.length} dates, ${snapshot.services.length} services`);
  scope.route('operations', 'orchestrator');
  scope.lobe('orchestrator', 0.8, 'Compose');
  const top = snapshot.projects[0] as ProjectSnapshot;
  const next = snapshot.deadlines.find((d) => d.daysLeft >= 0);
  const commits = top.git?.commits30d ? ` and ${spokenCount(top.git.commits30d, 'commit')} this month` : '';
  const deadline = next ? `; ${next.project === top.id ? 'its' : `${next.projectName}'s`} ${spokenLabel(next.label)} is due ${relativeDays(next.daysLeft)}` : '';
  const first = `${callsign}, ${top.name} leads the board with ${top.activity.claudeSessions} Claude sessions${commits}${deadline}.`;
  const services = servicesSentence(snapshot.services);
  const heavy = [...snapshot.projects].filter((p) => (p.git?.dirty ?? 0) >= 20).sort((a, b) => (b.git?.dirty ?? 0) - (a.git?.dirty ?? 0))[0];
  const wit = pick(scope.runId, ['which is either ambition or a cry for help', 'which I admire from a safe distance', 'a monument to optimism']);
  const third = heavy?.git ? `${heavy.name} is carrying ${heavy.git.dirty} uncommitted files${sinceMonth(heavy.git.lastCommit?.date)}, ${wit}.` : '';
  const money = feedsSentence(snapshot.feeds, projectName(env, snapshot.feeds.sales?.project));
  // Three sentences at most: a service outage outranks the uncommitted-work aside.
  const down = snapshot.services.some((s) => s.alertOnDown && !s.ok);
  scope.artifact({ kind: 'table', title: 'Portfolio — ranked by activity', body: projectTable(snapshot), meta: { columns: 9 } });
  const sentences = money ? [first, money, down ? services : third || services] : [first, services, third];
  scope.say(sentences.filter(Boolean).join(' '));
}

function priority(project: ProjectSnapshot, snapshot: PortfolioSnapshot): number {
  const nearest = snapshot.deadlines.filter((d) => d.project === project.id && d.daysLeft >= 0).sort((a, b) => a.daysLeft - b.daysLeft)[0];
  const urgency = !nearest ? 0 : nearest.daysLeft <= 7 ? 50 : nearest.daysLeft <= 14 ? 30 : nearest.daysLeft <= 30 ? 15 : 5;
  return urgency + project.activity.score / 4 + (nextStepOf(project) ? 5 : 0);
}

export async function focus(env: RunEnv): Promise<void> {
  const { scope, callsign } = env;
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, 'Prioritise');
  const plan = scope.step('orchestrator', 'Plan: rank priorities', { detail: 'Deadline urgency + activity + next step on file' });
  const snapshot = await readSnapshot(env, plan.id);
  if (!snapshot) return plan.fail('Portfolio unavailable');
  const ranked = [...snapshot.projects].sort((a, b) => priority(b, snapshot) - priority(a, snapshot));
  const top = ranked[0] as ProjectSnapshot;
  plan.done(`Top: ${top.name} (${Math.round(priority(top, snapshot))} pts)`);
  const nearest = snapshot.deadlines.filter((d) => d.project === top.id && d.daysLeft >= 0).sort((a, b) => a.daysLeft - b.daysLeft)[0];
  const step = nextStepOf(top);
  const why = nearest ? `the ${spokenLabel(nearest.label)} is due ${relativeDays(nearest.daysLeft)}` : `it is your most active project`;
  const first = `Focus on ${top.name}, ${callsign}: ${why}${step ? `, and the next step on file is that ${step}` : ''}.`;
  const parked = ranked.find((p) => p.id !== top.id && (p.git?.dirty ?? 0) >= 20);
  const second = parked?.git ? `Everything else can wait — ${parked.name}'s ${parked.git.dirty} uncommitted files have waited${sinceMonth(parked.git.lastCommit?.date) || ' this long'} already.` : '';
  const config = env.portfolio.project(top.id);
  const third = config?.env ? `Shall I check ${top.name}'s env template for the keys that step needs?` : '';
  const ladder = ranked.map((p, i) => `${i + 1}. ${p.name} — ${Math.round(priority(p, snapshot))} pts`).join('\n');
  scope.artifact({ kind: 'checklist', title: 'Priority ladder', body: ladder });
  scope.say([first, second, third].filter(Boolean).join(' '));
}

export async function projectStatus(env: RunEnv, projectId: string): Promise<void> {
  const { scope, callsign } = env;
  const name = projectName(env, projectId);
  scope.phase('THINKING');
  scope.lobe('orchestrator', 1, `Status · ${name}`);
  const plan = scope.step('orchestrator', `Plan: status report on ${name}`);
  const snapshot = await readSnapshot(env, plan.id);
  const project = snapshot?.projects.find((p) => p.id === projectId);
  if (!snapshot || !project) return plan.fail('Project unavailable');
  plan.done();
  if (!project.exists) {
    scope.say(`I can't find ${name} at ${project.path}, ${callsign}. Check the path in aios.config.json.`);
    return;
  }
  const sentences: string[] = [];
  if (project.git) {
    const g = project.git;
    const last = g.lastCommit ? `; the last commit landed ${ago(g.lastCommit.date)}: “${speakableSubject(g.lastCommit.subject)}”` : '';
    sentences.push(`${name} is on ${g.branch ?? 'a detached head'} with ${spokenCount(g.dirty, 'uncommitted file')}${last}.`);
  } else {
    sentences.push(`${name} isn't under version control, ${callsign} — last touched ${ago(project.activity.lastTouchedAt)}, so this disk is its only copy.`);
  }
  const planning = project.planning[0];
  if (planning) {
    const pct = planning.percent !== undefined ? ` at ${planning.percent}%` : '';
    const step = nextStepOf(project);
    const next = step ? `; next on file, ${step}` : '';
    if (planning.milestone && planning.status) sentences.push(`${planning.milestone} is ${planning.status}${pct}${next}.`);
    else if (planning.currentFocus) sentences.push(`Planning says: ${planning.currentFocus.replace(/\s*\([0-9a-f]{7,}\)/g, '').replace(/&/g, 'and')}${next}.`);
    else if (step) sentences.push(`Next on file: ${step}.`);
  }
  const nearest = snapshot.deadlines.find((d) => d.project === projectId && d.daysLeft >= 0);
  if (nearest) sentences.push(`The ${spokenLabel(nearest.label)} is due ${relativeDays(nearest.daysLeft)}.`);
  const files = project.git?.files.slice(0, 40).map((f) => `${f.kind.padEnd(10)} ${f.path}`).join('\n') ?? '';
  const detail = [
    `${project.name} — ${project.tagline}`,
    `Path: ${project.path}`,
    project.git ? `Branch: ${project.git.branch} · upstream ${project.git.upstream ?? 'none'} · ahead ${project.git.ahead} / behind ${project.git.behind}` : 'Not a git repository',
    project.git?.remote ? `Remote: ${project.git.remote}` : '',
    `Activity: rank #${project.activity.rank}, ${project.activity.claudeSessions} Claude sessions, ${project.git?.commits30d ?? 0} commits in 30 days`,
    ...project.planning.map((p) => `Planning ${p.file}: ${p.milestone ?? ''} · ${p.status ?? ''} · ${p.percent ?? '?'}% · ${p.phase ?? ''}`),
    ...project.planning.flatMap((p) => p.openQuestions.slice(0, 6).map((q) => `Open question (${p.file}:${q.line}): ${q.text}`)),
    files ? `\nUncommitted:\n${files}` : '',
  ].filter(Boolean).join('\n');
  scope.artifact({ kind: 'report', title: `${project.name} — status`, project: projectId, body: detail });
  scope.say(sentences.join(' '));
}

export async function deadlines(env: RunEnv, projectId?: string): Promise<void> {
  const { scope, callsign } = env;
  scope.lobe('orchestrator', 0.9, 'Deadlines');
  const plan = scope.step('orchestrator', 'Plan: read key dates from planning files');
  const snapshot = await readSnapshot(env, plan.id);
  if (!snapshot) return plan.fail('Portfolio unavailable');
  const list = snapshot.deadlines.filter((d) => d.daysLeft >= 0 && (!projectId || d.project === projectId));
  plan.done(`${list.length} upcoming`);
  if (list.length === 0) {
    scope.say(`No dated milestones on file${projectId ? ` for ${projectName(env, projectId)}` : ''}, ${callsign}. Bliss, or an oversight.`);
    return;
  }
  const spoken = list.slice(0, 3).map((d, i) => {
    const when = d.daysLeft <= 1 ? relativeDays(d.daysLeft) : i === 0 ? `in ${d.daysLeft} days` : `on ${spokenDate(d.date)}, ${d.daysLeft} days out`;
    return `the ${spokenLabel(d.label)} ${when}`;
  });
  const owner = new Set(list.slice(0, 3).map((d) => d.projectName));
  const scopeName = owner.size === 1 ? `${[...owner][0]} has` : 'You have';
  // Items carry their own commas, so the list is joined with semicolons.
  const joined = spoken.length > 1 ? `${spoken.slice(0, -1).join('; ')}; and ${spoken[spoken.length - 1]}` : (spoken[0] ?? '');
  scope.artifact({ kind: 'table', title: 'Key dates', body: ['Project\tMilestone\tDate\tDays\tSource', ...list.map((d) => `${d.projectName}\t${d.label}\t${d.date}${d.approximate ? ' (approx.)' : ''}\t${d.daysLeft}\t${d.source ?? 'aios.config.json'}`)].join('\n') });
  scope.say(`${scopeName} ${spokenCount(list.length, 'date')} on the board, ${callsign}: ${joined}.`);
}

export async function services(env: RunEnv): Promise<void> {
  const { scope, callsign } = env;
  scope.route('orchestrator', 'operations');
  scope.lobe('operations', 1, 'Health probes');
  const { result } = await scope.tool<ServiceHealth[]>('operations', 'Probe local services', { tool: 'services.check', args: {} });
  if (result.status !== 'ok') {
    scope.say(`The health probes didn't run, ${callsign}.`);
    return;
  }
  const list = result.result;
  const idle = list.filter((s) => !s.alertOnDown && !s.ok).map((s) => s.name);
  const fastest = [...list].filter((s) => s.ok && s.latencyMs !== null).sort((a, b) => (a.latencyMs ?? 0) - (b.latencyMs ?? 0))[0];
  const latency = fastest ? ` ${fastest.name} answered in ${fastest.latencyMs} ms.` : '';
  const idleText = idle.length ? ` ${humanList(idle)} ${idle.length === 1 ? 'is' : 'are'} idle, as expected.` : '';
  scope.artifact({ kind: 'table', title: 'Service health', body: ['Service\tStatus\tLatency\tDetail\tURL', ...list.map((s) => `${s.name}\t${s.ok ? 'up' : s.alertOnDown ? 'DOWN' : 'idle'}\t${s.latencyMs ?? '—'} ms\t${s.detail ?? ''}\t${s.url}`)].join('\n') });
  scope.say(`${servicesSentence(list) || 'No services are registered.'}${latency}${idleText}`);
}
