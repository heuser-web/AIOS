import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseIntent } from '@aios/agents/intents';
import { correctTranscript } from '@aios/agents/speech';
import { parseWav, resampleTo16k } from '@/lib/jarvis/pcm';
import { STT_MODEL, transcribePcm } from '@/server/stt';

/**
 * Live: real speech (macOS `say`, Daniel) → the same local Whisper model the
 * /api/jarvis/transcribe route runs → the vocabulary layer → the command grammar.
 * Skips when the model has not been downloaded yet or `say` is missing.
 */
const root = new URL('..', import.meta.url).pathname;
const cached = existsSync(join(root, '.cache', 'models', ...STT_MODEL.split('/')));
const hasSay = process.platform === 'darwin' && existsSync('/usr/bin/say');
const dir = mkdtempSync(join(tmpdir(), 'aios-stt-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const projects: Record<string, string> = { autoinherit: 'autoinherit', gomojo: 'gomojo', roblox: 'roblox' };
const findProject = (text: string) => Object.entries(projects).find(([name]) => text.toLowerCase().includes(name))?.[1];

function speak(text: string, rate: number): Float32Array {
  const file = join(dir, `${text.replace(/\W+/g, '-').slice(0, 40)}-${rate}.wav`);
  execFileSync('/usr/bin/say', ['-v', 'Daniel', '-o', file, '--file-format=WAVE', `--data-format=LEI16@${rate}`, text]);
  const wav = parseWav(new Uint8Array(readFileSync(file)));
  return resampleTo16k(wav.samples, wav.sampleRate);
}

describe.skipIf(!cached || !hasSay)('local Whisper (live)', () => {
  it.each([
    ['Jarvis, brief me.', 48_000, { kind: 'brief' }],
    ['Check env drift in AutoInherit.', 22_050, { kind: 'env_drift', project: 'autoinherit' }],
    ['How should I commit the Roblox kit?', 44_100, { kind: 'commit_plan', project: 'roblox' }],
    ['Status on GoMojo.', 16_000, { kind: 'project_status', project: 'gomojo' }],
  ])('"%s" (%i Hz) → the right command', async (spoken, rate, intent) => {
    const { text, ms } = await transcribePcm(speak(spoken, rate));
    const corrected = correctTranscript(text);
    expect(parseIntent(corrected, { findProject }), `heard "${text}" → "${corrected}"`).toEqual(intent);
    expect(ms).toBeLessThan(5_000);
  }, 120_000);
});
