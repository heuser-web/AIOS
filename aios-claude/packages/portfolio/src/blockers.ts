import type { Deadline, ProjectSnapshot, ServiceHealth } from './schemas';

/**
 * Why a project needs the owner before anything else, as short facts fit to
 * show on its row and speak aloud. Derived only from what the snapshot already
 * read: no extra git calls, no test runs. Isomorphic.
 */
export function projectBlockers(
  project: Pick<ProjectSnapshot, 'id' | 'exists' | 'git' | 'planning'> & { github?: ProjectSnapshot['github'] },
  services: readonly ServiceHealth[],
  deadlines: readonly Deadline[],
): string[] {
  const remote = project.github ?? null;
  if (!project.exists && !remote) return ['path not found'];
  const out: string[] = [];
  if (remote && !remote.ok) out.push(remote.detail ?? 'GitHub unreadable');
  else if (!project.git) out.push('not under git');
  else if (project.git.counts.conflicted > 0) out.push(`${project.git.counts.conflicted} merge conflict${project.git.counts.conflicted === 1 ? '' : 's'}`);
  for (const s of services) if (s.project === project.id && s.alertOnDown && !s.ok) out.push(`${s.name} down`);
  const soon = deadlines
    .filter((d) => d.project === project.id && d.daysLeft >= 0 && d.daysLeft <= 7)
    .sort((a, b) => a.daysLeft - b.daysLeft)[0];
  if (soon) out.push(`${soon.label.replace(/\s*\(.*\)/, '')} in ${soon.daysLeft}d`);
  if (project.planning.some((p) => /\bblock(?:ed|er|ing)?\b/i.test(p.status ?? ''))) out.push('blocked per STATE.md');
  return out;
}
