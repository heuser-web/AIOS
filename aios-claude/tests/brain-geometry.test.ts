import { describe, expect, it } from 'vitest';
import { LOBES } from '@aios/agents/events';
import { MEMORY_TIERS } from '@aios/memory/types';
import { classifyRegion, FISSURE_HALF_GAP, generateBrain, LOBE_INDEX, memoryNodeIndex, routeKey, STRUCTURE } from '@/components/jarvis/brain-geometry';

const full = generateBrain({ detail: 'full' });
const low = generateBrain({ detail: 'low' });

describe('procedural neural brain', () => {
  it('generates 4,500+ points with every structure present', () => {
    if (process.env.AIOS_PRINT) console.log(full.stats, full.bounds);
    expect(full.count).toBeGreaterThanOrEqual(4500);
    expect(full.stats.cortex).toBeGreaterThan(4000);
    expect(full.stats.cerebellum).toBeGreaterThan(300);
    expect(full.stats.brainstem).toBeGreaterThan(50);
    expect(full.stats.core).toBe(410);
    expect(low.count).toBeLessThan(full.count);
  });

  it('is deterministic for a seed', () => {
    const again = generateBrain({ detail: 'low' });
    expect(Array.from(again.positions.slice(0, 300))).toEqual(Array.from(low.positions.slice(0, 300)));
  });

  it('keeps a longitudinal fissure: no cortex point inside the gap', () => {
    for (let i = 0; i < full.count; i += 1) {
      if (full.structures[i] !== STRUCTURE.cortex) continue;
      expect(Math.abs(full.positions[i * 3] as number)).toBeGreaterThanOrEqual(FISSURE_HALF_GAP - 1e-6);
    }
  });

  it('maps regions with the brief thresholds', () => {
    expect(classifyRegion(0, 0.2, 0.6, STRUCTURE.cortex)).toBe('orchestrator');
    expect(classifyRegion(-0.4, 0.2, -0.2, STRUCTURE.cortex)).toBe('coding');
    expect(classifyRegion(0.4, 0.2, -0.2, STRUCTURE.cortex)).toBe('research');
    expect(classifyRegion(0.4, -0.5, 0.6, STRUCTURE.cortex)).toBe('operations');
    expect(classifyRegion(0, 0, 0, STRUCTURE.core)).toBe('memory');
    for (let i = 0; i < full.count; i += 1) {
      const x = full.positions[i * 3] as number;
      const y = full.positions[i * 3 + 1] as number;
      const z = full.positions[i * 3 + 2] as number;
      const s = full.structures[i] as 0 | 1 | 2 | 3;
      expect(full.lobes[i]).toBe(LOBE_INDEX[classifyRegion(x, y, z, s)]);
      if (s === STRUCTURE.cortex && y >= -0.4 && z > 0.4) expect(full.lobes[i]).toBe(LOBE_INDEX.orchestrator);
      if (s === STRUCTURE.brainstem) expect(y).toBeLessThan(-0.4);
    }
    const counts = LOBES.map((l) => Array.from(full.lobes).filter((v) => v === LOBE_INDEX[l]).length);
    for (const c of counts) expect(c).toBeGreaterThan(300);
  });

  it('connects synapses without crossing hemispheres except through the callosum', () => {
    expect(full.segments.count).toBeGreaterThan(6000);
    expect(full.stats.callosal).toBeGreaterThan(10);
    let crossings = 0;
    const s = full.segments.positions;
    for (let i = 0; i < full.segments.count; i += 1) {
      const xa = s[i * 6] as number;
      const xb = s[i * 6 + 3] as number;
      if (Math.abs(xa) > FISSURE_HALF_GAP + 0.06 && Math.abs(xb) > FISSURE_HALF_GAP + 0.06 && xa * xb < 0) crossings += 1;
    }
    expect(crossings).toBeLessThan(80);
  });

  it('routes a pulse between every pair of lobes along real filaments', () => {
    expect(full.routes.count).toBe(20);
    for (const from of LOBES) for (const to of LOBES) if (from !== to) expect(full.routes.index[routeKey(from, to)]).toBeTypeOf('number');
    const progress = Array.from(full.routes.progress);
    expect(Math.min(...progress)).toBe(0);
    expect(Math.max(...progress)).toBeCloseTo(1, 5);
  });

  it('gives every memory tier its own shell and stable nodes', () => {
    for (const tier of MEMORY_TIERS) expect(full.tierNodes[tier].length).toBeGreaterThan(10);
    const a = memoryNodeIndex(full, 'seed:ls-kill-criterion', 'semantic');
    expect(a).toBe(memoryNodeIndex(full, 'seed:ls-kill-criterion', 'semantic'));
    expect(full.tiers[a as number]).toBe(MEMORY_TIERS.indexOf('semantic'));
  });
});
