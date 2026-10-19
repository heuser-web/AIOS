import * as THREE from 'three';

export interface RingLabel {
  text: string;
  /** Where the label starts, in degrees clockwise from the top. */
  at: number;
  strong?: boolean;
}

const WIDTH = 4096;
const HEIGHT = 96;

/**
 * Ring band with angular UVs (u = clockwise angle, v = radius), so a flat canvas
 * of ticks and text wraps around the ring and reads upright across the top.
 */
export function createRingGeometry(radius: number, width: number, segments = 360): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const u = i / segments;
    const theta = Math.PI / 2 - u * Math.PI * 2;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    positions.push(c * (radius - width / 2), s * (radius - width / 2), 0, c * (radius + width / 2), s * (radius + width / 2), 0);
    uvs.push(u, 0, u, 1);
    if (i < segments) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/** Draws degree ticks, numerals and status labels; tint comes from the shader. */
export function drawRing(canvas: HTMLCanvasElement, labels: RingLabel[], options: { numerals?: boolean } = {}): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  const mid = HEIGHT / 2;
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillRect(0, mid - 1, WIDTH, 2);
  for (let deg = 0; deg < 360; deg += 1) {
    const x = (deg / 360) * WIDTH;
    const major = deg % 30 === 0;
    const medium = deg % 10 === 0;
    const minor = deg % 5 === 0;
    const h = major ? 30 : medium ? 18 : minor ? 11 : 5;
    ctx.fillStyle = `rgba(255,255,255,${major ? 0.95 : medium ? 0.7 : 0.4})`;
    ctx.fillRect(x - (major ? 1.5 : 0.75), mid - h / 2, major ? 3 : 1.5, h);
    if (options.numerals && major) {
      ctx.font = '600 22px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(`${String(deg).padStart(3, '0')}°`, x + 6, mid - 14);
    }
  }
  for (const label of labels) {
    const x = ((label.at % 360) / 360) * WIDTH;
    ctx.font = `${label.strong ? 700 : 500} 26px ui-monospace, SFMono-Regular, Menlo, monospace`;
    const width = ctx.measureText(label.text).width;
    ctx.fillStyle = 'rgba(0,0,0,0)';
    ctx.clearRect(x - 10, mid + 4, width + 20, 36);
    ctx.fillStyle = `rgba(255,255,255,${label.strong ? 1 : 0.78})`;
    ctx.fillText(label.text, x, mid + 32);
  }
}

export function createRingCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  return canvas;
}
