import { LOBES } from '@aios/agents/events';
import { brainNoise, brainstemPoint, cerebellumPoint, classifyRegion, cortexSurfacePoint, DEFAULT_SEED, LOBE_INDEX, STRUCTURE, type Vec3 } from './brain-geometry';

/**
 * The brain's skin: an indexed triangle mesh built from the same anatomy functions
 * as the point cloud, so every synapse sits on (or just under) this surface.
 *  · cerebrum   two UV-sphere hemispheres pushed through `deformCortex`
 *  · cerebellum two foliated lobes
 *  · brainstem  a tapered tube
 * Attributes per vertex: aFold (gyrus crest > 0 > sulcus), aLobe, aStructure, aHemi.
 * No three.js dependency, so it is generated and tested in Node.
 */
export interface BrainSurface {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  fold: Float32Array;
  lobes: Float32Array;
  structures: Float32Array;
  hemis: Float32Array;
  vertexCount: number;
  triangleCount: number;
  stats: { cortex: number; cerebellum: number; brainstem: number };
}

interface Builder {
  pos: number[];
  fold: number[];
  lobe: number[];
  structure: number[];
  hemi: number[];
  idx: number[];
}

/** Appends a closed UV grid (`w` around × `h` down) whose vertices come from `at(u, v)`. */
function grid(b: Builder, w: number, h: number, at: (u: number, v: number) => { p: Vec3; fold: number; lobe: number; structure: number; hemi: number }, closed = true): number {
  const base = b.pos.length / 3;
  const cols = closed ? w : w + 1;
  for (let j = 0; j <= h; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      const v = at(i / w, j / h);
      b.pos.push(v.p[0], v.p[1], v.p[2]);
      b.fold.push(v.fold);
      b.lobe.push(v.lobe);
      b.structure.push(v.structure);
      b.hemi.push(v.hemi);
    }
  }
  for (let j = 0; j < h; j += 1) {
    for (let i = 0; i < w; i += 1) {
      const a = base + j * cols + i;
      const bIdx = base + j * cols + (closed ? (i + 1) % w : i + 1);
      const c = base + (j + 1) * cols + i;
      const d = base + (j + 1) * cols + (closed ? (i + 1) % w : i + 1);
      b.idx.push(a, c, bIdx, bIdx, c, d);
    }
  }
  return (h + 1) * cols;
}

/** Unit direction for sphere parameters: u around the equator, v from the top pole down. */
function dir(u: number, v: number): Vec3 {
  const theta = u * Math.PI * 2;
  const phi = v * Math.PI;
  return [Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta)];
}

function computeNormals(positions: number[], indices: number[]): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const ia = (indices[t] as number) * 3;
    const ib = (indices[t + 1] as number) * 3;
    const ic = (indices[t + 2] as number) * 3;
    const ax = positions[ia] as number;
    const ay = positions[ia + 1] as number;
    const az = positions[ia + 2] as number;
    const ux = (positions[ib] as number) - ax;
    const uy = (positions[ib + 1] as number) - ay;
    const uz = (positions[ib + 2] as number) - az;
    const vx = (positions[ic] as number) - ax;
    const vy = (positions[ic + 1] as number) - ay;
    const vz = (positions[ic + 2] as number) - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const i of [ia, ib, ic]) {
      normals[i] = (normals[i] as number) + nx;
      normals[i + 1] = (normals[i + 1] as number) + ny;
      normals[i + 2] = (normals[i + 2] as number) + nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i] as number, normals[i + 1] as number, normals[i + 2] as number) || 1;
    normals[i] = (normals[i] as number) / len;
    normals[i + 1] = (normals[i + 1] as number) / len;
    normals[i + 2] = (normals[i + 2] as number) / len;
  }
  return normals;
}

export function generateSurface(options: { seed?: number; detail?: 'full' | 'low' } = {}): BrainSurface {
  const { noise } = brainNoise(options.seed ?? DEFAULT_SEED);
  const detail = options.detail ?? 'full';
  const hemW = detail === 'full' ? 112 : 64;
  const hemH = detail === 'full' ? 72 : 40;
  const cbW = detail === 'full' ? 48 : 30;
  const cbH = detail === 'full' ? 30 : 18;
  const stemW = 24;
  const stemH = 16;
  const b: Builder = { pos: [], fold: [], lobe: [], structure: [], hemi: [], idx: [] };
  const stats = { cortex: 0, cerebellum: 0, brainstem: 0 };

  for (const h of [-1, 1] as const) {
    stats.cortex += grid(b, hemW, hemH, (u, v) => {
      const { p, sample } = cortexSurfacePoint(dir(u, v), h, noise);
      return { p, fold: sample.fold, lobe: LOBE_INDEX[classifyRegion(p[0], p[1], p[2], STRUCTURE.cortex)], structure: STRUCTURE.cortex, hemi: h };
    });
  }
  for (const h of [-1, 1] as const) {
    stats.cerebellum += grid(b, cbW, cbH, (u, v) => {
      const d = dir(u, v);
      const { p, folia } = cerebellumPoint(d, h, noise);
      // Folia ridges stand in for gyri: above the mean radius is a crest.
      return { p, fold: (folia - 1) * 8, lobe: LOBE_INDEX.operations, structure: STRUCTURE.cerebellum, hemi: h };
    });
  }
  stats.brainstem += grid(b, stemW, stemH, (u, v) => {
    const { p } = brainstemPoint(v, u * Math.PI * 2);
    return { p, fold: 0.15 * Math.sin(v * 40), lobe: LOBE_INDEX.operations, structure: STRUCTURE.brainstem, hemi: 0 };
  });

  const vertexCount = b.pos.length / 3;
  return {
    positions: new Float32Array(b.pos),
    normals: computeNormals(b.pos, b.idx),
    indices: new Uint32Array(b.idx),
    fold: new Float32Array(b.fold),
    lobes: new Float32Array(b.lobe),
    structures: new Float32Array(b.structure),
    hemis: new Float32Array(b.hemi),
    vertexCount,
    triangleCount: b.idx.length / 3,
    stats,
  };
}

const cache = new Map<string, BrainSurface>();

/** Generated once per detail level and reused across mounts, like the point cloud. */
export function getSurface(detail: 'full' | 'low'): BrainSurface {
  let surface = cache.get(detail);
  if (!surface) {
    surface = generateSurface({ detail });
    cache.set(detail, surface);
  }
  return surface;
}

/** Lobe hub list in shader order (index = LOBE_INDEX). */
export const LOBE_ORDER = LOBES;
