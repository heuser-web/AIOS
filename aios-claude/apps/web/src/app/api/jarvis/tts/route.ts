import { toSpeech, TtsRequestSchema } from '@aios/agents';
import { z } from 'zod';
import { json, parseBody } from '@/server/http';
import { guard } from '@/server/security';
import { elevenLabsConfigured, listMacVoices, macSayAvailable, synthesizeElevenLabs, synthesizeMac } from '@/server/tts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Which speech engines this host offers. */
export async function GET(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const voices = await listMacVoices().catch(() => []);
  return json({ engines: { mac: macSayAvailable() && voices.length > 0, elevenlabs: elevenLabsConfigured() }, voices });
}

const BodySchema = TtsRequestSchema.extend({ engine: z.enum(['auto', 'mac', 'elevenlabs']).default('auto') });

/** Synthesizes one reply. The browser plays it through an AnalyserNode for real FFT. */
export async function POST(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const body = await parseBody(request, BodySchema);
  if (!body.ok) return body.response;
  const text = toSpeech(body.data.text);
  const engine = body.data.engine === 'auto' ? (elevenLabsConfigured() ? 'elevenlabs' : 'mac') : body.data.engine;
  try {
    if (engine === 'elevenlabs') {
      const audio = await synthesizeElevenLabs(text, request.signal);
      return new Response(new Uint8Array(audio), { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store', 'x-tts-engine': 'elevenlabs' } });
    }
    const audio = await synthesizeMac(text, { ...(body.data.voice ? { voice: body.data.voice } : {}), ...(body.data.rate ? { rate: body.data.rate } : {}) });
    return new Response(new Uint8Array(audio), { headers: { 'content-type': 'audio/wav', 'cache-control': 'no-store', 'x-tts-engine': 'mac' } });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'speech synthesis failed' }, 503);
  }
}
