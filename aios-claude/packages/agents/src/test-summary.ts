export interface TestSummary {
  framework: 'node:test' | 'vitest' | 'jest' | 'tsc' | 'unknown';
  ok: boolean;
  passed: number | null;
  failed: number | null;
  total: number | null;
  durationMs: number | null;
  /** First failing test or error lines, for the HUD. */
  failures: string[];
}

const num = (value: string | undefined) => (value === undefined ? null : Number(value.replace(/,/g, '')));

/** Reads the summary line of common runners; falls back to the exit code. */
export function parseTestSummary(output: string, exitCode: number | null): TestSummary {
  const text = output.replace(/\u001b\[[0-9;]*m/g, '');
  const failures: string[] = [];
  const ok = exitCode === 0;

  const nodeTests = /^\s*ℹ tests (\d+)/m.exec(text);
  if (nodeTests) {
    for (const match of text.matchAll(/^\s*✖ (.+?)(?: \([\d.]+ms\))?$/gm)) {
      if (failures.length < 6 && !/^failing tests:?$/i.test(match[1] ?? '')) failures.push((match[1] ?? '').trim());
    }
    const duration = /^\s*ℹ duration_ms ([\d.]+)/m.exec(text);
    return {
      framework: 'node:test', ok, total: num(nodeTests[1]), passed: num(/^\s*ℹ pass (\d+)/m.exec(text)?.[1]),
      failed: num(/^\s*ℹ fail (\d+)/m.exec(text)?.[1]), durationMs: duration ? Math.round(Number(duration[1])) : null, failures: [...new Set(failures)],
    };
  }

  const vitest = /^\s*Tests\s+(?:(\d+) failed\s*\|\s*)?(?:(\d+) passed)?.*?\((\d+)\)/m.exec(text);
  if (vitest) {
    for (const match of text.matchAll(/^\s*(?:×|FAIL)\s+(.+)$/gm)) if (failures.length < 6) failures.push((match[1] ?? '').trim());
    const duration = /^\s*Duration\s+([\d.]+)(ms|s)/m.exec(text);
    return {
      framework: 'vitest', ok, failed: num(vitest[1]) ?? 0, passed: num(vitest[2]) ?? 0, total: num(vitest[3]),
      durationMs: duration ? Math.round(Number(duration[1]) * (duration[2] === 's' ? 1000 : 1)) : null, failures,
    };
  }

  const jest = /^Tests:\s+(?:(\d+) failed, )?(?:(\d+) skipped, )?(?:(\d+) passed, )?(\d+) total/m.exec(text);
  if (jest) {
    const time = /^Time:\s+([\d.]+)\s*s/m.exec(text);
    return {
      framework: 'jest', ok, failed: num(jest[1]) ?? 0, passed: num(jest[3]) ?? 0, total: num(jest[4]),
      durationMs: time ? Math.round(Number(time[1]) * 1000) : null, failures,
    };
  }

  const tscErrors = [...text.matchAll(/error TS\d+: .+$/gm)].map((m) => m[0]);
  if (tscErrors.length || /\btsc\b/.test(text)) {
    return { framework: 'tsc', ok, failed: tscErrors.length, passed: null, total: null, durationMs: null, failures: tscErrors.slice(0, 6) };
  }

  for (const line of text.split('\n')) {
    if (failures.length >= 6) break;
    if (/\b(?:error|fail(?:ed|ure)?|✖|✗)\b/i.test(line) && line.trim()) failures.push(line.trim().slice(0, 200));
  }
  return { framework: 'unknown', ok, passed: null, failed: ok ? 0 : null, total: null, durationMs: null, failures: ok ? [] : failures };
}
