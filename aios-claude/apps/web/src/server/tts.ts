import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SAY = '/usr/bin/say';

export interface VoiceInfo {
  name: string;
  locale: string;
}

let voiceCache: { at: number; voices: VoiceInfo[] } | null = null;

export function macSayAvailable(): boolean {
  return process.platform === 'darwin' && existsSync(SAY);
}

function run(args: string[], input?: string, timeoutMs = 15_000): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(SAY, args, { stdio: ['pipe', 'pipe', 'ignore'], shell: false });
    let stdout = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout });
    });
    if (input !== undefined) child.stdin.end(input, 'utf8');
    else child.stdin.end();
  });
}

/** Installed macOS voices (`say -v ?`), English first, British first among those. */
export async function listMacVoices(): Promise<VoiceInfo[]> {
  if (!macSayAvailable()) return [];
  if (voiceCache && Date.now() - voiceCache.at < 10 * 60_000) return voiceCache.voices;
  const { stdout } = await run(['-v', '?']);
  const voices = stdout
    .split('\n')
    .map((line) => /^(.+?)\s+([a-z]{2}_[A-Z]{2,3})\s+#/.exec(line))
    .flatMap((m) => (m ? [{ name: (m[1] ?? '').trim(), locale: m[2] ?? '' }] : []))
    .filter((v) => v.locale.startsWith('en_'))
    .sort((a, b) => Number(b.locale === 'en_GB') - Number(a.locale === 'en_GB') || a.name.localeCompare(b.name));
  voiceCache = { at: Date.now(), voices };
  return voices;
}

/**
 * Renders speech with the system synthesizer to 16-bit PCM WAV. Because the
 * browser receives real audio, its AnalyserNode measures J.A.R.V.I.S.'s actual
 * voice — the brain pulses with a true FFT, not an estimate. Text arrives on stdin,
 * never as an argument.
 */
export async function synthesizeMac(text: string, options: { voice?: string; rate?: number } = {}): Promise<Buffer> {
  if (!macSayAvailable()) throw new Error('macOS speech synthesis is not available on this host');
  const voices = await listMacVoices();
  const requested = options.voice && voices.some((v) => v.name === options.voice) ? options.voice : undefined;
  const voice = requested ?? voices.find((v) => v.name === 'Daniel')?.name ?? voices[0]?.name;
  const rate = Math.round(Math.min(260, Math.max(120, options.rate ?? 185)));
  const out = join(tmpdir(), `aios-tts-${process.pid}-${randomUUID().slice(0, 8)}.wav`);
  try {
    const args = [...(voice ? ['-v', voice] : []), '-r', String(rate), '-o', out, '--file-format=WAVE', '--data-format=LEI16@22050', '-f', '-'];
    const { code } = await run(args, text);
    if (code !== 0 || !existsSync(out)) throw new Error(`say exited with code ${code}`);
    return readFileSync(out);
  } finally {
    rmSync(out, { force: true });
  }
}

export function elevenLabsConfigured(): boolean {
  return Boolean(process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID);
}

/** ElevenLabs streaming TTS (opt-in). Returns MP3 bytes the browser analyses the same way. */
export async function synthesizeElevenLabs(text: string, signal?: AbortSignal): Promise<Buffer> {
  const key = process.env.ELEVENLABS_API_KEY;
  const voice = process.env.ELEVENLABS_VOICE_ID;
  if (!key || !voice) throw new Error('ElevenLabs is not configured');
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}/stream?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_MODEL_ID ?? 'eleven_flash_v2_5' }),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw new Error(`ElevenLabs returned ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}
