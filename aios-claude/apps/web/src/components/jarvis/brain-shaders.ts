/**
 * GLSL for the neural core. All motion is driven by uniforms the render loop
 * mutates directly (uAudioBass, uAudioTreble, uSystemState, uActivity…), so the
 * brain animates at display rate without a single React render.
 *
 * uBoot: 0 → 1 cortex assembly during the cold boot (1 = fully formed, every boot branch skipped).
 * uSystemState: 0 IDLE · 1 LISTENING · 2 THINKING · 3 SPEAKING · 4 EXECUTING · 5 APPROVAL_LOCK
 */

const LOBE_FNS = /* glsl */ `
  uniform float uActivity[5];
  uniform vec3 uLobeColors[5];
  float lobeActivity(float l) {
    if (l < 0.5) return uActivity[0];
    if (l < 1.5) return uActivity[1];
    if (l < 2.5) return uActivity[2];
    if (l < 3.5) return uActivity[3];
    return uActivity[4];
  }
  vec3 lobeColor(float l) {
    if (l < 0.5) return uLobeColors[0];
    if (l < 1.5) return uLobeColors[1];
    if (l < 2.5) return uLobeColors[2];
    if (l < 3.5) return uLobeColors[3];
    return uLobeColors[4];
  }
`;

const BURST_FNS = /* glsl */ `
  uniform float uBurstAt[5];
  uniform vec3 uHubs[5];
  // Expanding shockwave from a lobe's hub when it fires: 0..1, gone after 1.6 s.
  float burstAt(int i, vec3 p, float time) {
    float age = time - uBurstAt[i];
    if (age < 0.0 || age > 1.6) return 0.0;
    float r = age * 1.35;
    float d = distance(p, uHubs[i]);
    float ring = exp(-pow((d - r) * 11.0, 2.0));
    return ring * (1.0 - age / 1.6) * (1.0 - age / 1.6);
  }
`;

const SHARED = /* glsl */ `
  uniform float uTime;
  uniform float uAudioBass;
  uniform float uAudioTreble;
  uniform float uAudioLevel;
  uniform float uSystemState;
  uniform float uAlert;
  uniform float uKill;
  uniform float uMotion;
  uniform float uSelected;
  uniform float uHover;
  uniform float uBoot;
  ${LOBE_FNS}
  ${BURST_FNS}
  float isState(float code) { return 1.0 - step(0.5, abs(uSystemState - code)); }
  float emphasis(float lobe) {
    float a = lobeActivity(lobe);
    a = max(a, (1.0 - step(0.5, abs(lobe - uSelected))) * 0.8);
    a = max(a, (1.0 - step(0.5, abs(lobe - uHover))) * 0.45);
    // Thinking: the prefrontal planner pulses even before a worker is engaged.
    a = max(a, isState(2.0) * (1.0 - step(0.5, lobe)) * (0.45 + 0.25 * sin(uTime * 5.0)));
    return clamp(a, 0.0, 1.0);
  }
`;

export const POINTS_VERTEX = /* glsl */ `
  ${SHARED}
  uniform float uPixelRatio;
  uniform float uSize;
  uniform vec3 uFocusPos;
  uniform float uFocus;
  attribute float aLobe;
  attribute float aSeed;
  attribute float aStructure;
  attribute vec3 aNormal;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float act = emphasis(aLobe);
    float isCore = step(2.5, aStructure);
    vec3 p = position;
    // Organic turbulence and the bass-driven swell of the cortex.
    float wob = sin(uTime * 1.3 + aSeed * 40.0) * 0.004 + sin(uTime * 0.7 + position.y * 6.0 + aSeed * 10.0) * 0.003;
    p += aNormal * (wob * uMotion + uAudioLevel * 0.012 * (0.5 + aSeed));
    p *= 1.0 + 0.012 * sin(uTime * 0.9) * uMotion + uAudioBass * 0.075;
    // Boot: every point streams in from a swirling outer shell, the memory core first.
    float landed = 1.0;
    if (uBoot < 1.0) {
      float delay = aSeed * 0.45 + clamp(length(position - vec3(0.0, 0.05, -0.04)), 0.0, 1.0) * 0.15;
      landed = clamp((uBoot - delay) / 0.4, 0.0, 1.0);
      float ease = 1.0 - pow(1.0 - landed, 3.0);
      vec3 far = normalize(position + vec3(0.0, 0.0001, 0.0)) * (2.4 + aSeed * 3.4);
      float swirl = (1.0 - ease) * (2.2 + aSeed * 2.6);
      far.xz = mat2(cos(swirl), -sin(swirl), sin(swirl), cos(swirl)) * far.xz;
      p = mix(far, p, ease);
    }
    vec4 mv = modelViewMatrix * vec4(p, 1.0);

    float focus = uFocus * (1.0 - smoothstep(0.0, 0.07, distance(position, uFocusPos)));
    float listening = isState(1.0);
    float sweep = listening * (1.0 - smoothstep(0.0, 0.22, abs(fract(uTime * 0.42) * 2.6 - 1.3 - position.z)));
    float speaking = isState(3.0);

    // Shockwaves from firing hubs light the synapses they pass through.
    float burst = 0.0;
    vec3 burstColor = vec3(0.0);
    for (int i = 0; i < 5; i++) {
      float bi = burstAt(i, position, uTime);
      burst += bi;
      burstColor += uLobeColors[i] * bi;
    }
    burst = min(0.7, burst);

    vec3 idle = mix(vec3(0.07, 0.42, 0.52), lobeColor(aLobe) * 0.8, 0.22) * (0.55 + 0.35 * aSeed);
    vec3 color = mix(idle, lobeColor(aLobe), max(act, burst * 0.8)) + burstColor * 0.6;
    // The memory core is always faintly amber and burns brighter with J.A.R.V.I.S.'s bass.
    color = mix(color, lobeColor(3.0) * 1.35, isCore * (0.45 + uAudioBass * 0.55 + speaking * 0.15));
    color += vec3(0.0, 0.75, 0.95) * sweep * 0.55;
    color = mix(color, vec3(0.957, 0.247, 0.369), uAlert * (0.62 + 0.22 * sin(uTime * 3.4)));
    color = mix(color, vec3(0.32, 0.1, 0.12), uKill * 0.85);
    color += vec3(1.0, 0.82, 0.45) * focus * 2.2;
    color = mix(color, vec3(0.6, 0.96, 1.0), (1.0 - landed) * 0.75);

    vec3 n = normalize(normalMatrix * aNormal);
    float facing = abs(dot(n, normalize(-mv.xyz)));
    float rim = pow(1.0 - facing, 2.0);
    float twinkle = 0.78 + 0.22 * sin(uTime * (1.2 + aSeed * 3.0) + aSeed * 60.0) * uMotion;
    vAlpha = (0.24 + 0.5 * act + 0.32 * rim + isCore * (0.28 + uAudioBass * 0.4) + focus + burst * 0.45) * twinkle * (1.0 - uKill * 0.55);
    vAlpha *= smoothstep(0.0, 0.25, landed);
    vColor = color;
    float size = uSize * (0.7 + aSeed * 0.65) * (1.0 + act * 0.55 + isCore * uAudioBass * 0.6 + focus * 3.5 + burst * 0.7) * (1.0 + (1.0 - landed) * 0.9);
    gl_PointSize = size * uPixelRatio / -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

export const POINTS_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float core = 1.0 - smoothstep(0.0, 0.32, d);
    float glow = pow(1.0 - d, 2.2);
    gl_FragColor = vec4(vColor * (0.65 + core * 1.25), (glow * 0.9 + core * 0.45) * vAlpha);
  }
`;

export const FILAMENT_VERTEX = /* glsl */ `
  ${SHARED}
  attribute float aLobe;
  attribute float aSeed;
  attribute float aProgress;
  varying float vProgress;
  varying float vSeed;
  varying float vAct;
  varying vec3 vColor;
  void main() {
    vProgress = aProgress;
    vSeed = aSeed;
    vAct = emphasis(aLobe);
    vec3 color = mix(mix(vec3(0.03, 0.36, 0.44), lobeColor(aLobe) * 0.7, 0.15), lobeColor(aLobe), vAct);
    color = mix(color, vec3(0.957, 0.247, 0.369), uAlert * 0.55);
    vColor = mix(color, vec3(0.25, 0.08, 0.1), uKill * 0.8);
    vec3 p = position * (1.0 + 0.012 * sin(uTime * 0.9) * uMotion + uAudioBass * 0.075);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

export const FILAMENT_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uAudioTreble;
  uniform float uMotion;
  uniform float uKill;
  uniform float uBoot;
  varying float vProgress;
  varying float vSeed;
  varying float vAct;
  varying vec3 vColor;
  void main() {
    // Boot: synapses draw themselves in behind the landing points, a spark riding each front.
    float front = 0.0;
    if (uBoot < 1.0) {
      float reveal = clamp((uBoot - 0.42 - vSeed * 0.28) / 0.3, 0.0, 1.0);
      if (reveal <= 0.0 || vProgress > reveal) discard;
      front = (1.0 - step(1.0, reveal)) * (1.0 - smoothstep(0.0, 0.07, reveal - vProgress));
    }
    // Treble accelerates the sparks travelling along each synapse.
    float speed = (0.32 + uAudioTreble * 2.4 + vAct * 0.9) * uMotion;
    float head = fract(vSeed * 7.13 + uTime * speed);
    float spark = 1.0 - smoothstep(0.0, 0.14, abs(vProgress - head));
    float alpha = (0.045 + vAct * 0.2 + spark * (0.16 + vAct * 0.62)) * (1.0 - uKill * 0.7) + front * 0.85;
    gl_FragColor = vec4(vColor * (0.75 + spark * 1.7 + front * 2.4), alpha);
  }
`;

/** Comet pulses along precomputed orchestrator → worker routes. */
export const ROUTE_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uRouteStart[20];
  uniform float uAudioBass;
  attribute float aPath;
  attribute float aProgress;
  attribute vec3 aColor;
  varying float vProgress;
  varying float vHead;
  varying vec3 vColor;
  void main() {
    int index = int(aPath + 0.5);
    float start = uRouteStart[index];
    vHead = (uTime - start) / 1.15;
    vProgress = aProgress;
    vColor = aColor;
    vec3 p = position * (1.0 + uAudioBass * 0.075);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

export const ROUTE_FRAGMENT = /* glsl */ `
  uniform float uKill;
  varying float vProgress;
  varying float vHead;
  varying vec3 vColor;
  void main() {
    if (vHead < 0.0 || vHead > 1.7) discard;
    float h = vHead * 1.18;
    float trail = smoothstep(h - 0.3, h, vProgress) * (1.0 - step(h, vProgress));
    float path = 0.12 * (1.0 - smoothstep(0.9, 1.7, vHead));
    float alpha = (trail * 1.0 + path) * (1.0 - uKill);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(vColor * (1.1 + trail * 2.2), alpha);
  }
`;

/** Memory retrieval: amber beams fired outward from each recalled node. */
export const BEAM_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uBeamStart;
  attribute float aProgress;
  attribute float aDelay;
  attribute float aActive;
  varying float vProgress;
  varying float vHead;
  varying float vActive;
  void main() {
    vProgress = aProgress;
    vHead = (uTime - uBeamStart - aDelay) / 0.9;
    vActive = aActive;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const BEAM_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  varying float vProgress;
  varying float vHead;
  varying float vActive;
  void main() {
    if (vActive < 0.5 || vHead < 0.0 || vHead > 2.2) discard;
    float h = vHead * 1.25;
    float trail = smoothstep(h - 0.45, h, vProgress) * (1.0 - step(h, vProgress));
    float linger = 0.14 * (1.0 - smoothstep(1.0, 2.2, vHead)) * (1.0 - vProgress);
    float alpha = trail + linger;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(uColor * (1.2 + trail * 2.0), alpha);
  }
`;

export const MARKER_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uFocus;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = (90.0 + 30.0 * sin(uTime * 4.0)) * uFocus * uPixelRatio / -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

export const MARKER_FRAGMENT = /* glsl */ `
  uniform float uFocus;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float ring = smoothstep(0.62, 0.72, d) * (1.0 - smoothstep(0.78, 0.9, d));
    float center = 1.0 - smoothstep(0.0, 0.18, d);
    float alpha = (ring * 0.9 + center) * uFocus;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(vec3(1.0, 0.78, 0.36) * 1.6, alpha);
  }
`;

/** Orbital telemetry rings: canvas-drawn ticks and status text, dashed baseline, scan arc. */
export const RING_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const RING_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uTime;
  uniform float uAlert;
  uniform float uKill;
  uniform float uDirection;
  uniform float uMotion;
  uniform float uEnergy;
  uniform float uReveal;
  varying vec2 vUv;
  void main() {
    // Boot: each ring unrolls around its orbit behind a bright leading edge.
    if (vUv.x > uReveal) discard;
    float lead = (1.0 - step(1.0, uReveal)) * (1.0 - smoothstep(0.0, 0.025, uReveal - vUv.x));
    vec4 tex = texture2D(uMap, vUv);
    float edge = smoothstep(0.0, 0.1, vUv.y) * (1.0 - smoothstep(0.9, 1.0, vUv.y));
    float dash = step(0.55, fract(vUv.x * 240.0)) * (1.0 - smoothstep(0.08, 0.14, abs(vUv.y - 0.5)));
    float scan = pow(max(0.0, cos((vUv.x - uTime * 0.045 * uDirection * uMotion) * 6.2831853)), 36.0);
    vec3 cyan = vec3(0.0, 0.86, 1.0);
    vec3 crimson = vec3(0.957, 0.247, 0.369);
    vec3 color = mix(cyan, crimson, uAlert);
    color = mix(color, vec3(0.42, 0.14, 0.16), uKill);
    float alpha = (tex.a * 0.8 + dash * 0.2 + scan * 0.22 * edge) * (0.45 + 0.45 * uEnergy + uAlert * 0.35) + lead * edge;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(color * (0.8 + scan * 0.5 + uAlert * 0.25 + lead * 1.6), alpha);
  }
`;

export const DUST_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uBoot;
  attribute float aSeed;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    p.y += sin(uTime * 0.12 + aSeed * 30.0) * 0.06;
    // Boot: the dust is thrown outward by the ignition shockwave.
    float blast = 1.0 - pow(1.0 - clamp(uBoot * 1.8, 0.0, 1.0), 3.0);
    p *= mix(0.12, 1.0, blast);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vAlpha = (0.18 + 0.32 * aSeed) * blast;
    gl_PointSize = (1.4 + aSeed * 2.2) * uPixelRatio * 3.0 / -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

export const DUST_FRAGMENT = /* glsl */ `
  uniform float uAlert;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    vec3 color = mix(vec3(0.25, 0.65, 0.78), vec3(0.75, 0.25, 0.32), uAlert * 0.6);
    gl_FragColor = vec4(color, (1.0 - d) * vAlpha);
  }
`;

export const STATE_CODE = { IDLE: 0, LISTENING: 1, THINKING: 2, SPEAKING: 3, EXECUTING: 4, APPROVAL_LOCK: 5 } as const;

/** Ashima 3D simplex noise (MIT): the energy flowing over the cortex skin and the plasma core. */
export const NOISE_GLSL = /* glsl */ `
  vec3 mod289v3(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289v4(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute4(vec4 x) { return mod289v4(((x * 34.0) + 1.0) * x); }
  vec4 taylorInvSqrt4(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    i = mod289v3(i);
    vec4 p = permute4(permute4(permute4(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = taylorInvSqrt4(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x;
    p1 *= norm.y;
    p2 *= norm.z;
    p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }
  float fbm3(vec3 p) {
    float a = 0.5;
    float f = 0.0;
    for (int i = 0; i < 3; i++) {
      f += a * snoise(p);
      p = p * 2.03 + vec3(1.7, 9.2, 3.1);
      a *= 0.5;
    }
    return f;
  }
`;

/**
 * Holographic cortex skin. Gyri crests glow and sulci fall dark (aFold), a fresnel rim
 * traces the silhouette, energy veins drift across the surface, each lobe's hub throws
 * a shockwave when it fires, and the whole skin breathes with J.A.R.V.I.S.'s bass.
 * Shares every uniform with the point cloud so the two stay registered.
 */
export const SURFACE_VERTEX = /* glsl */ `
  ${SHARED}
  attribute float aFold;
  attribute float aLobe;
  attribute float aStructure;
  attribute float aHemi;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vPos;
  varying float vFold;
  varying float vLobe;
  varying float vAct;
  varying float vStruct;
  varying float vLanded;
  void main() {
    vAct = emphasis(aLobe);
    vec3 p = position;
    p *= 1.0 + 0.012 * sin(uTime * 0.9) * uMotion + uAudioBass * 0.075;
    p += normal * uAudioLevel * 0.009;
    // The skin assembles after the points have landed during the cold boot.
    vLanded = uBoot < 1.0 ? clamp((uBoot - 0.55 - aFold * 0.1) / 0.4, 0.0, 1.0) : 1.0;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    vPos = position;
    vFold = aFold;
    vLobe = aLobe;
    vStruct = aStructure;
    gl_Position = projectionMatrix * mv;
  }
`;

export const SURFACE_FRAGMENT = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uAudioBass;
  uniform float uAudioTreble;
  uniform float uSystemState;
  uniform float uAlert;
  uniform float uKill;
  uniform float uMotion;
  uniform float uQuality;
  ${LOBE_FNS}
  ${BURST_FNS}
  ${NOISE_GLSL}
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vPos;
  varying float vFold;
  varying float vLobe;
  varying float vAct;
  varying float vStruct;
  varying float vLanded;
  float isState(float code) { return 1.0 - step(0.5, abs(uSystemState - code)); }
  void main() {
    if (vLanded <= 0.001) discard;
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vView);
    float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndv, 2.4);
    float gyrus = smoothstep(-0.28, 0.32, vFold);
    vec3 lobe = lobeColor(vLobe);
    vec3 base = mix(vec3(0.02, 0.2, 0.28), lobe * 0.6, 0.3 + 0.7 * vAct);

    // Energy veins drifting through the cortex (skipped in low-power mode).
    float flow = 0.0;
    if (uQuality > 0.5) {
      float field = fbm3(vPos * 4.2 + vec3(0.0, -uTime * 0.16 * uMotion, uTime * 0.06 * uMotion));
      flow = smoothstep(0.38, 0.6, field + uAudioTreble * 0.2) * (0.3 + 0.7 * vAct);
    }

    float burst = 0.0;
    vec3 burstColor = vec3(0.0);
    for (int i = 0; i < 5; i++) {
      float bi = burstAt(i, vPos, uTime);
      burst += bi;
      burstColor += uLobeColors[i] * bi;
    }
    burst = min(0.55, burst);

    float listening = isState(1.0);
    float sweep = listening * (1.0 - smoothstep(0.0, 0.14, abs(fract(uTime * 0.42) * 2.6 - 1.3 - vPos.z)));
    float speaking = isState(3.0);
    float executing = isState(4.0);
    // Executing: a fine scan grid crawls over the skin.
    float grid = executing * step(0.92, fract(vPos.y * 60.0 + uTime * 1.5)) * 0.35;

    vec3 color = base * (0.3 + 0.7 * gyrus);
    color += lobe * flow * 0.95;
    color += lobe * fresnel * (0.75 + 0.7 * vAct + uAudioBass * 0.5 * speaking);
    color += lobe * vAct * gyrus * 0.45;
    // Hot ridgelines: only the sharpest crests of the generated cortex catch the light, and a slow scan band rides them.
    float crest = smoothstep(0.5, 0.95, vFold);
    float band = pow(max(0.0, sin(vPos.y * 5.0 - uTime * 0.7 * uMotion)), 14.0);
    color += mix(lobe, vec3(0.75, 0.98, 1.0), 0.45) * crest * (0.22 + 0.5 * band + 0.35 * vAct);
    color += burstColor * 0.8;
    color += vec3(0.0, 0.75, 0.95) * (sweep * 0.8 + grid);
    color = mix(color, vec3(0.957, 0.247, 0.369), uAlert * (0.55 + 0.2 * sin(uTime * 3.4)));
    color = mix(color, vec3(0.3, 0.1, 0.12), uKill * 0.85);

    float skin = (0.03 + 0.12 * gyrus) * (0.55 + 0.45 * ndv);
    float alpha = skin + crest * (0.05 + 0.16 * band) + fresnel * 0.3 + flow * 0.2 + burst * 0.28 + sweep * 0.28 + grid + vAct * 0.09 + uAudioBass * 0.1 * speaking;
    alpha *= (1.0 - uKill * 0.5) * vLanded;
    gl_FragColor = vec4(color * (1.0 + burst * 0.3), alpha);
  }
`;

/** The memory core: a plasma sphere inside the temporal core, burning brighter with bass and recall. */
export const CORE_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uAudioBass;
  uniform float uBoot;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vPos;
  void main() {
    float born = uBoot < 1.0 ? clamp(uBoot / 0.3, 0.0, 1.0) : 1.0;
    vec3 p = position * (1.0 + uAudioBass * 0.16 + 0.015 * sin(uTime * 2.1)) * born;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    vPos = position;
    gl_Position = projectionMatrix * mv;
  }
`;

export const CORE_FRAGMENT = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uAudioBass;
  uniform float uSystemState;
  uniform float uAlert;
  uniform float uKill;
  uniform float uMotion;
  uniform float uQuality;
  ${LOBE_FNS}
  ${NOISE_GLSL}
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vPos;
  float isState(float code) { return 1.0 - step(0.5, abs(uSystemState - code)); }
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vView);
    float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndv, 2.0);
    float plasma = 0.45;
    if (uQuality > 0.5) {
      float n1 = fbm3(vPos * 7.0 + vec3(uTime * 0.22 * uMotion, -uTime * 0.17 * uMotion, 0.0));
      float n2 = fbm3(vPos * 13.0 - vec3(0.0, uTime * 0.35 * uMotion, uTime * 0.1 * uMotion));
      plasma = smoothstep(0.1, 0.75, n1 * 0.65 + n2 * 0.45 + 0.35);
    }
    float recall = lobeActivity(3.0);
    float energy = 0.42 + uAudioBass * 1.1 + isState(3.0) * 0.25 + recall * 0.7 + isState(2.0) * 0.15;
    vec3 amber = lobeColor(3.0);
    vec3 white = vec3(1.0, 0.92, 0.72);
    vec3 color = mix(amber * 0.55, white, plasma * 0.55) * energy + amber * fresnel * 1.3;
    color = mix(color, vec3(0.957, 0.247, 0.369), uAlert * 0.6);
    color = mix(color, vec3(0.3, 0.1, 0.12), uKill * 0.85);
    float alpha = (0.07 + plasma * 0.3 + fresnel * 0.55) * energy * (1.0 - uKill * 0.5);
    gl_FragColor = vec4(color, alpha);
  }
`;

/** The live link from the prefrontal hub to the project satellite J.A.R.V.I.S. is working on. */
export const LINK_VERTEX = /* glsl */ `
  attribute float aProgress;
  varying float vProgress;
  void main() {
    vProgress = aProgress;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const LINK_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uOn;
  uniform vec3 uLinkColor;
  varying float vProgress;
  void main() {
    if (uOn < 0.01) discard;
    float pulse = 1.0 - smoothstep(0.0, 0.18, abs(fract(uTime * 0.9) - vProgress));
    float dash = step(0.5, fract(vProgress * 28.0 - uTime * 2.0));
    float alpha = (0.1 + 0.16 * dash + pulse * 0.9) * uOn;
    gl_FragColor = vec4(uLinkColor * (0.9 + pulse * 1.6), alpha);
  }
`;

/** Project satellites: glowing nodes that ride the outer ring, one per repository. */
export const SATELLITE_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uBoot;
  attribute vec3 aColor;
  attribute float aActive;
  attribute float aHeat;
  varying vec3 vColor;
  varying float vActive;
  varying float vHeat;
  void main() {
    vColor = aColor;
    vActive = aActive;
    vHeat = aHeat;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float born = uBoot < 1.0 ? clamp((uBoot - 0.8) / 0.2, 0.0, 1.0) : 1.0;
    float pulse = 1.0 + aActive * (0.35 + 0.25 * sin(uTime * 5.0));
    gl_PointSize = (46.0 + aHeat * 18.0) * pulse * born * uPixelRatio / -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

export const SATELLITE_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uKill;
  varying vec3 vColor;
  varying float vActive;
  varying float vHeat;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float core = 1.0 - smoothstep(0.0, 0.22, d);
    float ring = smoothstep(0.5, 0.56, d) * (1.0 - smoothstep(0.64, 0.72, d));
    float glow = pow(1.0 - d, 2.6) * (0.5 + vHeat * 0.5);
    float spin = 0.5 + 0.5 * sin(atan(gl_PointCoord.y - 0.5, gl_PointCoord.x - 0.5) * 3.0 + uTime * 2.0);
    float alpha = (core * 1.1 + ring * (0.35 + vActive * 0.6 * spin) + glow * 0.55) * (1.0 - uKill * 0.6);
    gl_FragColor = vec4(vColor * (0.9 + core * 0.8 + vActive * 0.5), alpha);
  }
`;
