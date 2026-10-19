import { describe, expect, it } from 'vitest';
import { projectBlockers, type Deadline, type GitSnapshot, type ServiceHealth } from '@aios/portfolio';

const git = (conflicted = 0): GitSnapshot => ({
  isRepo: true, branch: 'main', upstream: null, ahead: 0, behind: 0, dirty: conflicted,
  counts: { modified: 0, added: 0, deleted: 0, renamed: 0, copied: 0, untracked: 0, conflicted, typechange: 0 },
  files: [], lastCommit: null, commits30d: 0, remote: null,
});
const service = (ok: boolean, alertOnDown = true): ServiceHealth => ({
  id: 'api', name: 'Proxy', url: 'http://127.0.0.1:5001/health', project: 'p', ok, alertOnDown, httpStatus: ok ? 200 : null, latencyMs: ok ? 4 : null, checkedAt: 0,
});
const deadline = (daysLeft: number, label = 'Launch (approx.)'): Deadline => ({
  id: `p:${daysLeft}`, project: 'p', projectName: 'P', label, date: '2026-10-24', approximate: true, daysLeft,
});
const project = (over: Partial<Parameters<typeof projectBlockers>[0]> = {}) => ({ id: 'p', exists: true, git: git(), planning: [], ...over });

describe('projectBlockers', () => {
  it('is empty for a healthy repo with nothing due this week', () => {
    expect(projectBlockers(project(), [service(true)], [deadline(12)])).toEqual([]);
  });

  it('reports a missing path alone, since nothing else can be read', () => {
    expect(projectBlockers(project({ exists: false, git: null }), [service(false)], [deadline(1)])).toEqual(['path not found']);
  });

  it('names the facts in a stable order', () => {
    const planning = [{ file: '.planning/STATE.md', status: 'Blocked on legal review', keyDates: [], openQuestions: [] }];
    expect(projectBlockers(project({ git: git(2), planning }), [service(false)], [deadline(9), deadline(5), deadline(-1)])).toEqual([
      '2 merge conflicts', 'Proxy down', 'Launch in 5d', 'blocked per STATE.md',
    ]);
  });

  it('flags an unversioned project and ignores services nobody is alerted about', () => {
    expect(projectBlockers(project({ git: null }), [service(false, false)], [])).toEqual(['not under git']);
  });

  it('does not read "unblocked" as blocked', () => {
    const planning = [{ file: 'STATE.md', status: 'Unblocked — executing', keyDates: [], openQuestions: [] }];
    expect(projectBlockers(project({ planning }), [], [])).toEqual([]);
  });
});
