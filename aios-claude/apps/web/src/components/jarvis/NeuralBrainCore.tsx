'use client';

import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Bloom, ChromaticAberration, EffectComposer, Noise, Vignette } from '@react-three/postprocessing';
import { BlendFunction, type BloomEffect } from 'postprocessing';
import * as THREE from 'three';
import { LOBE_META, LOBES, type Lobe } from '@aios/agents/events';
import { modelLabel } from '@/lib/jarvis/format';
import { sampleAudio } from '@/lib/jarvis/audio';
import { bootProgress } from '@/lib/jarvis/boot';
import { brainBus, deriveSystemState, EMPTY, getJarvis, setJarvis, useJarvisStore, type JarvisState } from '@/lib/jarvis/store';
import { CORE_CENTER, getBrain, LOBE_INDEX, memoryNodeIndex, routeKey, type BrainGeometry } from './brain-geometry';
import {
  BEAM_FRAGMENT, BEAM_VERTEX, CORE_FRAGMENT, CORE_VERTEX, DUST_FRAGMENT, DUST_VERTEX, FILAMENT_FRAGMENT, FILAMENT_VERTEX, LINK_FRAGMENT, LINK_VERTEX,
  MARKER_FRAGMENT, MARKER_VERTEX, POINTS_FRAGMENT, POINTS_VERTEX, RING_FRAGMENT, RING_VERTEX, ROUTE_FRAGMENT, ROUTE_VERTEX, SATELLITE_FRAGMENT, SATELLITE_VERTEX,
  STATE_CODE, SURFACE_FRAGMENT, SURFACE_VERTEX,
} from './brain-shaders';
import { buildMeshSurface } from './brain-mesh';
import { getSurface, type BrainSurface } from './brain-surface';
import { BrainFallback2D } from './BrainFallback2D';
import { createRingCanvas, createRingGeometry, drawRing, type RingLabel } from './ring-texture';

const BEAMS = 12;
const LOBE_COLOR_VECTORS = LOBES.map((l) => new THREE.Color(LOBE_META[l].color));
/** What the scene is made of, exposed on window.__aiosBrain for the browser harness. */
const telemetry = { surfaceVertices: 0, satellites: 0 };

/** Per-lobe activation: a decaying flash on events plus a sustained glow while a step runs. */
function lobeActivation(lobe: Lobe, now: number, running: number, time: number): number {
  const flash = Math.exp(-(now - brainBus.fire[lobe]) / 1700) * brainBus.intensity[lobe];
  const sustained = running > 0 ? 0.55 + 0.18 * Math.sin(time * 6 + LOBE_INDEX[lobe]) : 0;
  return Math.min(1, Math.max(flash, sustained));
}

function useSharedUniforms(geometry: BrainGeometry) {
  return useMemo(
    () => ({
      uTime: { value: 0 },
      uAudioBass: { value: 0 },
      uAudioTreble: { value: 0 },
      uAudioLevel: { value: 0 },
      uSystemState: { value: 0 },
      uAlert: { value: 0 },
      uKill: { value: 0 },
      uMotion: { value: 1 },
      uSelected: { value: -1 },
      uHover: { value: -1 },
      uBoot: { value: 1 },
      uBurstAt: { value: new Array<number>(5).fill(-100) },
      uHubs: { value: LOBES.map((l) => new THREE.Vector3(...geometry.hubs[l])) },
      uQuality: { value: 1 },
      uActivity: { value: [0, 0, 0, 0, 0] },
      uLobeColors: { value: LOBE_COLOR_VECTORS },
      uPixelRatio: { value: 1 },
      uSize: { value: geometry.count > 5000 ? 30 : 38 },
      uFocusPos: { value: new THREE.Vector3(9, 9, 9) },
      uFocus: { value: 0 },
      uRouteStart: { value: new Array<number>(20).fill(-100) },
      uBeamStart: { value: -100 },
      uColor: { value: new THREE.Color(LOBE_META.memory.color) },
    }),
    [geometry],
  );
}

type Uniforms = ReturnType<typeof useSharedUniforms>;

function Cortex({ geometry, uniforms, children }: { geometry: BrainGeometry; uniforms: Uniforms; children?: ReactNode }) {
  const group = useRef<THREE.Group>(null);
  const resources = useMemo(() => {
    const points = new THREE.BufferGeometry();
    points.setAttribute('position', new THREE.BufferAttribute(geometry.positions, 3));
    points.setAttribute('aNormal', new THREE.BufferAttribute(geometry.normals, 3));
    points.setAttribute('aLobe', new THREE.BufferAttribute(geometry.lobes, 1));
    points.setAttribute('aSeed', new THREE.BufferAttribute(geometry.seeds, 1));
    points.setAttribute('aStructure', new THREE.BufferAttribute(geometry.structures, 1));
    points.computeBoundingSphere();
    const filaments = new THREE.BufferGeometry();
    filaments.setAttribute('position', new THREE.BufferAttribute(geometry.segments.positions, 3));
    filaments.setAttribute('aLobe', new THREE.BufferAttribute(geometry.segments.lobes, 1));
    filaments.setAttribute('aSeed', new THREE.BufferAttribute(geometry.segments.seeds, 1));
    filaments.setAttribute('aProgress', new THREE.BufferAttribute(geometry.segments.progress, 1));
    const routes = new THREE.BufferGeometry();
    routes.setAttribute('position', new THREE.BufferAttribute(geometry.routes.positions, 3));
    routes.setAttribute('aPath', new THREE.BufferAttribute(geometry.routes.path, 1));
    routes.setAttribute('aProgress', new THREE.BufferAttribute(geometry.routes.progress, 1));
    routes.setAttribute('aColor', new THREE.BufferAttribute(geometry.routes.colors, 3));
    const beams = new THREE.BufferGeometry();
    beams.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BEAMS * 6), 3));
    beams.setAttribute('aProgress', new THREE.BufferAttribute(new Float32Array(Array.from({ length: BEAMS }, () => [0, 1]).flat()), 1));
    beams.setAttribute('aDelay', new THREE.BufferAttribute(new Float32Array(Array.from({ length: BEAMS }, (_, i) => [i * 0.07, i * 0.07]).flat()), 1));
    beams.setAttribute('aActive', new THREE.BufferAttribute(new Float32Array(BEAMS * 2), 1));
    const marker = new THREE.BufferGeometry();
    marker.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;
    return {
      points,
      filaments,
      routes,
      beams,
      marker,
      pointMaterial: new THREE.ShaderMaterial({ uniforms, vertexShader: POINTS_VERTEX, fragmentShader: POINTS_FRAGMENT, ...additive }),
      filamentMaterial: new THREE.ShaderMaterial({ uniforms, vertexShader: FILAMENT_VERTEX, fragmentShader: FILAMENT_FRAGMENT, ...additive }),
      routeMaterial: new THREE.ShaderMaterial({ uniforms, vertexShader: ROUTE_VERTEX, fragmentShader: ROUTE_FRAGMENT, ...additive }),
      beamMaterial: new THREE.ShaderMaterial({ uniforms, vertexShader: BEAM_VERTEX, fragmentShader: BEAM_FRAGMENT, ...additive }),
      markerMaterial: new THREE.ShaderMaterial({ uniforms, vertexShader: MARKER_VERTEX, fragmentShader: MARKER_FRAGMENT, ...additive }),
    };
  }, [geometry, uniforms]);

  useEffect(
    () => () => {
      for (const value of Object.values(resources)) (value as { dispose?: () => void }).dispose?.();
    },
    [resources],
  );

  const routesSeen = useRef(0);
  const beamsSeen = useRef(-1);
  const burstsSeen = useRef<number[]>(LOBES.map(() => -1e9));
  const focusKey = useRef<string | null>(null);

  useFrame((state, delta) => {
    const now = performance.now();
    sampleAudio(now);
    const s = getJarvis();
    const u = uniforms;
    const t = state.clock.elapsedTime;
    const step = Math.min(1, delta * 4);
    u.uTime.value = t;
    u.uBoot.value = bootProgress(s.boot, now);
    u.uAudioBass.value = brainBus.audio.bass;
    u.uAudioTreble.value = brainBus.audio.treble;
    u.uAudioLevel.value = brainBus.audio.level;
    const system = deriveSystemState(s);
    u.uSystemState.value = s.pendingApprovals.length > 0 && system !== 'LISTENING' && system !== 'SPEAKING' ? STATE_CODE.APPROVAL_LOCK : STATE_CODE[system];
    u.uAlert.value += ((s.pendingApprovals.length > 0 ? 1 : 0) - u.uAlert.value) * step;
    u.uKill.value += ((s.killSwitch.engaged ? 1 : 0) - u.uKill.value) * step;
    u.uMotion.value = s.settings.reducedMotion ? 0.25 : 1;
    u.uPixelRatio.value = state.gl.getPixelRatio();
    u.uSelected.value = s.selectedLobe ? LOBE_INDEX[s.selectedLobe] : -1;
    u.uHover.value = s.hoveredLobe ? LOBE_INDEX[s.hoveredLobe] : -1;
    u.uQuality.value = s.settings.lowPower ? 0 : 1;
    const activity = u.uActivity.value;
    LOBES.forEach((lobe, i) => {
      activity[i] = lobeActivation(lobe, now, s.runningLobes[lobe], t);
      // A fresh fire on the bus throws a shockwave out of that lobe's hub, through skin and synapses.
      const at = brainBus.fire[lobe];
      if (at > (burstsSeen.current[i] as number)) {
        burstsSeen.current[i] = at;
        u.uBurstAt.value[i] = t - (now - at) / 1000;
      }
    });

    // Route pulses: each new orchestrator → worker hop restarts its comet.
    const routes = brainBus.routes;
    for (const route of routes) {
      if (route.at <= routesSeen.current) continue;
      const index = geometry.routes.index[routeKey(route.from, route.to)];
      if (index !== undefined) u.uRouteStart.value[index] = t - (now - route.at) / 1000;
    }
    if (routes.length) routesSeen.current = Math.max(routesSeen.current, routes[routes.length - 1]?.at ?? 0);

    // Retrieval beams: the recalled memories light their nodes and fire outward.
    if (brainBus.beams.at !== beamsSeen.current) {
      beamsSeen.current = brainBus.beams.at;
      const hits = s.memoryHits?.hits ?? [];
      const position = resources.beams.getAttribute('position') as THREE.BufferAttribute;
      const active = resources.beams.getAttribute('aActive') as THREE.BufferAttribute;
      for (let b = 0; b < BEAMS; b += 1) {
        const hit = hits[b];
        const node = hit ? memoryNodeIndex(geometry, hit.id, hit.tier) : null;
        if (node === null) {
          active.setX(b * 2, 0);
          active.setX(b * 2 + 1, 0);
          continue;
        }
        const x = geometry.positions[node * 3] as number;
        const y = geometry.positions[node * 3 + 1] as number;
        const z = geometry.positions[node * 3 + 2] as number;
        const dir = new THREE.Vector3(x - CORE_CENTER[0], y - CORE_CENTER[1], z - CORE_CENTER[2]).normalize().multiplyScalar(0.9);
        position.setXYZ(b * 2, x, y, z);
        position.setXYZ(b * 2 + 1, x + dir.x, y + dir.y, z + dir.z);
        active.setX(b * 2, 1);
        active.setX(b * 2 + 1, 1);
      }
      position.needsUpdate = true;
      active.needsUpdate = true;
      u.uBeamStart.value = t - (now - brainBus.beams.at) / 1000;
    }

    // Selected memory: a pulsing marker on its node.
    const focus = s.selectedMemory ? `${s.selectedMemory.id}|${s.selectedMemory.tier}` : null;
    if (focus !== focusKey.current) {
      focusKey.current = focus;
      const node = s.selectedMemory ? memoryNodeIndex(geometry, s.selectedMemory.id, s.selectedMemory.tier) : null;
      if (node !== null) {
        const x = geometry.positions[node * 3] as number;
        const y = geometry.positions[node * 3 + 1] as number;
        const z = geometry.positions[node * 3 + 2] as number;
        u.uFocusPos.value.set(x, y, z);
        (resources.marker.getAttribute('position') as THREE.BufferAttribute).setXYZ(0, x, y, z);
        resources.marker.getAttribute('position').needsUpdate = true;
      }
    }
    u.uFocus.value += ((s.selectedMemory ? 1 : 0) - u.uFocus.value) * step;

    if (group.current && !s.settings.reducedMotion) {
      group.current.rotation.x = Math.sin(t * 0.21) * 0.025;
      group.current.rotation.z = Math.sin(t * 0.17) * 0.02;
    }
    brainBus.frames += 1;
    if (brainBus.frames % 15 === 0) {
      (window as unknown as { __aiosBrain?: unknown }).__aiosBrain = {
        frames: brainBus.frames,
        points: geometry.count,
        synapses: geometry.segments.count,
        surfaceVertices: telemetry.surfaceVertices,
        satellites: telemetry.satellites,
        uniforms: { bass: u.uAudioBass.value, treble: u.uAudioTreble.value, state: u.uSystemState.value, alert: u.uAlert.value, kill: u.uKill.value, boot: u.uBoot.value },
        audioSource: brainBus.audio.source,
      };
    }
  });

  const selectAt = useCallback(
    (event: ThreeEvent<MouseEvent>) => {
      if (event.delta > 4 || event.index === undefined) return;
      event.stopPropagation();
      const center = new THREE.Vector3(...CORE_CENTER);
      group.current?.localToWorld(center);
      // Clicks through the glowing centre select the memory core behind the cortex.
      const lobe: Lobe = event.ray.distanceToPoint(center) < 0.17 ? 'memory' : (LOBES[geometry.lobes[event.index] as number] as Lobe);
      const current = getJarvis().selectedLobe;
      setJarvis({ selectedLobe: current === lobe ? null : lobe, ...(lobe === 'memory' ? { leftTab: 'memory' } : lobe === 'operations' ? { leftTab: 'routines' } : { leftTab: 'trace' }) });
    },
    [geometry],
  );

  const hoverAt = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      if (event.index === undefined) return;
      const lobe = LOBES[geometry.lobes[event.index] as number] as Lobe;
      if (getJarvis().hoveredLobe !== lobe) setJarvis({ hoveredLobe: lobe });
    },
    [geometry],
  );

  return (
    <group ref={group} position={[0, -0.02, 0]}>
      <lineSegments geometry={resources.filaments} material={resources.filamentMaterial} />
      <lineSegments geometry={resources.routes} material={resources.routeMaterial} frustumCulled={false} />
      <lineSegments geometry={resources.beams} material={resources.beamMaterial} frustumCulled={false} />
      <points geometry={resources.points} material={resources.pointMaterial} onClick={selectAt} onPointerMove={hoverAt} onPointerOut={() => setJarvis({ hoveredLobe: null })} />
      <points geometry={resources.marker} material={resources.markerMaterial} frustumCulled={false} />
      {children}
    </group>
  );
}

const noRaycast = () => null;

const generatedSurfaces = new Map<string, Promise<BrainSurface | null>>();

/** The Higgsfield-generated cortex, built once per detail level. Null until it loads, and for good if it cannot. */
function loadGeneratedSurface(file: string): Promise<BrainSurface | null> {
  let pending = generatedSurfaces.get(file);
  if (!pending) {
    pending = new GLTFLoader()
      .setMeshoptDecoder(MeshoptDecoder)
      .loadAsync(`/brand/${file}`)
      .then((gltf) => {
        const parts: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = [];
        gltf.scene.updateMatrixWorld(true);
        gltf.scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) parts.push({ geometry: (o as THREE.Mesh).geometry, matrix: o.matrixWorld });
        });
        return buildMeshSurface(parts);
      })
      .catch(() => null);
    generatedSurfaces.set(file, pending);
  }
  return pending;
}

function useGeneratedSurface(lowPower: boolean): BrainSurface | null {
  const [surface, setSurface] = useState<BrainSurface | null>(null);
  useEffect(() => {
    let live = true;
    void loadGeneratedSurface(lowPower ? 'brain-lite.glb' : 'brain.glb').then((s) => {
      if (live) setSurface(s);
    });
    return () => {
      live = false;
    };
  }, [lowPower]);
  return surface;
}

/** The holographic skin over the point cloud: same anatomy, same transform, same uniforms. */
function CortexSurface({ uniforms, lowPower }: { uniforms: Uniforms; lowPower: boolean }) {
  const generated = useGeneratedSurface(lowPower);
  const resources = useMemo(() => {
    const surface = generated ?? getSurface(lowPower ? 'low' : 'full');
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(surface.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(surface.normals, 3));
    geometry.setAttribute('aFold', new THREE.BufferAttribute(surface.fold, 1));
    geometry.setAttribute('aLobe', new THREE.BufferAttribute(surface.lobes, 1));
    geometry.setAttribute('aStructure', new THREE.BufferAttribute(surface.structures, 1));
    geometry.setAttribute('aHemi', new THREE.BufferAttribute(surface.hemis, 1));
    geometry.setIndex(new THREE.BufferAttribute(surface.indices, 1));
    geometry.computeBoundingSphere();
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: SURFACE_VERTEX, fragmentShader: SURFACE_FRAGMENT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide });
    telemetry.surfaceVertices = surface.vertexCount;
    return { geometry, material };
  }, [uniforms, lowPower, generated]);
  useEffect(
    () => () => {
      resources.geometry.dispose();
      resources.material.dispose();
    },
    [resources],
  );
  return <mesh geometry={resources.geometry} material={resources.material} raycast={noRaycast} frustumCulled={false} />;
}

/** The plasma sphere inside the temporal core, under the five memory shells. */
function MemoryCore({ uniforms }: { uniforms: Uniforms }) {
  const resources = useMemo(() => {
    const geometry = new THREE.SphereGeometry(0.175, 48, 32);
    geometry.scale(1, 0.88, 1.12);
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: CORE_VERTEX, fragmentShader: CORE_FRAGMENT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    return { geometry, material };
  }, [uniforms]);
  useEffect(
    () => () => {
      resources.geometry.dispose();
      resources.material.dispose();
    },
    [resources],
  );
  return <mesh geometry={resources.geometry} material={resources.material} position={[CORE_CENTER[0], CORE_CENTER[1], CORE_CENTER[2]]} raycast={noRaycast} />;
}

const SATELLITE_RADIUS = 1.5;
/** Satellites ride just outside the first telemetry ring, in its plane. */
const SATELLITE_TILT: [number, number, number] = [1.3, 0.06, 0.1];
const LINK_SEGMENTS = 24;

function labelTexture(name: string, accent: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 512, 96);
    ctx.font = '700 38px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = accent;
    ctx.shadowBlur = 18;
    ctx.fillStyle = accent;
    ctx.fillText(name.toUpperCase().slice(0, 22), 256, 48);
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(name.toUpperCase().slice(0, 22), 256, 48);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  return texture;
}

/** The project J.A.R.V.I.S. is working on right now: a pending approval, else the latest artifact's project. */
function activeProjectId(s: JarvisState): string | null {
  const pending = s.pendingApprovals[0]?.project;
  if (pending) return pending;
  const artifact = s.artifacts[0];
  if (artifact?.project && Date.now() - artifact.createdAt < 30_000) return artifact.project;
  return null;
}

/**
 * Every repository as a satellite orbiting the brain: accent-coloured, hotter with recent
 * commits, pulsing when J.A.R.V.I.S. is working on it, with a live link from the prefrontal
 * hub. Clicking one asks for its status. Positions are written per frame, never through React.
 */
function Satellites({ uniforms, geometry }: { uniforms: Uniforms; geometry: BrainGeometry }) {
  const projects = useJarvisStore((s) => s.portfolio?.projects ?? EMPTY);
  const group = useRef<THREE.Group>(null);
  const lastActive = useRef<string | null>(null);
  const world = useMemo(() => new THREE.Vector3(), []);
  const toCamera = useMemo(() => new THREE.Vector3(), []);
  const resources = useMemo(() => {
    const n = projects.length;
    const points = new THREE.BufferGeometry();
    points.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(1, n) * 3), 3));
    points.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(projects.flatMap((p) => { const c = new THREE.Color(p.accent); return [c.r, c.g, c.b]; }).concat(n ? [] : [0, 0, 0])), 3));
    points.setAttribute('aActive', new THREE.BufferAttribute(new Float32Array(Math.max(1, n)), 1));
    points.setAttribute('aHeat', new THREE.BufferAttribute(new Float32Array(projects.map((p) => Math.min(1, (p.git?.commits30d ?? 0) / 12)).concat(n ? [] : [0])), 1));
    const pointMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: SATELLITE_VERTEX, fragmentShader: SATELLITE_FRAGMENT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    // Only the projects you configured by hand get a standing label; Cursor-discovered repos show
    // their name when J.A.R.V.I.S. is working on them, so the orbit stays legible with twenty satellites.
    const labels = projects.map((p) => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(p.name, p.accent), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.85 }));
      sprite.scale.set(0.34, 0.064, 1);
      sprite.userData = { id: p.id, name: p.name, standing: p.source !== 'cursor' };
      return sprite;
    });
    const link = new THREE.BufferGeometry();
    link.setAttribute('position', new THREE.BufferAttribute(new Float32Array((LINK_SEGMENTS + 1) * 3), 3));
    link.setAttribute('aProgress', new THREE.BufferAttribute(new Float32Array(Array.from({ length: LINK_SEGMENTS + 1 }, (_, i) => i / LINK_SEGMENTS)), 1));
    const linkMaterial = new THREE.ShaderMaterial({
      uniforms: { uTime: uniforms.uTime, uOn: { value: 0 }, uLinkColor: { value: new THREE.Color(LOBE_META.orchestrator.color) } },
      vertexShader: LINK_VERTEX,
      fragmentShader: LINK_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const line = new THREE.Line(link, linkMaterial);
    line.frustumCulled = false;
    telemetry.satellites = n;
    return { points, pointMaterial, labels, link, linkMaterial, line };
  }, [projects, uniforms]);

  useEffect(
    () => () => {
      resources.points.dispose();
      resources.pointMaterial.dispose();
      resources.link.dispose();
      resources.linkMaterial.dispose();
      for (const sprite of resources.labels) {
        sprite.material.map?.dispose();
        sprite.material.dispose();
      }
    },
    [resources],
  );

  useFrame((state) => {
    const n = projects.length;
    if (!n || !group.current) return;
    const t = state.clock.elapsedTime;
    const s = getJarvis();
    const motion = s.settings.reducedMotion ? 0.15 : 1;
    const position = resources.points.getAttribute('position') as THREE.BufferAttribute;
    const active = activeProjectId(s);
    // Labels and the link appear with the satellites, in the last stretch of the cold boot.
    const born = THREE.MathUtils.clamp((uniforms.uBoot.value - 0.8) / 0.2, 0, 1);
    for (let i = 0; i < n; i += 1) {
      const angle = (i / n) * Math.PI * 2 + t * 0.045 * motion;
      const x = Math.cos(angle) * SATELLITE_RADIUS;
      const y = Math.sin(angle) * SATELLITE_RADIUS;
      position.setXYZ(i, x, y, 0);
      const sprite = resources.labels[i];
      if (sprite) {
        sprite.position.set(x * 1.09, y * 1.09, 0.012);
        // Labels on the far side of the orbit fade so they never sit over the cortex.
        group.current.localToWorld(toCamera.set(x, y, 0));
        const depth = toCamera.sub(state.camera.position).length() - state.camera.position.length();
        const far = THREE.MathUtils.clamp((depth + 0.2) / 1.2, 0, 1);
        const isActive = projects[i]?.id === active;
        const standing = sprite.userData.standing === true;
        sprite.material.opacity = born * (isActive ? 1 : standing ? 0.85 - 0.7 * far : 0);
      }
    }
    position.needsUpdate = true;
    if (active !== lastActive.current) {
      lastActive.current = active;
      const flags = resources.points.getAttribute('aActive') as THREE.BufferAttribute;
      projects.forEach((p, i) => flags.setX(i, p.id === active ? 1 : 0));
      flags.needsUpdate = true;
      const project = projects.find((p) => p.id === active);
      if (project) (resources.linkMaterial.uniforms.uLinkColor as { value: THREE.Color }).value.set(project.accent);
    }
    const on = resources.linkMaterial.uniforms.uOn as { value: number };
    const index = active ? projects.findIndex((p) => p.id === active) : -1;
    on.value += ((index >= 0 ? born : 0) - on.value) * 0.08;
    if (index >= 0) {
      // From the prefrontal hub (cortex space, group sits at y −0.02) to the satellite, bowed outward.
      const hub = geometry.hubs.orchestrator;
      const to = world.set(position.getX(index), position.getY(index), 0);
      group.current.localToWorld(to);
      const linkPos = resources.link.getAttribute('position') as THREE.BufferAttribute;
      const mx = (hub[0] + to.x) / 2;
      const my = (hub[1] - 0.02 + to.y) / 2 + 0.35;
      const mz = (hub[2] + to.z) / 2;
      for (let i = 0; i <= LINK_SEGMENTS; i += 1) {
        const k = i / LINK_SEGMENTS;
        const a = (1 - k) * (1 - k);
        const b = 2 * k * (1 - k);
        const c = k * k;
        linkPos.setXYZ(i, a * hub[0] + b * mx + c * to.x, a * (hub[1] - 0.02) + b * my + c * to.y, a * hub[2] + b * mz + c * to.z);
      }
      linkPos.needsUpdate = true;
    }
  });

  const ask = useCallback((name: string) => {
    window.dispatchEvent(new CustomEvent('aios:command', { detail: { text: `Status on ${name}`, source: 'palette' } }));
  }, []);

  return (
    <>
      <group ref={group} rotation={SATELLITE_TILT}>
        <points geometry={resources.points} material={resources.pointMaterial} raycast={noRaycast} frustumCulled={false} />
        {resources.labels.map((sprite) => (
          <primitive
            key={sprite.userData.id as string}
            object={sprite}
            onClick={(event: ThreeEvent<MouseEvent>) => {
              event.stopPropagation();
              ask(sprite.userData.name as string);
            }}
            onPointerOver={() => {
              document.body.style.cursor = 'pointer';
            }}
            onPointerOut={() => {
              document.body.style.cursor = '';
            }}
          />
        ))}
      </group>
      <primitive object={resources.line} />
    </>
  );
}

function ringLabels(index: number): RingLabel[] {
  const s = getJarvis();
  const locked = s.pendingApprovals.length > 0;
  const killed = s.killSwitch.engaged;
  const state = deriveSystemState(s);
  if (index === 0) {
    return [
      { text: 'J.A.R.V.I.S. // NEURAL CORE', at: 2, strong: true },
      { text: killed ? 'SYS · HALTED' : `SYS · ${state.replace('_', ' ')}`, at: 92, strong: state !== 'IDLE' },
      { text: `LOBES · ${LOBES.length} · SYNAPSES ONLINE`, at: 182 },
      { text: 'AIOS MISSION CONTROL', at: 272 },
    ];
  }
  if (index === 1) {
    return [
      { text: killed ? 'KILL SWITCH ENGAGED · ALL EXECUTION HALTED' : locked ? 'LOCK ENGAGED · AUTHORIZATION REQUIRED' : 'LOCK STATUS · OPEN', at: 4, strong: locked || killed },
      { text: locked ? 'POLICY GATE · APPROVAL_REQUIRED' : 'POLICY GATE · NOMINAL', at: 124, strong: locked },
      { text: locked ? 'CONTAINMENT · ACTIVE' : 'CONTAINMENT · STANDBY', at: 244 },
    ];
  }
  const route = s.modelRoute ?? s.status?.router.defaultRoute ?? null;
  const memory = s.status?.memory;
  const next = s.portfolio?.deadlines.find((d) => d.daysLeft >= 0) ?? null;
  const sales = s.portfolio?.feeds.sales?.ok ? s.portfolio.feeds.sales.feed?.killCriterion ?? null : null;
  const investing = s.portfolio?.feeds.investing?.ok ? s.portfolio.feeds.investing : null;
  const records = memory ? Object.values(memory.counts).reduce((a, b) => a + b, 0) : null;
  const money = sales
    ? `SALES · ${sales.conversations.total}/${sales.conversations.target} CONVERSATIONS · PAYING ${sales.paying.count}/${sales.paying.target}`
    : investing && investing.equity !== null
      ? `INVESTOR · $${Math.round(investing.equity).toLocaleString('en-US')} · ${(investing.dayPlPct ?? 0) >= 0 ? '+' : ''}${(investing.dayPlPct ?? 0).toFixed(2)}% TODAY`
      : `SESSION · $${s.session.usd.toFixed(3)}`;
  return [
    { text: `ROUTE · ${route ? modelLabel(route) : 'RESOLVING'}`, at: 8, strong: true },
    { text: next ? `NEXT · ${next.projectName.toUpperCase()} · ${next.label.replace(/\s*\(.*\)/, '').toUpperCase()} · ${next.daysLeft}D` : records !== null ? `MEMORY · 5 TIERS · ${records} RECORDS · RRF k=60` : 'MEMORY · 5 TIERS', at: 120, strong: Boolean(next && next.daysLeft <= 7) },
    { text: money, at: 240 },
  ];
}

function TelemetryRing({ index, radius, width, tilt, direction, uniforms }: { index: number; radius: number; width: number; tilt: [number, number, number]; direction: number; uniforms: Uniforms }) {
  const spin = useRef<THREE.Group>(null);
  const orbit = useRef<THREE.Group>(null);
  const resources = useMemo(() => {
    const canvas = createRingCanvas();
    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 4;
    texture.wrapS = THREE.RepeatWrapping;
    const material = new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uMap: { value: texture }, uDirection: { value: direction }, uEnergy: { value: 0.4 }, uReveal: { value: 1 } },
      vertexShader: RING_VERTEX,
      fragmentShader: RING_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    return { canvas, texture, material, geometry: createRingGeometry(radius, width) };
  }, [radius, width, direction, uniforms]);

  useEffect(() => {
    const redraw = () => {
      drawRing(resources.canvas, ringLabels(index), { numerals: index !== 1 });
      resources.texture.needsUpdate = true;
    };
    redraw();
    let last = '';
    // Redraw only when the text would change (lock, state, route, cost) — never per frame.
    return useJarvisStore.subscribe((s) => {
      const next = s.portfolio?.deadlines.find((d) => d.daysLeft >= 0);
      const key = `${s.pendingApprovals.length}|${s.killSwitch.engaged}|${deriveSystemState(s)}|${s.modelRoute?.label}|${s.session.usd.toFixed(3)}|${s.status?.bootId}|${next?.label}|${next?.daysLeft}|${s.portfolio?.feeds.sales?.feed?.killCriterion.conversations.total}|${s.portfolio?.feeds.investing?.equity}`;
      if (key !== last) {
        last = key;
        redraw();
      }
    });
  }, [index, resources]);

  useEffect(
    () => () => {
      resources.texture.dispose();
      resources.material.dispose();
      resources.geometry.dispose();
    },
    [resources],
  );

  useFrame((_, delta) => {
    const s = getJarvis();
    const locked = s.pendingApprovals.length > 0 || s.killSwitch.engaged;
    const energy = resources.material.uniforms.uEnergy as { value: number };
    // Boot: rings unroll one after another, spun up hard, and coast down into orbit.
    const boot = Math.min(1, Math.max(0, (uniforms.uBoot.value - 0.3 - index * 0.12) / 0.42));
    const eased = 1 - (1 - boot) ** 3;
    (resources.material.uniforms.uReveal as { value: number }).value = eased;
    orbit.current?.scale.setScalar(0.82 + 0.18 * eased);
    energy.value += ((locked || boot < 1 ? 1 : s.runtimeState !== 'IDLE' || s.voiceState !== 'IDLE' ? 0.8 : 0.35) - energy.value) * Math.min(1, delta * 3);
    // Containment: the rings stop dead and hold while authorization is pending.
    if (spin.current && !locked && !s.settings.reducedMotion) spin.current.rotation.z += delta * 0.09 * direction * (1 + brainBus.audio.treble + 26 * (1 - eased) * (boot > 0 ? 1 : 0));
  });

  return (
    <group ref={orbit} rotation={tilt}>
      <group ref={spin}>
        <mesh geometry={resources.geometry} material={resources.material} />
      </group>
    </group>
  );
}

function Dust({ uniforms }: { uniforms: Uniforms }) {
  const resources = useMemo(() => {
    const count = 700;
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    let s = 7;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
    for (let i = 0; i < count; i += 1) {
      const r = 2.2 + rand() * 3.5;
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(2 * rand() - 1);
      positions.set([r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi) * 0.6, r * Math.sin(phi) * Math.sin(theta)], i * 3);
      seeds[i] = rand();
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: DUST_VERTEX, fragmentShader: DUST_FRAGMENT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    return { geometry, material };
  }, [uniforms]);
  useEffect(() => () => {
    resources.geometry.dispose();
    resources.material.dispose();
  }, [resources]);
  return <points geometry={resources.geometry} material={resources.material} />;
}

const CAMERA_TARGET = new THREE.Vector3(0, -0.04, 0);

function CameraRig() {
  const reduced = useJarvisStore((s) => s.settings.reducedMotion);
  const locked = useJarvisStore((s) => s.pendingApprovals.length > 0 || s.killSwitch.engaged);
  const igniting = useJarvisStore((s) => s.boot.phase === 'ignite');
  const { camera, size } = useThree();
  const rest = useRef(3.62);
  const offset = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    const distance = aspect < 0.8 ? 5.2 : aspect < 1.2 ? 4.2 : 3.62;
    rest.current = distance;
    camera.position.set(0, 0.42, distance);
    camera.lookAt(CAMERA_TARGET);
  }, [camera, size.width, size.height]);
  // Boot: the camera rides in from far out as the cortex assembles (OrbitControls keeps the new radius).
  useFrame(() => {
    const s = getJarvis();
    if (s.boot.phase !== 'ignite') return;
    const p = bootProgress(s.boot, performance.now());
    const eased = 1 - (1 - p) ** 3;
    offset.copy(camera.position).sub(CAMERA_TARGET).setLength(rest.current * (1 + 1.1 * (1 - eased)));
    camera.position.copy(CAMERA_TARGET).add(offset);
  });
  return <OrbitControls makeDefault enablePan={false} enableZoom minDistance={2.1} maxDistance={igniting ? 12 : 6} autoRotate={!reduced && !locked} autoRotateSpeed={0.5} enableDamping dampingFactor={0.06} target={[0, -0.04, 0]} />;
}

function Effects() {
  const bloom = useRef<BloomEffect>(null);
  useFrame(() => {
    const s = getJarvis();
    // Boot: the particle streams burn hot and cool into the resting glow.
    const boot = bootProgress(s.boot, performance.now());
    if (bloom.current) bloom.current.intensity = 1.05 + brainBus.audio.bass * 1.1 + (s.pendingApprovals.length ? 0.25 : 0) + (boot > 0 ? 1.6 * (1 - boot) : 0);
  });
  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      <Bloom ref={bloom} intensity={1.05} luminanceThreshold={0.08} luminanceSmoothing={0.4} mipmapBlur radius={0.7} />
      <ChromaticAberration offset={[0.00045, 0.0003]} radialModulation modulationOffset={0.35} />
      <Noise premultiply blendFunction={BlendFunction.SOFT_LIGHT} opacity={0.07} />
      <Vignette offset={0.28} darkness={0.72} />
    </EffectComposer>
  );
}

function Scene({ lowPower }: { lowPower: boolean }) {
  const geometry = useMemo(() => getBrain(lowPower ? 'low' : 'full'), [lowPower]);
  const uniforms = useSharedUniforms(geometry);
  return (
    <>
      <color attach="background" args={['#02070b']} />
      <Dust uniforms={uniforms} />
      <Cortex geometry={geometry} uniforms={uniforms}>
        <CortexSurface uniforms={uniforms} lowPower={lowPower} />
        <MemoryCore uniforms={uniforms} />
      </Cortex>
      <TelemetryRing index={0} radius={1.02} width={0.05} tilt={[1.3, 0.06, 0.1]} direction={1} uniforms={uniforms} />
      <TelemetryRing index={1} radius={1.11} width={0.058} tilt={[0.42, 0.52, -0.34]} direction={-1} uniforms={uniforms} />
      <TelemetryRing index={2} radius={1.2} width={0.045} tilt={[0.78, -0.42, 0.46]} direction={0.6} uniforms={uniforms} />
      <Satellites uniforms={uniforms} geometry={geometry} />
      <CameraRig />
      {!lowPower && <Effects />}
    </>
  );
}

class BrainBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onError();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/**
 * The J.A.R.V.I.S. neural core. Renders with WebGL2 + bloom when available, a
 * lower-detail mode on small or low-power devices, and an animated 2D fallback
 * when WebGL is missing or the context is lost — the dashboard never depends on it.
 */
export default function NeuralBrainCore() {
  const webgl = useJarvisStore((s) => s.webgl);
  const lowPower = useJarvisStore((s) => s.settings.lowPower);
  const fail = useCallback(() => setJarvis({ webgl: 'fallback' }), []);
  useEffect(() => {
    const ok = webglAvailable();
    const small = window.matchMedia('(max-width: 720px)').matches;
    if (small && !getJarvis().settings.lowPower) setJarvis((s) => ({ settings: { ...s.settings, lowPower: true } }));
    setJarvis({ webgl: ok ? 'ok' : 'fallback' });
  }, []);
  if (webgl === 'fallback') return <BrainFallback2D reason="3D renderer unavailable — 2D neural map active. Every command still works." />;
  if (webgl === 'checking') return <BrainFallback2D reason="Initialising neural renderer…" />;
  return (
    <BrainBoundary onError={fail}>
      <Canvas
        className="brain-canvas"
        dpr={lowPower ? [1, 1.25] : [1, 1.75]}
        camera={{ fov: 38, near: 0.05, far: 40, position: [0, 0.42, 3.62] }}
        gl={{ antialias: false, powerPreference: lowPower ? 'low-power' : 'high-performance', alpha: false }}
        raycaster={{ params: { Points: { threshold: 0.022 }, Line: { threshold: 0.01 }, Mesh: {}, LOD: {}, Sprite: {} } }}
        onCreated={({ gl }) => {
          gl.domElement.addEventListener('webglcontextlost', (event) => {
            event.preventDefault();
            fail();
          });
        }}
        aria-label="Interactive 3D neural core. Drag to orbit; click a region to inspect its worker."
      >
        <Scene lowPower={lowPower} />
      </Canvas>
    </BrainBoundary>
  );
}
