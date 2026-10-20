import { join } from 'node:path';
import { findRepoRoot } from '@aios/portfolio';

/**
 * Local speech-to-text: OpenAI's open Whisper model (base.en, ONNX) running in
 * this Node process via transformers.js. Audio never leaves the Mac. The model
 * (~140 MB) downloads once into .cache/models, then loads in under a second.
 */

export const STT_MODEL = process.env.AIOS_WHISPER_MODEL ?? 'onnx-community/whisper-base.en';
/**
 * Off on the hosted HQ by default: a small server has neither the memory nor the reason to run
 * Whisper, and the HUD falls back to the browser's recognizer (or typing). AIOS_WHISPER=on forces it.
 */
const DISABLED = process.env.AIOS_WHISPER === 'off' || (process.env.AIOS_HOSTED === '1' && process.env.AIOS_WHISPER !== 'on');
const DISABLED_REASON = 'Speech is recognized by your browser here; local Whisper runs on the Mac build.';

type Asr = (audio: Float32Array) => Promise<{ text?: string } | Array<{ text?: string }>>;

export interface SttStatus {
  state: 'idle' | 'loading' | 'ready' | 'error';
  model: string;
  error?: string;
  loadMs?: number;
}

const holder = globalThis as typeof globalThis & { __aiosStt?: { asr: Promise<Asr> | null; status: SttStatus; queue: Promise<unknown> } };
const stt = (holder.__aiosStt ??= { asr: null, status: { state: 'idle', model: STT_MODEL }, queue: Promise.resolve() });

export function sttStatus(): SttStatus {
  if (DISABLED) return { state: 'error', model: STT_MODEL, error: DISABLED_REASON };
  return { ...stt.status };
}

/** Starts loading the model (once). Safe to call on every page load. */
export function warmStt(): Promise<Asr> {
  if (DISABLED) return Promise.reject(new Error(DISABLED_REASON));
  if (stt.asr) return stt.asr;
  const started = Date.now();
  stt.status = { state: 'loading', model: STT_MODEL };
  stt.asr = (async () => {
    const { env, pipeline } = await import('@huggingface/transformers');
    env.cacheDir = join(findRepoRoot(process.cwd()), '.cache', 'models');
    const asr = (await pipeline('automatic-speech-recognition', STT_MODEL, {
      dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' },
      device: 'cpu',
    })) as unknown as Asr;
    stt.status = { state: 'ready', model: STT_MODEL, loadMs: Date.now() - started };
    return asr;
  })().catch((error: unknown) => {
    stt.asr = null;
    stt.status = { state: 'error', model: STT_MODEL, error: error instanceof Error ? error.message.slice(0, 200) : 'model failed to load' };
    throw error;
  });
  return stt.asr;
}

/** One transcription at a time: the ONNX session is shared. */
export async function transcribePcm(samples: Float32Array): Promise<{ text: string; ms: number }> {
  const run = async () => {
    const asr = await warmStt();
    const started = performance.now();
    const output = await asr(samples);
    const text = (Array.isArray(output) ? output.map((o) => o.text ?? '').join(' ') : output.text ?? '').trim();
    return { text, ms: Math.round(performance.now() - started) };
  };
  const next = stt.queue.then(run, run);
  stt.queue = next.catch(() => undefined);
  return next;
}
