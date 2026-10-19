/**
 * PCM helpers shared by the browser recorder and the local transcription route:
 * a minimal WAV reader/writer and a resampler to Whisper's 16 kHz input rate.
 * Pure functions — no DOM or Node APIs — so both sides use the same tested code.
 */

export const WHISPER_RATE = 16_000;

export interface DecodedWav {
  sampleRate: number;
  channels: number;
  samples: Float32Array;
}

/** Minimal RIFF/WAVE reader: PCM 16-bit or float32, any rate, mixed down to mono. */
export function parseWav(bytes: Uint8Array): DecodedWav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) => String.fromCharCode(bytes[offset] ?? 0, bytes[offset + 1] ?? 0, bytes[offset + 2] ?? 0, bytes[offset + 3] ?? 0);
  if (bytes.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file');
  let offset = 12;
  let format = 0;
  let channels = 1;
  let sampleRate = 0;
  let bits = 0;
  let data: { start: number; length: number } | null = null;
  while (offset + 8 <= bytes.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      // WAVE_FORMAT_EXTENSIBLE: the real format code is the first two bytes of the sub-format GUID.
      if (format === 0xfffe && size >= 26) format = view.getUint16(body + 24, true);
    } else if (id === 'data') {
      data = { start: body, length: Math.min(size, bytes.byteLength - body) };
      break;
    }
    offset = body + size + (size % 2);
  }
  if (!data || !sampleRate || !channels) throw new Error('WAV is missing fmt or data');
  const pcm16 = format === 1 && bits === 16;
  const float32 = format === 3 && bits === 32;
  if (!pcm16 && !float32) throw new Error(`Unsupported WAV encoding (format ${format}, ${bits}-bit)`);
  const frameBytes = (bits / 8) * channels;
  const frames = Math.floor(data.length / frameBytes);
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) {
      const at = data.start + i * frameBytes + c * (bits / 8);
      sum += pcm16 ? view.getInt16(at, true) / 32768 : view.getFloat32(at, true);
    }
    samples[i] = sum / channels;
  }
  return { sampleRate, channels, samples };
}

/** Mono 16-bit PCM WAV. */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i] as number));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

/** Box pre-filter (anti-aliasing) plus linear interpolation; plenty for speech into Whisper. */
export function resampleTo16k(samples: Float32Array, fromRate: number): Float32Array {
  if (fromRate === WHISPER_RATE) return samples;
  const ratio = fromRate / WHISPER_RATE;
  const length = Math.floor(samples.length / ratio);
  const out = new Float32Array(length);
  const half = Math.max(0, Math.floor(ratio / 2));
  const at = (k: number) => {
    if (half === 0) return samples[Math.min(samples.length - 1, Math.max(0, k))] as number;
    let sum = 0;
    let n = 0;
    for (let j = k - half; j <= k + half; j += 1) {
      if (j < 0 || j >= samples.length) continue;
      sum += samples[j] as number;
      n += 1;
    }
    return n ? sum / n : 0;
  };
  for (let i = 0; i < length; i += 1) {
    const position = i * ratio;
    const base = Math.floor(position);
    const frac = position - base;
    out[i] = frac === 0 ? at(base) : at(base) * (1 - frac) + at(base + 1) * frac;
  }
  return out;
}

/** RMS of a block, as a 0..1 meter value on a -60…-12 dBFS scale. */
export function meterLevel(rms: number): number {
  if (rms <= 0) return 0;
  const db = 20 * Math.log10(rms);
  return Math.max(0, Math.min(1, (db + 60) / 48));
}
