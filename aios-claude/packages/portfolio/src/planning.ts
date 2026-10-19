import type { PlanningSnapshot } from './schemas';

type Frontmatter = Record<string, string | Record<string, string>>;

/** Minimal YAML frontmatter reader: scalars plus one level of nesting (GSD's shape). */
export function parseFrontmatter(markdown: string): { data: Frontmatter; bodyStartLine: number } {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') return { data: {}, bodyStartLine: 1 };
  const data: Frontmatter = {};
  let parent: string | null = null;
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.trim() === '---') return { data, bodyStartLine: i + 2 };
    const nested = /^\s{2,}([\w-]+):\s*(.*)$/.exec(line);
    if (nested && parent) {
      const group = data[parent];
      if (typeof group === 'object') group[nested[1] ?? ''] = unquote(nested[2] ?? '');
      continue;
    }
    const top = /^([\w-]+):\s*(.*)$/.exec(line);
    if (!top) continue;
    const key = top[1] ?? '';
    const value = top[2] ?? '';
    if (value === '') {
      data[key] = {};
      parent = key;
    } else {
      data[key] = unquote(value);
      parent = null;
    }
  }
  return { data, bodyStartLine: 1 };
}

function unquote(value: string): string {
  const v = value.trim();
  return (v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")) ? v.slice(1, -1) : v;
}

function num(value: unknown): number | undefined {
  const n = typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function clean(text: string): string {
  return text.replace(/\*\*/g, '').replace(/`/g, '').replace(/\s+/g, ' ').trim();
}

/** Reads a GSD STATE.md: position, progress, key dates and open questions, with line numbers. */
export function parsePlanningState(markdown: string, file: string): PlanningSnapshot {
  const { data } = parseFrontmatter(markdown);
  const progress = typeof data.progress === 'object' ? data.progress : {};
  const snapshot: PlanningSnapshot = { file, keyDates: [], openQuestions: [] };
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const milestone = str(data.milestone_name) ?? str(data.milestone);
  if (milestone) snapshot.milestone = milestone;
  const status = str(data.status);
  if (status) snapshot.status = status;
  const percent = num(progress.percent);
  if (percent !== undefined) snapshot.percent = percent;
  const completed = num(progress.completed_phases);
  if (completed !== undefined) snapshot.completedPhases = completed;
  const total = num(progress.total_phases);
  if (total !== undefined) snapshot.totalPhases = total;
  const lastActivity = str(data.last_activity);
  if (lastActivity) snapshot.lastActivity = lastActivity;

  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let section = '';
  lines.forEach((raw, index) => {
    const line = raw.trim();
    const lineNo = index + 1;
    const heading = /^#{2,4}\s+(.+)$/.exec(line);
    if (heading) {
      section = (heading[1] ?? '').toLowerCase();
      return;
    }
    const focus = /^\*\*Current focus:\*\*\s*(.+)$/i.exec(line);
    if (focus) snapshot.currentFocus = clean(focus[1] ?? '');
    const stopped = /^\*\*Stopped At:\*\*\s*(.+)$/i.exec(line);
    if (stopped) snapshot.stoppedAt = clean(stopped[1] ?? '');
    const phase = /^Phase:\s*(.+)$/.exec(line);
    if (phase && !snapshot.phase) snapshot.phase = clean(phase[1] ?? '');
    const tablePhase = /^\|\s*Phase\s*\|\s*(.+?)\s*\|$/.exec(line);
    if (tablePhase && !snapshot.phase) snapshot.phase = clean(tablePhase[1] ?? '');
    const lastActivityLine = /^Last activity:\s*(.+)$/i.exec(line);
    if (lastActivityLine && !snapshot.lastActivity) snapshot.lastActivity = clean(lastActivityLine[1] ?? '');

    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (!bullet) return;
    const text = bullet[1] ?? '';
    if (section.includes('key dates')) {
      const dateMatch = /(\d{4}-\d{2}-\d{2})/.exec(text);
      if (dateMatch) {
        const colon = text.indexOf(':');
        const label = clean(colon > 0 ? text.slice(0, colon) : text.replace(dateMatch[1] ?? '', ''));
        const rest = colon > 0 ? text.slice(colon + 1) : text;
        snapshot.keyDates.push({ label, date: dateMatch[1] ?? '', approximate: /\b(about|target|approx|~|around)\b/i.test(rest), line: lineNo });
      }
    } else if (section.includes('open question') || section.includes('blockers')) {
      snapshot.openQuestions.push({ text: clean(text), line: lineNo });
    }
  });
  return snapshot;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Local calendar date, YYYY-MM-DD. (toISOString is UTC: tomorrow, every evening in the Americas.) */
export function localDate(at: Date = new Date()): string {
  return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`;
}

/** Local date and time, YYYY-MM-DD HH:MM. */
export function localStamp(at: Date = new Date()): string {
  return `${localDate(at)} ${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
}

/** Whole days from `today` to `date` (both treated as local calendar days). */
export function daysUntil(date: string, today = new Date()): number {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target.getTime() - start.getTime()) / 86_400_000);
}
