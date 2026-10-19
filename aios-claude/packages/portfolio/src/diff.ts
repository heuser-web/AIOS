const NO_EOL = '\u0000NO_EOL';

function toLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (text.endsWith('\n')) lines.pop();
  else lines[lines.length - 1] = `${lines[lines.length - 1] ?? ''}${NO_EOL}`;
  return lines;
}

type Op = { type: ' ' | '-' | '+'; line: string };

function editScript(a: string[], b: string[]): Op[] {
  // Trim the common prefix and suffix, then LCS on the middle.
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1;
  const am = a.slice(prefix, a.length - suffix);
  const bm = b.slice(prefix, b.length - suffix);
  const n = am.length;
  const m = bm.length;
  if (n * m > 6_000_000) throw new Error('Diff too large for the inline differ');
  const table = new Int32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => table[i * (m + 1) + j] as number;
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * (m + 1) + j] = am[i] === bm[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const ops: Op[] = a.slice(0, prefix).map((line) => ({ type: ' ', line }));
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (am[i] === bm[j]) {
      ops.push({ type: ' ', line: am[i] as string });
      i += 1;
      j += 1;
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      ops.push({ type: '-', line: am[i] as string });
      i += 1;
    } else {
      ops.push({ type: '+', line: bm[j] as string });
      j += 1;
    }
  }
  while (i < n) ops.push({ type: '-', line: am[i++] as string });
  while (j < m) ops.push({ type: '+', line: bm[j++] as string });
  for (const line of a.slice(a.length - suffix)) ops.push({ type: ' ', line });
  return ops;
}

/**
 * Unified diff in `git diff` format (applies with `git apply`), including the
 * "\ No newline at end of file" marker. Returns '' when nothing changed.
 */
export function unifiedDiff(oldText: string, newText: string, path: string, context = 3): string {
  const ops = editScript(toLines(oldText), toLines(newText));
  if (!ops.some((op) => op.type !== ' ')) return '';
  const hunks: string[] = [];
  let index = 0;
  while (index < ops.length) {
    while (index < ops.length && ops[index]?.type === ' ') index += 1;
    if (index >= ops.length) break;
    const start = Math.max(0, index - context);
    let end = index;
    // Extend while the next change is within 2×context of the previous one.
    for (;;) {
      while (end < ops.length && ops[end]?.type !== ' ') end += 1;
      let look = end;
      while (look < ops.length && ops[look]?.type === ' ' && look - end < context * 2) look += 1;
      if (look < ops.length && ops[look]?.type !== ' ' && look - end < context * 2) end = look;
      else break;
    }
    const stop = Math.min(ops.length, end + context);
    let oldStart = 1;
    let newStart = 1;
    for (let k = 0; k < start; k += 1) {
      if (ops[k]?.type !== '+') oldStart += 1;
      if (ops[k]?.type !== '-') newStart += 1;
    }
    const body: string[] = [];
    let oldCount = 0;
    let newCount = 0;
    for (let k = start; k < stop; k += 1) {
      const op = ops[k] as Op;
      if (op.type !== '+') oldCount += 1;
      if (op.type !== '-') newCount += 1;
      const noEol = op.line.endsWith(NO_EOL);
      body.push(`${op.type}${noEol ? op.line.slice(0, -NO_EOL.length) : op.line}`);
      if (noEol) body.push('\\ No newline at end of file');
    }
    const range = (s: number, c: number) => (c === 1 ? `${s}` : `${c === 0 ? s - 1 : s},${c}`);
    hunks.push(`@@ -${range(oldStart, oldCount)} +${range(newStart, newCount)} @@\n${body.join('\n')}`);
    index = stop;
  }
  return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${hunks.join('\n')}\n`;
}
