import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { STRUCTURE } from '@/components/jarvis/brain-geometry';
import { buildMeshSurface, PROCEDURAL_FIT } from '@/components/jarvis/brain-mesh';

async function load(file: string) {
  const bytes = readFileSync(path.join(__dirname, '..', 'apps', 'web', 'public', 'brand', file));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(buffer, '');
  const parts: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) parts.push({ geometry: (o as THREE.Mesh).geometry, matrix: o.matrixWorld });
  });
  return buildMeshSurface(parts);
}

function bounds(positions: Float32Array, pick?: (i: number) => boolean) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length / 3; i += 1) {
    if (pick && !pick(i)) continue;
    for (let a = 0; a < 3; a += 1) {
      const value = positions[i * 3 + a] as number;
      min[a] = Math.min(min[a] as number, value);
      max[a] = Math.max(max[a] as number, value);
    }
  }
  return { min, max };
}

describe('generated brain mesh', async () => {
  const surface = await load('brain-lite.glb');

  it('is a welded, indexed mesh with a gyral fold signal in [-1, 1]', () => {
    if (process.env.AIOS_PRINT) console.log(surface.stats, surface.vertexCount, surface.triangleCount, bounds(surface.positions));
    expect(surface.triangleCount).toBeGreaterThan(30_000);
    expect(Math.max(...Array.from(surface.indices))).toBeLessThan(surface.vertexCount);
    expect(Math.min(...Array.from(surface.fold))).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...Array.from(surface.fold))).toBeLessThanOrEqual(1);
    const crests = Array.from(surface.fold).filter((f) => f > 0.2).length;
    const sulci = Array.from(surface.fold).filter((f) => f < -0.2).length;
    expect(crests).toBeGreaterThan(surface.vertexCount * 0.1);
    expect(sulci).toBeGreaterThan(surface.vertexCount * 0.1);
  });

  it('sits in the procedural frame: frontal lobe at +z, crown at the target height, cerebellum behind and below', () => {
    const { min, max } = bounds(surface.positions);
    expect(max[2]).toBeCloseTo(PROCEDURAL_FIT.front, 2);
    expect(max[2]! - min[2]!).toBeCloseTo(PROCEDURAL_FIT.length, 1);
    expect(max[1]).toBeCloseTo(PROCEDURAL_FIT.top, 2);
    expect(Math.abs(max[0]! + min[0]!)).toBeLessThan(0.05);
    const cerebellum = bounds(surface.positions, (i) => surface.structures[i] === STRUCTURE.cerebellum);
    expect(surface.stats.cerebellum).toBeGreaterThan(surface.vertexCount * 0.03);
    expect(cerebellum.max[2]).toBeLessThan(0);
    expect(cerebellum.max[1]).toBeLessThan(0);
    expect(surface.stats.brainstem).toBeGreaterThan(0);
  });

  it('splits the hemispheres and uses every lobe', () => {
    expect(new Set(Array.from(surface.hemis)).size).toBeGreaterThanOrEqual(2);
    // The memory lobe lives in the core, not on the cortex, exactly as in the procedural skin.
    expect(new Set(Array.from(surface.lobes)).size).toBe(4);
  });
});
