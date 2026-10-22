import * as THREE from 'three';
import { classifyRegion, LOBE_INDEX, STRUCTURE, type Structure } from './brain-geometry';
import type { BrainSurface } from './brain-surface';

/**
 * A generated brain mesh (Higgsfield Hunyuan3D, optimized by scripts/brain-mesh.mjs) turned into the
 * same BrainSurface the procedural skin uses, so the shader and its uniforms never know the difference.
 * The mesh is rotated into the procedural frame (+y up, +z frontal), welded, and fitted to the
 * procedural brain's length and crown so the point cloud underneath still reads as inside it.
 * No React here: the loader lives in NeuralBrainCore and this stays testable in Node.
 */

const WELD_STEPS = 131071; // 17 bits per axis keeps the packed key exact in a float64

/** The generated GLB has its frontal lobe at −x; the HUD wants it at +z. */
export const MESH_ROTATION = new THREE.Euler(0, Math.PI / 2, 0);

export interface FitTarget {
  /** Front-to-back length of the whole brain, cerebellum included. */
  length: number;
  /** Frontmost point of the cerebrum. */
  front: number;
  /** Height of the crown. */
  top: number;
}

/** Where the procedural brain sits (see CORTEX and cerebellumPoint in brain-geometry.ts). */
export const PROCEDURAL_FIT: FitTarget = { length: 1.74, front: 0.96, top: 0.66 };

type Part = { geometry: THREE.BufferGeometry; matrix?: THREE.Matrix4 };

/** Welded, rotated and fitted positions plus triangle corners. Generated GLBs arrive with UV seams split. */
function weldAndFit(parts: Part[], fit: FitTarget): { positions: Float32Array; indices: number[] } {
  if (!parts.length) throw new Error('Brain model has no meshes.');
  const rotate = new THREE.Matrix4().makeRotationFromEuler(MESH_ROTATION);
  const total = parts.reduce((sum, part) => sum + part.geometry.getAttribute('position').count, 0);
  const raw = new Float32Array(total * 3);
  const corners: number[] = [];
  const v = new THREE.Vector3();
  let base = 0;
  for (const part of parts) {
    const attribute = part.geometry.getAttribute('position');
    const matrix = part.matrix ? rotate.clone().multiply(part.matrix) : rotate;
    for (let i = 0; i < attribute.count; i += 1) {
      v.set(attribute.getX(i), attribute.getY(i), attribute.getZ(i)).applyMatrix4(matrix);
      raw.set([v.x, v.y, v.z], (base + i) * 3);
    }
    const index = part.geometry.getIndex();
    if (index) for (let k = 0; k < index.count; k += 1) corners.push(base + index.getX(k));
    else for (let k = 0; k < attribute.count; k += 1) corners.push(base + k);
    base += attribute.count;
  }

  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < total; i += 1) {
    v.fromArray(raw, i * 3);
    min.min(v);
    max.max(v);
  }
  // Uniform scale from front-to-back length; x centred, crown and frontal pole pinned to the target.
  const scale = fit.length / Math.max(max.z - min.z, 1e-9);
  const cx = (min.x + max.x) / 2;
  for (let i = 0; i < total; i += 1) {
    raw[i * 3] = ((raw[i * 3] as number) - cx) * scale;
    raw[i * 3 + 1] = ((raw[i * 3 + 1] as number) - max.y) * scale + fit.top;
    raw[i * 3 + 2] = ((raw[i * 3 + 2] as number) - max.z) * scale + fit.front;
  }

  const grid = (x: number) => Math.round(((x + 2) / 4) * WELD_STEPS);
  const remap = new Int32Array(total).fill(-1);
  const byKey = new Map<number, number>();
  const welded: number[] = [];
  for (let i = 0; i < total; i += 1) {
    const x = raw[i * 3] as number;
    const y = raw[i * 3 + 1] as number;
    const z = raw[i * 3 + 2] as number;
    const key = (grid(x) * (WELD_STEPS + 1) + grid(y)) * (WELD_STEPS + 1) + grid(z);
    let id = byKey.get(key);
    if (id === undefined) {
      id = welded.length / 3;
      byKey.set(key, id);
      welded.push(x, y, z);
    }
    remap[i] = id;
  }
  const indices: number[] = [];
  for (let t = 0; t + 2 < corners.length; t += 3) {
    const a = remap[corners[t] as number] as number;
    const b = remap[corners[t + 1] as number] as number;
    const c = remap[corners[t + 2] as number] as number;
    if (a !== b && b !== c && a !== c) indices.push(a, b, c);
  }
  return { positions: new Float32Array(welded), indices };
}

/**
 * Per-vertex mean-curvature sign, normalized to [-1, 1]: positive on gyral crests, negative in
 * sulci, the same convention as the procedural `aFold`. Works on each vertex's ring of edges and
 * a neighbour-average pass that suppresses triangle noise.
 */
export function computeConvexity(positions: Float32Array, normals: Float32Array, indices: ArrayLike<number>, smoothingPasses = 2): Float32Array {
  const count = positions.length / 3;
  const sum = new Float32Array(count);
  const degree = new Float32Array(count);
  const at = (a: ArrayLike<number>, i: number) => a[i] as number;
  const edge = (a: number, b: number) => {
    const dx = at(positions, b * 3) - at(positions, a * 3);
    const dy = at(positions, b * 3 + 1) - at(positions, a * 3 + 1);
    const dz = at(positions, b * 3 + 2) - at(positions, a * 3 + 2);
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < 1e-14) return;
    sum[a] = at(sum, a) - (at(normals, a * 3) * dx + at(normals, a * 3 + 1) * dy + at(normals, a * 3 + 2) * dz) / d2;
    sum[b] = at(sum, b) + (at(normals, b * 3) * dx + at(normals, b * 3 + 1) * dy + at(normals, b * 3 + 2) * dz) / d2;
    degree[a] = at(degree, a) + 1;
    degree[b] = at(degree, b) + 1;
  };
  for (let t = 0; t < indices.length; t += 3) {
    const a = at(indices, t);
    const b = at(indices, t + 1);
    const c = at(indices, t + 2);
    edge(a, b);
    edge(b, c);
    edge(c, a);
  }
  let values = new Float32Array(count);
  for (let i = 0; i < count; i += 1) values[i] = at(degree, i) ? (2 * at(sum, i)) / at(degree, i) : 0;
  for (let pass = 0; pass < smoothingPasses; pass += 1) {
    const acc = new Float32Array(count);
    for (let t = 0; t < indices.length; t += 3) {
      const a = at(indices, t);
      const b = at(indices, t + 1);
      const c = at(indices, t + 2);
      acc[a] = at(acc, a) + at(values, b) + at(values, c);
      acc[b] = at(acc, b) + at(values, a) + at(values, c);
      acc[c] = at(acc, c) + at(values, a) + at(values, b);
    }
    const next = new Float32Array(count);
    for (let i = 0; i < count; i += 1) next[i] = at(degree, i) ? 0.5 * at(values, i) + 0.5 * (at(acc, i) / at(degree, i)) : at(values, i);
    values = next;
  }
  const magnitudes = Float32Array.from(values, Math.abs).sort();
  const scale = magnitudes[Math.floor(magnitudes.length * 0.92)] || 1;
  for (let i = 0; i < count; i += 1) values[i] = Math.max(-1, Math.min(1, at(values, i) / scale));
  return values;
}

/** Cerebellum and brainstem sit where the procedural ones do; everything else is cerebrum. */
export function classifyStructure(x: number, y: number, z: number): Structure {
  if (y < -0.42 && Math.abs(x) < 0.16 && z > -0.5) return STRUCTURE.brainstem;
  if (y < -0.3 && z < -0.3) return STRUCTURE.cerebellum;
  return STRUCTURE.cortex;
}

/** Builds a BrainSurface from generated mesh parts. */
export function buildMeshSurface(parts: Part[], fit: FitTarget = PROCEDURAL_FIT): BrainSurface {
  const { positions, indices } = weldAndFit(parts, fit);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const normals = geometry.getAttribute('normal').array as Float32Array;

  const count = positions.length / 3;
  const fold = computeConvexity(positions, normals, indices);
  const lobes = new Float32Array(count);
  const structures = new Float32Array(count);
  const hemis = new Float32Array(count);
  const stats = { cortex: 0, cerebellum: 0, brainstem: 0 };
  for (let i = 0; i < count; i += 1) {
    const x = positions[i * 3] as number;
    const y = positions[i * 3 + 1] as number;
    const z = positions[i * 3 + 2] as number;
    const structure = classifyStructure(x, y, z);
    structures[i] = structure;
    lobes[i] = LOBE_INDEX[classifyRegion(x, y, z, structure)];
    hemis[i] = structure === STRUCTURE.brainstem ? 0 : x < 0 ? -1 : 1;
    if (structure === STRUCTURE.cortex) stats.cortex += 1;
    else if (structure === STRUCTURE.cerebellum) stats.cerebellum += 1;
    else stats.brainstem += 1;
  }
  geometry.dispose();
  return { positions, normals, indices: new Uint32Array(indices), fold, lobes, structures, hemis, vertexCount: count, triangleCount: indices.length / 3, stats };
}
