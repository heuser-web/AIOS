import { createNoise3D, type NoiseFunction3D } from 'simplex-noise';
import { LOBES, type Lobe } from '@aios/agents/events';
import { MEMORY_TIERS, type MemoryTier } from '@aios/memory/types';

/**
 * Procedural brain: no model files, deterministic for a seed.
 *  · cerebrum   two deformed ellipsoids split by a longitudinal fissure, with
 *               simplex-ridged gyri/sulci, a Sylvian fissure, central sulcus and temporal lobes
 *  · cerebellum two foliated lobes under the occipital pole
 *  · brainstem  a tapered column
 *  · core       five concentric shells — one per memory tier — inside the temporal core
 * Regions follow the brief: prefrontal z > 0.4, left x < −0.1, right x > 0.1,
 * bottom y < −0.4, memory in the inner core.
 */

export const LOBE_INDEX: Record<Lobe, number> = { orchestrator: 0, coding: 1, research: 2, memory: 3, operations: 4 };
export const STRUCTURE = { cortex: 0, cerebellum: 1, brainstem: 2, core: 3 } as const;
export type Structure = (typeof STRUCTURE)[keyof typeof STRUCTURE];
export const FISSURE_HALF_GAP = 0.03;
export const CORE_CENTER: readonly [number, number, number] = [0, 0.05, -0.04];
export const CORE_RADII: readonly number[] = [0.06, 0.1, 0.14, 0.18, 0.22];

export type Vec3 = [number, number, number];

/** Cerebrum proportions shared by the point cloud and the surface mesh (brain-surface.ts). */
export const CORTEX = {
  A: 0.5,
  B: 0.6,
  C: 0.96,
  medialFlat: 0.62,
  /** Vertical lift of the cerebrum above the origin. */
  lift: 0.06,
  /** Lowest a cortex point may sit (the temporal poles stop here). */
  floor: -0.395,
  /** Half the distance between hemisphere centres. */
  centerX: 0.5 * (1 - 0.62) + FISSURE_HALF_GAP,
} as const;

export interface CortexSample {
  /** Deformed ellipsoid coordinates before the fold scale and hemisphere offset. */
  ex: number;
  ey: number;
  ez: number;
  /** Ridged gyri/sulci value: crests above zero, sulci below (≈ −0.45 … 0.55). */
  fold: number;
  sylvian: number;
  central: number;
  /** Radial scale that carves the folds and fissures into the ellipsoid. */
  k: number;
  medial: number;
  temporal: number;
}

const smoothStep = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/**
 * One hemisphere's anatomy for a unit direction `d`: ellipsoid proportions, the flattened
 * medial wall, temporal lobe, Sylvian and central sulci, and two octaves of ridged noise
 * for gyri. Pure: the same `d`, `h` and noise field always give the same sample.
 */
export function deformCortex(d: Vec3, h: -1 | 1, noise: NoiseFunction3D): CortexSample {
  const [dx, dy, dz] = d;
  const { A, B, C, medialFlat } = CORTEX;
  const medial = smoothStep(0, 0.35, -dx * h);
  let ex = dx * A * (1 - medialFlat * medial);
  let ey = dy * B * (dy < 0 ? 0.6 : 1);
  const ez = dz * C;
  ex *= 1 - 0.14 * dz * dz;
  ey *= 1 - 0.22 * Math.max(0, dz) ** 2 - 0.16 * Math.max(0, -dz) ** 2;
  const lateral = Math.max(0, dx * h);
  const temporal = smoothStep(0.25, 0.75, lateral) * smoothStep(-0.05, -0.55, dy) * smoothStep(-0.55, 0.15, dz) * (1 - smoothStep(0.35, 0.7, dz));
  ex += h * 0.07 * temporal;
  ey -= 0.04 * temporal;
  const sylvian = Math.exp(-((dy - (-0.12 + 0.18 * dz)) ** 2) / 0.006) * smoothStep(0.45, 0.85, lateral) * smoothStep(-0.55, 0.35, dz);
  const central = Math.exp(-((dz - 0.05 - 0.12 * dy) ** 2) / 0.0035) * smoothStep(0.1, 0.6, dy);
  const ridgedA = 1 - Math.abs(noise(ex * 3.2 + h * 7.1, ey * 3.2, ez * 3.2));
  const ridgedB = 1 - Math.abs(noise(ex * 6.6 - 2.3, ey * 6.6 + h * 3.7, ez * 6.6));
  const fold = 0.62 * ridgedA * ridgedA + 0.38 * ridgedB * ridgedB - 0.45;
  const k = 1 + 0.06 * fold - 0.06 * sylvian - 0.035 * central;
  return { ex, ey, ez, fold, sylvian, central, k, medial, temporal };
}

/** The cortex surface for a direction: the point cloud sits on this skin (minus its random depth jitter). */
export function cortexSurfacePoint(d: Vec3, h: -1 | 1, noise: NoiseFunction3D): { p: Vec3; sample: CortexSample } {
  const sample = deformCortex(d, h, noise);
  const p: Vec3 = [sample.ex * sample.k + h * CORTEX.centerX, sample.ey * sample.k + CORTEX.lift, sample.ez * sample.k];
  if (Math.abs(p[0]) < FISSURE_HALF_GAP) p[0] = h * FISSURE_HALF_GAP;
  if (p[1] < CORTEX.floor) p[1] = CORTEX.floor;
  return { p, sample };
}

/** Foliated cerebellar lobe (h = −1 left, 1 right) for a unit direction. */
export function cerebellumPoint(d: Vec3, h: -1 | 1, noise: NoiseFunction3D): { p: Vec3; folia: number } {
  const folia = 1 + 0.05 * Math.sin(d[1] * 38 + noise(d[0] * 3, d[1] * 3, d[2] * 3) * 2);
  return { p: [h * 0.16 + d[0] * 0.21 * folia, -0.53 + d[1] * 0.12 * folia, -0.58 + d[2] * 0.19 * folia], folia };
}

/** Tapered brainstem column: `t` runs 0 (top, under the core) → 1 (bottom). */
export function brainstemPoint(t: number, angle: number): { p: Vec3; n: Vec3 } {
  const radius = 0.085 - 0.03 * t;
  const center: Vec3 = [0, -0.42 - 0.5 * t, -0.22 - 0.13 * t];
  return { p: [center[0] + Math.cos(angle) * radius, center[1], center[2] + Math.sin(angle) * radius], n: [Math.cos(angle), 0, Math.sin(angle)] };
}

/** Seeded noise field shared by every structure, so the surface and the points agree. */
export function brainNoise(seed = DEFAULT_SEED): { random: () => number; noise: NoiseFunction3D } {
  const random = mulberry32(seed);
  return { random, noise: createNoise3D(random) };
}

export const DEFAULT_SEED = 20261017;

export interface BrainGeometry {
  count: number;
  positions: Float32Array;
  normals: Float32Array;
  lobes: Float32Array;
  structures: Float32Array;
  seeds: Float32Array;
  tiers: Float32Array;
  segments: { positions: Float32Array; lobes: Float32Array; seeds: Float32Array; progress: Float32Array; count: number };
  routes: { positions: Float32Array; path: Float32Array; progress: Float32Array; colors: Float32Array; index: Record<string, number>; count: number };
  hubs: Record<Lobe, Vec3>;
  tierNodes: Record<MemoryTier, number[]>;
  bounds: { min: Vec3; max: Vec3 };
  stats: { cortex: number; cerebellum: number; brainstem: number; core: number; segments: number; callosal: number; routes: number };
}

export function classifyRegion(x: number, y: number, z: number, structure: Structure): Lobe {
  if (structure === STRUCTURE.core) return 'memory';
  if (structure === STRUCTURE.cerebellum || structure === STRUCTURE.brainstem) return 'operations';
  if (y < -0.4) return 'operations';
  if (z > 0.4) return 'orchestrator';
  if (x < -0.1) return 'coding';
  if (x > 0.1) return 'research';
  return x < 0 ? 'coding' : 'research';
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable node for a memory id inside its tier's shell (same id → same light). */
export function memoryNodeIndex(geometry: BrainGeometry, id: string, tier: MemoryTier): number | null {
  const nodes = geometry.tierNodes[tier];
  if (!nodes?.length) return null;
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619) >>> 0;
  return nodes[hash % nodes.length] ?? null;
}

export const routeKey = (from: Lobe, to: Lobe) => `${from}>${to}`;

const LOBE_RGB: Record<Lobe, Vec3> = {
  orchestrator: [0, 0.941, 1],
  coding: [0.063, 0.725, 0.506],
  research: [0.545, 0.361, 0.965],
  memory: [0.961, 0.62, 0.043],
  operations: [0.22, 0.741, 0.973],
};

export function generateBrain(options: { seed?: number; detail?: 'full' | 'low' } = {}): BrainGeometry {
  const { random, noise } = brainNoise(options.seed ?? DEFAULT_SEED);
  const detail = options.detail ?? 'full';
  const perHemisphere = detail === 'full' ? 2350 : 1200;
  const cerebellumCount = detail === 'full' ? 480 : 260;
  const stemCount = detail === 'full' ? 140 : 80;
  const shellCounts = [24, 48, 78, 110, 150];

  const pos: number[] = [];
  const nrm: number[] = [];
  const lobe: number[] = [];
  const structure: number[] = [];
  const seed: number[] = [];
  const tier: number[] = [];
  const add = (p: Vec3, n: Vec3, s: Structure, t = -1) => {
    pos.push(p[0], p[1], p[2]);
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    nrm.push(n[0] / len, n[1] / len, n[2] / len);
    structure.push(s);
    lobe.push(LOBE_INDEX[classifyRegion(p[0], p[1], p[2], s)]);
    seed.push(random());
    tier.push(t);
  };
  const golden = Math.PI * (3 - Math.sqrt(5));
  const fib = (i: number, n: number): Vec3 => {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * golden;
    return [Math.cos(theta) * r, y, Math.sin(theta) * r];
  };

  // ── Cerebrum ────────────────────────────────────────────────────────────
  for (const h of [-1, 1] as const) {
    for (let i = 0; i < perHemisphere; i += 1) {
      const d = fib(i, perHemisphere);
      const jitter = 0.012;
      d[0] += (random() - 0.5) * jitter;
      d[1] += (random() - 0.5) * jitter;
      d[2] += (random() - 0.5) * jitter;
      const c = deformCortex(d, h, noise);
      // A fraction of points sit just under the skin, so the cortex reads as a volume, not a shell.
      const depth = random() < 0.28 ? 0.93 + random() * 0.06 : 1;
      const k = c.k * depth;
      const p: Vec3 = [c.ex * k + h * CORTEX.centerX, c.ey * k + CORTEX.lift, c.ez * k];
      // A cortex point never crosses the fissure.
      if (Math.abs(p[0]) < FISSURE_HALF_GAP) p[0] = h * FISSURE_HALF_GAP;
      if (p[1] < CORTEX.floor) p[1] = CORTEX.floor;
      add(p, [d[0] * (c.medial > 0.5 ? 0.4 : 1), d[1], d[2]], STRUCTURE.cortex);
    }
  }
  const cortexCount = lobe.length;

  // ── Cerebellum ──────────────────────────────────────────────────────────
  for (let i = 0; i < cerebellumCount; i += 1) {
    const h = i % 2 === 0 ? -1 : 1;
    const d = fib(Math.floor(i / 2), Math.ceil(cerebellumCount / 2));
    add(cerebellumPoint(d, h, noise).p, d, STRUCTURE.cerebellum);
  }

  // ── Brainstem ───────────────────────────────────────────────────────────
  for (let i = 0; i < stemCount; i += 1) {
    const stem = brainstemPoint(i / (stemCount - 1), i * golden);
    add(stem.p, stem.n, STRUCTURE.brainstem);
  }

  // ── Memory core: one shell per tier (working innermost → archival outermost) ──
  const tierNodes = Object.fromEntries(MEMORY_TIERS.map((t) => [t, [] as number[]])) as Record<MemoryTier, number[]>;
  MEMORY_TIERS.forEach((name, t) => {
    const n = shellCounts[t] ?? 60;
    const r = CORE_RADII[t] ?? 0.2;
    for (let i = 0; i < n; i += 1) {
      const d = fib(i, n);
      const wobble = 1 + (random() - 0.5) * 0.06;
      tierNodes[name].push(lobe.length);
      add([CORE_CENTER[0] + d[0] * r * wobble, CORE_CENTER[1] + d[1] * r * 0.85 * wobble, CORE_CENTER[2] + d[2] * r * 1.15 * wobble], d, STRUCTURE.core, t);
    }
  });

  const count = lobe.length;
  const positions = new Float32Array(pos);
  const P = (i: number): Vec3 => [positions[i * 3] as number, positions[i * 3 + 1] as number, positions[i * 3 + 2] as number];
  const dist2 = (a: Vec3, b: Vec3) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

  // ── Synaptic filaments: k nearest neighbours in a spatial hash ───────────
  const cell = 0.085;
  const grid = new Map<string, number[]>();
  const key = (p: Vec3) => `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)},${Math.floor(p[2] / cell)}`;
  for (let i = 0; i < count; i += 1) {
    const k = key(P(i));
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  }
  const edges = new Set<string>();
  const adjacency: number[][] = Array.from({ length: count }, () => []);
  const segPos: number[] = [];
  const segLobe: number[] = [];
  const segSeed: number[] = [];
  const segProg: number[] = [];
  const link = (a: number, b: number, visible = true) => {
    if (a === b || a < 0 || b < 0) return;
    const id = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (edges.has(id)) return;
    edges.add(id);
    (adjacency[a] as number[]).push(b);
    (adjacency[b] as number[]).push(a);
    if (!visible) return;
    const pa = P(a);
    const pb = P(b);
    segPos.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2]);
    const la = lobe[a] as number;
    const lb = lobe[b] as number;
    segLobe.push(la, lb);
    const s = random();
    segSeed.push(s, s);
    segProg.push(0, 1);
  };
  const neighbours = (i: number, k: number, radius: number, accept: (j: number) => boolean) => {
    const p = P(i);
    const cx = Math.floor(p[0] / cell);
    const cy = Math.floor(p[1] / cell);
    const cz = Math.floor(p[2] / cell);
    const found: Array<{ j: number; d: number }> = [];
    for (let x = -1; x <= 1; x += 1)
      for (let y = -1; y <= 1; y += 1)
        for (let z = -1; z <= 1; z += 1) {
          for (const j of grid.get(`${cx + x},${cy + y},${cz + z}`) ?? []) {
            if (j === i || !accept(j)) continue;
            const d = dist2(p, P(j));
            if (d < radius * radius) found.push({ j, d });
          }
        }
    found.sort((a, b) => a.d - b.d);
    return found.slice(0, k).map((f) => f.j);
  };
  for (let i = 0; i < count; i += 1) {
    const s = structure[i] as number;
    const pi = P(i);
    if (s === STRUCTURE.cortex) {
      for (const j of neighbours(i, 3, 0.078, (j) => structure[j] === STRUCTURE.cortex && pi[0] * (positions[j * 3] as number) > 0)) link(i, j);
    } else if (s === STRUCTURE.cerebellum) {
      for (const j of neighbours(i, 2, 0.07, (j) => structure[j] === STRUCTURE.cerebellum)) link(i, j);
    } else if (s === STRUCTURE.core) {
      const t = tier[i] as number;
      for (const j of neighbours(i, 2, 0.07, (j) => structure[j] === STRUCTURE.core && tier[j] === t)) link(i, j);
    }
  }
  // Brainstem column.
  for (let i = cortexCount + cerebellumCount; i < cortexCount + cerebellumCount + stemCount - 1; i += 1) link(i, i + 1);
  // Core lattice: each shell node to its nearest node one shell out.
  for (let t = 0; t < MEMORY_TIERS.length - 1; t += 1) {
    const inner = tierNodes[MEMORY_TIERS[t] as MemoryTier];
    const outer = tierNodes[MEMORY_TIERS[t + 1] as MemoryTier];
    for (const a of inner) {
      let best = -1;
      let bestD = Infinity;
      for (const b of outer) {
        const d = dist2(P(a), P(b));
        if (d < bestD) {
          bestD = d;
          best = b;
        }
      }
      if (best >= 0) link(a, best);
    }
  }
  const nearestOf = (from: Vec3, accept: (j: number) => boolean) => {
    let best = -1;
    let bestD = Infinity;
    for (let j = 0; j < count; j += 1) {
      if (!accept(j)) continue;
      const d = dist2(from, P(j));
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    return best;
  };
  // Corpus callosum: bridges across the fissure.
  let callosal = 0;
  const leftMedial = [] as number[];
  for (let i = 0; i < cortexCount; i += 1) {
    const p = P(i);
    if (p[0] < 0 && p[0] > -0.08 && p[1] > 0.02 && p[1] < 0.32 && Math.abs(p[2]) < 0.48) leftMedial.push(i);
  }
  for (let n = 0; n < leftMedial.length && callosal < 40; n += Math.max(1, Math.floor(leftMedial.length / 40))) {
    const a = leftMedial[n] as number;
    const pa = P(a);
    const b = nearestOf([-pa[0], pa[1], pa[2]], (j) => structure[j] === STRUCTURE.cortex && (positions[j * 3] as number) > 0);
    if (b >= 0) {
      link(a, b);
      callosal += 1;
    }
  }
  // Thalamocortical projections: the outer memory shell reaches the cortex.
  const outerShell = tierNodes.archival;
  for (let n = 0; n < outerShell.length; n += 6) {
    const a = outerShell[n] as number;
    const pa = P(a);
    const dir: Vec3 = [pa[0] - CORE_CENTER[0], pa[1] - CORE_CENTER[1], pa[2] - CORE_CENTER[2]];
    const target: Vec3 = [pa[0] + dir[0] * 2.2, pa[1] + dir[1] * 2.2, pa[2] + dir[2] * 2.2];
    const b = nearestOf(target, (j) => structure[j] === STRUCTURE.cortex);
    if (b >= 0) link(a, b);
  }
  // Cerebellar peduncles and the stem's connection up into the core.
  for (let n = 0; n < 12; n += 1) {
    const a = cortexCount + Math.floor((n / 12) * cerebellumCount);
    const b = nearestOf(P(a), (j) => structure[j] === STRUCTURE.cortex && (positions[j * 3 + 2] as number) < -0.35);
    if (b >= 0) link(a, b);
  }
  const stemTop = cortexCount + cerebellumCount;
  link(stemTop, nearestOf(P(stemTop), (j) => structure[j] === STRUCTURE.cerebellum));
  link(stemTop, nearestOf(P(stemTop), (j) => structure[j] === STRUCTURE.core && tier[j] === MEMORY_TIERS.length - 1));

  // ── Hubs and routing paths (breadth-first search over the filaments) ─────
  const lobeOf = (j: number) => LOBES[lobe[j] as number] as Lobe;
  const hubNear = (target: Vec3, l: Lobe) => nearestOf(target, (j) => lobeOf(j) === l);
  const hubIndex: Record<Lobe, number> = {
    orchestrator: hubNear([-0.26, 0.28, 0.82], 'orchestrator'),
    coding: hubNear([-0.6, 0.12, -0.2], 'coding'),
    research: hubNear([0.6, 0.12, -0.2], 'research'),
    memory: tierNodes.working[0] ?? hubNear(CORE_CENTER as Vec3, 'memory'),
    operations: hubNear([0, -0.5, -0.6], 'operations'),
  };
  const rightPrefrontal = hubNear([0.26, 0.28, 0.82], 'orchestrator');
  const startFor = (from: Lobe, to: Lobe) => (from === 'orchestrator' && (to === 'research' || to === 'operations') ? rightPrefrontal : hubIndex[from]);
  const endFor = (from: Lobe, to: Lobe) => (to === 'orchestrator' && (from === 'research' || from === 'operations') ? rightPrefrontal : hubIndex[to]);
  const bfs = (a: number, b: number): number[] | null => {
    const prev = new Int32Array(count).fill(-1);
    prev[a] = a;
    const queue = [a];
    for (let q = 0; q < queue.length; q += 1) {
      const u = queue[q] as number;
      if (u === b) break;
      for (const v of adjacency[u] as number[]) {
        if (prev[v] !== -1) continue;
        prev[v] = u;
        queue.push(v);
      }
    }
    if (prev[b] === -1) return null;
    const path = [b];
    for (let u = b; u !== a; u = prev[u] as number) path.push(prev[u] as number);
    return path.reverse();
  };
  const routePos: number[] = [];
  const routePath: number[] = [];
  const routeProg: number[] = [];
  const routeColor: number[] = [];
  const routeIndex: Record<string, number> = {};
  let routeN = 0;
  for (const from of LOBES) {
    for (const to of LOBES) {
      if (from === to) continue;
      const a = startFor(from, to);
      const b = endFor(from, to);
      let nodes: Vec3[] = [];
      const path = a >= 0 && b >= 0 ? bfs(a, b) : null;
      if (path && path.length > 1) nodes = path.map(P);
      else {
        const pa = P(a);
        const pb = P(b);
        nodes = Array.from({ length: 16 }, (_, i) => {
          const t = i / 15;
          return [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t + Math.sin(t * Math.PI) * 0.12, pa[2] + (pb[2] - pa[2]) * t] as Vec3;
        });
      }
      const lengths = [0];
      for (let i = 1; i < nodes.length; i += 1) lengths.push((lengths[i - 1] as number) + Math.sqrt(dist2(nodes[i - 1] as Vec3, nodes[i] as Vec3)));
      const total = (lengths[lengths.length - 1] as number) || 1;
      const color = LOBE_RGB[to];
      for (let i = 0; i < nodes.length - 1; i += 1) {
        const p0 = nodes[i] as Vec3;
        const p1 = nodes[i + 1] as Vec3;
        routePos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
        routePath.push(routeN, routeN);
        routeProg.push((lengths[i] as number) / total, (lengths[i + 1] as number) / total);
        routeColor.push(...color, ...color);
      }
      routeIndex[routeKey(from, to)] = routeN;
      routeN += 1;
    }
  }

  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i += 1) {
    const p = P(i);
    for (let a = 0; a < 3; a += 1) {
      min[a] = Math.min(min[a] as number, p[a] as number);
      max[a] = Math.max(max[a] as number, p[a] as number);
    }
  }

  return {
    count,
    positions,
    normals: new Float32Array(nrm),
    lobes: new Float32Array(lobe),
    structures: new Float32Array(structure),
    seeds: new Float32Array(seed),
    tiers: new Float32Array(tier),
    segments: { positions: new Float32Array(segPos), lobes: new Float32Array(segLobe), seeds: new Float32Array(segSeed), progress: new Float32Array(segProg), count: segPos.length / 6 },
    routes: { positions: new Float32Array(routePos), path: new Float32Array(routePath), progress: new Float32Array(routeProg), colors: new Float32Array(routeColor), index: routeIndex, count: routeN },
    hubs: Object.fromEntries(LOBES.map((l) => [l, P(hubIndex[l])])) as Record<Lobe, Vec3>,
    tierNodes,
    bounds: { min, max },
    stats: { cortex: cortexCount, cerebellum: cerebellumCount, brainstem: stemCount, core: count - cortexCount - cerebellumCount - stemCount, segments: segPos.length / 6, callosal, routes: routeN },
  };
}

const cache = new Map<string, BrainGeometry>();

/** Geometry is generated once per detail level and reused across mounts. */
export function getBrain(detail: 'full' | 'low'): BrainGeometry {
  let geometry = cache.get(detail);
  if (!geometry) {
    geometry = generateBrain({ detail });
    cache.set(detail, geometry);
  }
  return geometry;
}
