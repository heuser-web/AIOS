#!/usr/bin/env node
// Benchmark local Whisper models on a folder of 16 kHz WAVs: node scripts/stt-bench.mjs <dir> <model...>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { env, pipeline } from '@huggingface/transformers';
env.cacheDir = join(new URL('..', import.meta.url).pathname, '.cache', 'models');
const [dir, ...models] = process.argv.slice(2);
const load = (file) => {
  const wav = readFileSync(file);
  const offset = wav.indexOf('data') + 8;
  const pcm = new Int16Array(wav.buffer, wav.byteOffset + offset, (wav.length - offset) >> 1);
  return Float32Array.from(pcm, (s) => s / 32768);
};
const files = readdirSync(dir).filter((f) => f.endsWith('.wav')).sort();
for (const model of models) {
  let t = performance.now();
  const asr = await pipeline('automatic-speech-recognition', model, { dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }, device: 'cpu' });
  console.log(`\n== ${model} (load ${Math.round(performance.now() - t)} ms)`);
  let total = 0;
  for (const f of files) {
    t = performance.now();
    const out = await asr(load(join(dir, f)));
    const ms = performance.now() - t;
    total += ms;
    console.log(`${f.padEnd(18)} ${String(Math.round(ms)).padStart(5)} ms  ${JSON.stringify(out.text.trim())}`);
  }
  console.log(`avg ${Math.round(total / files.length)} ms`);
}
