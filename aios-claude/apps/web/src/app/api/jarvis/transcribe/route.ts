import { correctTranscript } from '@aios/agents/speech';
import { parseWav, resampleTo16k, WHISPER_RATE } from '@/lib/jarvis/pcm';
import { json } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { guard } from '@/server/security';
import { STT_MODEL, sttStatus, transcribePcm, warmStt } from '@/server/stt';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_SECONDS = 45;
// What Whisper writes for silence or noise rather than speech.
const NON_SPEECH = /^\s*(?:[[(].*[\])]|you\.?|\.+|thanks for watching!?)\s*$/i;

/** Status of the local speech model; also starts loading it so the first word is fast. */
export async function GET(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  void warmStt().catch(() => undefined);
  return json({ ...sttStatus(), engine: 'local-whisper' });
}

/** WAV in, corrected transcript out. Runs entirely on this Mac. */
export async function POST(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BYTES) return json({ error: 'Recording too long.' }, 413);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await request.arrayBuffer());
  } catch {
    return json({ error: 'Could not read audio.' }, 400);
  }
  if (bytes.byteLength > MAX_BYTES) return json({ error: 'Recording too long.' }, 413);
  let samples: Float32Array;
  try {
    const wav = parseWav(bytes);
    samples = resampleTo16k(wav.samples, wav.sampleRate);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Invalid WAV' }, 400);
  }
  const seconds = Math.round((samples.length / WHISPER_RATE) * 100) / 100;
  if (seconds < 0.25) return json({ text: '', raw: '', ms: 0, seconds, engine: STT_MODEL });
  if (seconds > MAX_SECONDS) return json({ error: `Keep it under ${MAX_SECONDS} seconds.` }, 413);
  try {
    const { text, ms } = await transcribePcm(samples);
    const raw = NON_SPEECH.test(text) ? '' : text;
    const projects = getRuntime().config.projects.map((p) => ({ name: p.name.replace(/\s*·.*$/, ''), aliases: p.aliases }));
    return json({ text: raw ? correctTranscript(raw, projects) : '', raw, ms, seconds, engine: STT_MODEL });
  } catch (error) {
    return json({ error: `Local speech model unavailable: ${error instanceof Error ? error.message.slice(0, 160) : 'unknown error'}` }, 503);
  }
}
