#!/usr/bin/env node
// Transcribe a 16 kHz mono PCM16 WAV with local Whisper: node scripts/stt-probe.mjs <file.wav>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { env, pipeline } from '@huggingface/transformers';

env.cacheDir = join(new URL('..', import.meta.url).pathname, '.cache', 'models');
const wav = readFileSync(process.argv[2]);
const dataOffset = wav.indexOf('data') + 8;
const pcm = new Int16Array(wav.buffer, wav.byteOffset + dataOffset, (wav.length - dataOffset) >> 1);
const audio = Float32Array.from(pcm, (s) => s / 32768);
let t = performance.now();
const asr = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-base.en', { dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }, device: 'cpu' });
console.log(`model ready in ${Math.round(performance.now() - t)} ms`);
for (let i = 0; i < 2; i += 1) {
  t = performance.now();
  const out = await asr(audio);
  console.log(`run ${i + 1}: ${Math.round(performance.now() - t)} ms →`, JSON.stringify(out.text));
}
