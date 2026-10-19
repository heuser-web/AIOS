import { describe, expect, it } from 'vitest';
import { LOBES } from '@aios/agents/events';
import { brainNoise, classifyRegion, cortexSurfacePoint, FISSURE_HALF_GAP, generateBrain, LOBE_INDEX, STRUCTURE } from '@/components/jarvis/brain-geometry';
import { generateSurface } from '@/components/jarvis/brain-surface';

const full = generateSurface({ detail: 'full' });
const low = generateSurface({ detail: 'low' });

describe('cortex surface mesh', () => {
  it('builds an indexed mesh with every structure and far more triangles than the point cloud has points', () => {
    if (process.env.AIOS_PRINT) console.log(full.stats, full.vertexCount, full.triangleCount);
    expect(full.vertexCount).toBeGreaterThan(15_000);
    expect(full.triangleCount).toBeGreaterThan(30_000);
    expect(full.stats.cortex).toBeGreaterThan(full.stats.cerebellum);
    expect(full.stats.cerebellum).toBeGreaterThan(full.stats.brainstem);
    expect(low.vertexCount).toBeLessThan(full.vertexCount);
    expect(full.indices.length % 3).toBe(0);
    expect(Math.max(...Array.from(full.indices))).toBeLessThan(full.vertexCount);
  });

  it('is deterministic and registered with the point cloud (same noise field, same anatomy)', () => {
    const again = generateSurface({ detail: 'low' });
    expect(Array.from(again.positions.slice(0, 300))).toEqual(Array.from(low.positions.slice(0, 300)));
    // A cortex point that sits on the skin (depth 1) is exactly the surface sample for its direction.
    const { noise } = brainNoise();
    const d: [number, number, number] = [0.3, 0.6, Math.sqrt(1 - 0.09 - 0.36)];
    const { p } = cortexSurfacePoint(d, 1, noise);
    expect(p[0]).toBeGreaterThan(FISSURE_HALF_GAP);
    expect(p[1]).toBeGreaterThan(0);
    // The surface sits inside the point cloud's bounding box.
    const cloud = generateBrain({ detail: 'full' });
    for (let i = 0; i < full.vertexCount; i += 37) {
      const x = full.positions[i * 3] as number;
      const y = full.positions[i * 3 + 1] as number;
      const z = full.positions[i * 3 + 2] as number;
      expect(x).toBeGreaterThanOrEqual(cloud.bounds.min[0] - 0.08);
      expect(x).toBeLessThanOrEqual(cloud.bounds.max[0] + 0.08);
      expect(y).toBeGreaterThanOrEqual(cloud.bounds.min[1] - 0.08);
      expect(y).toBeLessThanOrEqual(cloud.bounds.max[1] + 0.08);
      expect(z).toBeGreaterThanOrEqual(cloud.bounds.min[2] - 0.08);
      expect(z).toBeLessThanOrEqual(cloud.bounds.max[2] + 0.08);
    }
  });

  it('keeps the longitudinal fissure and the temporal floor', () => {
    for (let i = 0; i < full.vertexCount; i += 1) {
      if (full.structures[i] !== STRUCTURE.cortex) continue;
      expect(Math.abs(full.positions[i * 3] as number)).toBeGreaterThanOrEqual(FISSURE_HALF_GAP - 1e-6);
      expect(full.positions[i * 3 + 1] as number).toBeGreaterThanOrEqual(-0.395 - 1e-6);
    }
  });

  it('carries unit normals and a fold attribute with real sulci and gyri', () => {
    let crests = 0;
    let sulci = 0;
    for (let i = 0; i < full.vertexCount; i += 1) {
      const len = Math.hypot(full.normals[i * 3] as number, full.normals[i * 3 + 1] as number, full.normals[i * 3 + 2] as number);
      expect(len).toBeCloseTo(1, 3);
      if (full.structures[i] !== STRUCTURE.cortex) continue;
      const fold = full.fold[i] as number;
      expect(fold).toBeGreaterThan(-0.6);
      expect(fold).toBeLessThan(0.7);
      if (fold > 0.1) crests += 1;
      if (fold < -0.1) sulci += 1;
    }
    expect(crests).toBeGreaterThan(full.stats.cortex * 0.15);
    expect(sulci).toBeGreaterThan(full.stats.cortex * 0.15);
  });

  it('labels every vertex with the same region thresholds as the points', () => {
    for (let i = 0; i < full.vertexCount; i += 1) {
      const x = full.positions[i * 3] as number;
      const y = full.positions[i * 3 + 1] as number;
      const z = full.positions[i * 3 + 2] as number;
      const s = full.structures[i] as 0 | 1 | 2 | 3;
      expect(full.lobes[i]).toBe(LOBE_INDEX[classifyRegion(x, y, z, s)]);
    }
    const counts = LOBES.map((l) => Array.from(full.lobes).filter((v) => v === LOBE_INDEX[l]).length);
    // Memory lives in the core shells, which have no skin; every other lobe owns part of the surface.
    expect(counts[LOBE_INDEX.orchestrator]).toBeGreaterThan(500);
    expect(counts[LOBE_INDEX.coding]).toBeGreaterThan(500);
    expect(counts[LOBE_INDEX.research]).toBeGreaterThan(500);
    expect(counts[LOBE_INDEX.operations]).toBeGreaterThan(500);
  });
});
