---
quick_id: 261019-25o
slug: neural-core-v2
date: 2026-10-19
executed_inline: true
status: complete
---

# Quick task: Neural Core v2 — the brain becomes a brain

**Why inline:** the spec is the owner's own message plus the existing R3F scene; every design decision is already fixed by the running system (shared uniforms, brain bus, 60 fps law). A cold planner and executor would only re-derive that context.

## Goal

Turn the point-cloud brain into a spectacular, anatomically legible, voice-reactive neural core, and tie the HUD's features into it visually, without breaking the 60 fps law (no React render per frame) or the WebGL-less fallback.

## Constraints inherited from the codebase

- All motion is uniform-driven inside `useFrame`; the brain bus (`brainBus`) carries per-frame data; Zustand selectors return stable references.
- The procedural point cloud must stay deterministic (tests compare positions) and keep ≥ 4,500 points (e2e check).
- Higgsfield has 0 credits: no generated textures or meshes. Everything procedural, with a documented slot for generated assets later.

## Tasks

1. **Shared deformation** — extract `deformCortex`, `cerebellumPoint`, `brainstemPoint` from `generateBrain` so a surface mesh and the point cloud share one anatomy. → verify: `brain-geometry` tests unchanged and green.
2. **Cortex surface mesh** (`brain-surface.ts`) — two hemispheres, cerebellum lobes and brainstem as one indexed BufferGeometry with `aFold`, `aLobe`, `aStructure` attributes and computed normals. → verify: new `brain-surface` test (counts, fissure, normals, fold range).
3. **Holographic shaders** — cortex surface (fresnel rim, gyri/sulci shading, flowing energy veins, lobe burst shockwaves, listening sweep, alert/kill tints), plasma memory core, project satellites and the active-project link. → verify: zero shader errors in the real-browser run.
4. **Scene** (`NeuralBrainCore.tsx`) — mount the surface and core, satellites orbiting the brain for every project, burst tracking from the brain bus, cinematic camera intro, chromatic aberration + grain, richer telemetry-ring text (next deadline, live sales/investing). → verify: `__aiosBrain` reports frames, points, surface vertices and satellites; 0 React commits per frame.
5. **Boot sequence overlay** — a typed boot log while geometry constructs, once per page load. → verify: screenshot.
6. **Verification** — `npm run typecheck`, `npm test`, `node scripts/e2e.mjs` against the running dev server; screenshots reviewed.

## Out of scope

Higgsfield-generated textures (no credits), the OpenAI build (`aios-site`).
