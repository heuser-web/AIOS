'use client';

import { useEffect, useRef } from 'react';
import { sampleAudio } from '@/lib/jarvis/audio';
import { brainBus, getJarvis, useJarvisStore, type AudioSource } from '@/lib/jarvis/store';

const LABELS: Record<AudioSource, string> = {
  none: 'AUDIO STANDBY',
  mic: 'MIC · LIVE FFT',
  voice: 'VOICE · LIVE FFT',
  realtime: 'REALTIME · LIVE FFT',
  chime: 'CHIME · LIVE FFT',
  ignition: 'IGNITION · LIVE FFT',
  envelope: 'VOICE · WORD-TIMED ENVELOPE',
};

/** Live voice waveform. Drawn from the shared buffers in rAF; React never re-renders it per frame. */
export function Waveform() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const source = useJarvisStore((s) => s.audioSource);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    let frame = 0;
    const bars = 28;
    const draw = () => {
      const now = performance.now();
      sampleAudio(now);
      const ratio = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (el.width !== Math.round(w * ratio)) {
        el.width = Math.round(w * ratio);
        el.height = Math.round(h * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const state = getJarvis();
      const bins = state.audioFrequencyData;
      const audio = brainBus.audio;
      const locked = state.pendingApprovals.length > 0;
      const gap = 2;
      const bw = (w - gap * (bars - 1)) / bars;
      for (let i = 0; i < bars; i += 1) {
        let v: number;
        if (audio.source === 'envelope') v = audio.level * (0.35 + 0.65 * Math.abs(Math.sin(i * 1.7 + now / 90)));
        else if (audio.source === 'none') v = 0.04 + 0.03 * Math.sin(now / 600 + i * 0.6);
        else v = bins[Math.min(bins.length - 1, Math.floor((i / bars) * bins.length * 0.75))] ?? 0;
        const bh = Math.max(2, v * h);
        ctx.fillStyle = locked ? '#F43F5E' : audio.source === 'none' ? 'rgba(80,150,170,0.55)' : audio.source === 'envelope' ? '#7fdcf0' : '#00F0FF';
        ctx.globalAlpha = 0.45 + 0.55 * Math.min(1, v * 1.5);
        ctx.fillRect(i * (bw + gap), (h - bh) / 2, bw, bh);
      }
      ctx.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className="waveform" title={source === 'envelope' ? 'The browser voice exposes no audio stream, so this is timed from word boundaries — not an FFT.' : 'Live frequency analysis of the active audio source.'}>
      <canvas ref={canvas} aria-hidden />
      <span className={`waveform-label${source === 'envelope' ? ' is-estimate' : ''}`}>{LABELS[source]}</span>
    </div>
  );
}
