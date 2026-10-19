'use client';

import { useEffect, useRef } from 'react';
import { LOBE_META, LOBES, type Lobe } from '@aios/agents/events';
import { sampleAudio } from '@/lib/jarvis/audio';
import { brainBus, getJarvis } from '@/lib/jarvis/store';
import { getBrain } from './brain-geometry';

/**
 * Graceful degradation: the same procedural brain, projected on a 2D canvas, still
 * lit by real lobe events and audio. Used when WebGL2 is unavailable or lost.
 */
export function BrainFallback2D({ reason }: { reason: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const geometry = getBrain('low');
    const stride = 1;
    let frame = 0;
    let angle = 0.6;
    const colors = LOBES.map((l) => LOBE_META[l].color);
    const draw = () => {
      const now = performance.now();
      sampleAudio(now);
      const s = getJarvis();
      const ratio = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (el.width !== Math.round(w * ratio) || el.height !== Math.round(h * ratio)) {
        el.width = Math.round(w * ratio);
        el.height = Math.round(h * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!s.settings.reducedMotion && !s.pendingApprovals.length) angle += 0.0035;
      const scale = Math.min(w, h) * 0.4 * (1 + brainBus.audio.bass * 0.06);
      const cx = w / 2;
      const cy = h / 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const locked = s.pendingApprovals.length > 0;
      const act = LOBES.map((l: Lobe) => Math.min(1, Math.exp(-(now - brainBus.fire[l]) / 1700) * brainBus.intensity[l] + (s.runningLobes[l] > 0 ? 0.55 : 0) + (s.selectedLobe === l ? 0.6 : 0)));
      for (let i = 0; i < geometry.count; i += stride) {
        const x = geometry.positions[i * 3] as number;
        const y = geometry.positions[i * 3 + 1] as number;
        const z = geometry.positions[i * 3 + 2] as number;
        const rx = x * cos + z * sin;
        const rz = -x * sin + z * cos;
        const depth = 0.55 + 0.45 * ((rz + 1) / 2);
        const lobe = geometry.lobes[i] as number;
        const a = act[lobe] ?? 0;
        ctx.globalAlpha = Math.min(1, (0.55 + a * 0.45) * depth);
        ctx.fillStyle = locked ? '#F43F5E' : a > 0.15 ? (colors[lobe] as string) : lobe === 3 ? '#f2b84b' : '#37c6dd';
        const size = (1.3 + a) * depth * 1.9;
        ctx.fillRect(cx + rx * scale - size / 2, cy - y * scale - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className="brain-fallback" role="img" aria-label={`Neural core, 2D mode. ${reason}`}>
      <canvas ref={canvas} />
      <span className="brain-fallback-note" role="status">{reason}</span>
    </div>
  );
}
