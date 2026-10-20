import type { GithubCommit, ProjectSnapshot } from '@aios/portfolio';
import { ago, projectName, soleVenture, type RunEnv } from '../context';
import { capitalize, spokenCount } from '../jarvis-persona';
import { readSnapshot, speakableSubject } from './briefing';

const WEEK_MS = 7 * 86_400_000;

function commitsTable(commits: readonly GithubCommit[]): string {
  return [['When', 'Author', 'Commit', 'Subject'], ...commits.map((c) => [c.date.slice(0, 16).replace('T', ' '), c.author, c.short, c.subject])].map((r) => r.join('\t')).join('\n');
}

/**
 * "What shipped this week?": commits on the tracked branch and open pull requests, from
 * GitHub when the project is read remotely (the hosted HQ), else from the local checkout.
 */
export async function codeActivity(env: RunEnv, projectId?: string): Promise<void> {
  const { scope, callsign } = env;
  scope.phase('THINKING');
  scope.route('orchestrator', 'coding');
  scope.lobe('coding', 1, 'Code activity');
  const plan = scope.step('coding', 'Plan: what changed in the code', { detail: 'Branch commits and open pull requests' });
  const snapshot = await readSnapshot(env, plan.id);
  const id = projectId ?? soleVenture(env) ?? snapshot?.projects[0]?.id;
  const project = snapshot?.projects.find((p) => p.id === id) as ProjectSnapshot | undefined;
  if (!snapshot || !project) return plan.fail('Project unavailable');
  plan.done(project.github ? `GitHub · ${project.github.repo}@${project.github.branch}` : 'Local checkout');
  const name = projectName(env, project.id);

  const gh = project.github;
  if (gh) {
    if (!gh.ok && !gh.fetchedAt) {
      scope.say(`I can't read ${name} on GitHub, ${callsign}: ${gh.detail ?? 'no answer'}.`);
      return;
    }
    const week = gh.commits.filter((c) => Date.now() - Date.parse(c.date) < WEEK_MS);
    const last = gh.commits[0];
    const first = week.length
      ? `${capitalize(spokenCount(week.length, 'commit'))} landed on ${gh.branch} this week, ${callsign}; the latest, ${ago(last?.date)}, by ${last?.author}: “${speakableSubject(last?.subject ?? '')}”.`
      : last
        ? `Nothing landed on ${gh.branch} this week, ${callsign}; the last commit was ${ago(last.date)}: “${speakableSubject(last.subject)}”.`
        : `${gh.branch} has no commits I can see, ${callsign}.`;
    const newest = gh.pulls[0];
    const second = gh.pulls.length
      ? `${capitalize(spokenCount(gh.pulls.length, 'open pull request'))}; the most recent is “${speakableSubject(newest?.title ?? '', 70)}” from ${newest?.author}.`
      : 'No pull requests are open.';
    const stale = !gh.ok ? ` GitHub didn't answer just now, so this is from ${ago(gh.fetchedAt)}.` : '';
    if (gh.commits.length) scope.artifact({ kind: 'table', title: `${name} · ${gh.repo}@${gh.branch}`, project: project.id, body: commitsTable(gh.commits.slice(0, 20)) });
    if (gh.pulls.length) {
      scope.artifact({
        kind: 'table', title: 'Open pull requests', project: project.id,
        body: [['#', 'Title', 'Author', 'Branch', 'Updated', 'Link'], ...gh.pulls.map((p) => [`#${p.number}${p.draft ? ' (draft)' : ''}`, p.title, p.author, p.branch, p.updatedAt.slice(0, 10), p.url])].map((r) => r.join('\t')).join('\n'),
      });
    }
    scope.say(`${first} ${second}${stale}`);
    return;
  }

  const git = project.git;
  if (!git?.lastCommit) {
    scope.say(`${name} has no commit history I can read, ${callsign}.`);
    return;
  }
  const dirty = git.dirty ? ` ${capitalize(spokenCount(git.dirty, 'file'))} ${git.dirty === 1 ? 'is' : 'are'} uncommitted on ${git.branch}.` : '';
  scope.artifact({
    kind: 'report', title: `${name} · ${git.branch}`, project: project.id,
    body: [`Last commit ${git.lastCommit.short} ${git.lastCommit.date} by ${git.lastCommit.author}: ${git.lastCommit.subject}`, `${git.commits30d} commits in 30 days`, `Ahead ${git.ahead} / behind ${git.behind} of ${git.upstream ?? 'no upstream'}`].join('\n'),
  });
  scope.say(`${capitalize(spokenCount(git.commits30d, 'commit'))} on ${name} in thirty days, ${callsign}; the latest, ${ago(git.lastCommit.date)}: “${speakableSubject(git.lastCommit.subject)}”.${dirty}`);
}
