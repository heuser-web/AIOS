---
quick_id: 261019-25o
slug: neural-core-v2
date: 2026-10-19
executed_inline: true
status: complete
---

# Summary: Neural Core v2

## Delivered

- `brain-geometry.ts`: the cerebrum, cerebellum and brainstem anatomy extracted into pure functions (`deformCortex`, `cortexSurfacePoint`, `cerebellumPoint`, `brainstemPoint`, `brainNoise`) shared by the point cloud and the new surface; point output unchanged (existing tests green).
- `brain-surface.ts` (new): an indexed cortex/cerebellum/brainstem mesh (19,736 vertices full, 6,796 low) with `aFold`, `aLobe`, `aStructure`, `aHemi` attributes and computed normals; generated and tested in Node.
- `brain-shaders.ts`: `BURST_FNS` (per-lobe shockwaves from the hubs) in the shared block and the points shader; new `NOISE_GLSL`, `SURFACE_*` (holographic skin: gyri/sulci, fresnel rim, energy veins, listening sweep, executing grid, alert/kill tints), `CORE_*` (plasma memory core), `LINK_*` (active-project link), `SATELLITE_*`. All honour the cold boot's `uBoot`.
- `NeuralBrainCore.tsx`: `CortexSurface`, `MemoryCore` and `Satellites` (one per repository, hotter with recent commits, pulsing and linked to the prefrontal hub when J.A.R.V.I.S. works on it, click → status), burst tracking from the brain bus, `uQuality` for low power, the outer ring reads the next deadline and live sales/investor numbers, chromatic aberration + grain kept subtle under the boot bloom, `__aiosBrain` reports surface vertices and satellites.
- `ui.tsx`: `aios:command` DOM bridge so canvas components can submit commands without the controller context.

## Verification

- `npm run typecheck` clean; `npm test` 441/441 (18 files) including the new `brain-surface` suite.
- Real Chromium (Metal) against the dev server: 5,730 points · 9,876 synapses · 19,736 surface vertices · 22 satellites; 240 frames in 2 s with 10 React commits (status run) and 0 commits while idle; boot ramps the meshes (uBoot 0.31 mid, 1 landed); inspector, workbench, kill switch, WebGL-off fallback green; mobile (390 px) no overflow; no console errors beyond three.js's pre-existing Clock deprecation notice.
- Two visual corrections after screenshots: bursts capped (they whited out the skin when several lobes fired together) and standing labels limited to hand-configured projects with far-side fade.

## Deviations

- No Higgsfield-generated assets: the connector reported 0 credits on a free plan (trial requires a card). Procedural throughout; `brain-surface.ts` is the drop-in point for a generated mesh or matcap later.
- The boot overlay and camera intro planned here were dropped: the peer session (aios-fc) shipped a cold-boot sequence in parallel; this work integrates with its `uBoot` instead.
- Not committed: the owner did not ask for a commit (gsd-extras §1); the whole tree is untracked in the root repository.

## Not run

`scripts/e2e.mjs` was not run against the owner's live dev server (it authorizes the real LifeSwitch suite and applies a patch to LifeSwitch's working tree); the peer ran it 24/24 at 01:5x on the same server. A read-only probe covered the surfaces this task changed.
