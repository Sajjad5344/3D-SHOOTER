/**
 * Ambient and combat particle systems.
 *
 * Everything here is batched: the drifting dust, the ground mist and the
 * tumbling debris are each a *single* draw call whose motion is evaluated
 * entirely on the GPU — particles wrap inside a box that follows the camera, so
 * the air is always alive wherever the player goes and the CPU never touches a
 * vertex. Smoke (muzzle, impacts, explosions) needs per-particle lifetimes, so
 * it lives in one pooled `Points` buffer that is updated on the CPU but drawn
 * with a single call.
 */
import * as THREE from "three";

const RAND = (() => {
  let s = 20241;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
})();

/* ------------------------------------------------------------------ *
 * airborne dust — pure vertex shader motion, wrapped around the camera
 * ------------------------------------------------------------------ */

const DUST_VERT = /* glsl */ `
attribute vec4 aRand;   // x: size, y: wind response, z: phase, w: presence
uniform float uTime;
uniform vec3 uCamPos;
uniform float uBox;
uniform vec2 uWind;
uniform vec3 uSunDir;
uniform float uProjScale;
varying float vFade;
varying float vBack;
varying float vPresence;

void main() {
  vec3 p = position * uBox;
  p += vec3(uWind.x, 0.015, uWind.y) * aRand.y * uTime;
  // slow turbulence keeps the drift from looking like a conveyor belt
  p.x += sin(uTime * 0.63 + aRand.z * 19.0) * 0.9;
  p.y += sin(uTime * 0.41 + aRand.w * 11.0) * 0.45;
  p.z += cos(uTime * 0.57 + aRand.z * 13.0) * 0.9;

  vec3 rel = mod(p - uCamPos, uBox) - uBox * 0.5;
  vec3 world = uCamPos + rel;
  vec4 mv = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mv;

  float dist = max(-mv.z, 0.05);
  vFade = smoothstep(0.8, 3.4, dist) * (1.0 - smoothstep(uBox * 0.29, uBox * 0.47, dist));
  vBack = pow(max(dot(normalize(world - uCamPos), uSunDir), 0.0), 2.5);
  vPresence = aRand.w;
  gl_PointSize = clamp(aRand.x * uProjScale / dist, 1.0, 44.0);
}
`;

const DUST_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform vec3 uSunColor;
uniform float uAlpha;
uniform float uDensity;
varying float vFade;
varying float vBack;
varying float vPresence;

void main() {
  if (vPresence > uDensity) discard;
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float a = 1.0 - r2;
  a *= a * a;
  gl_FragColor = vec4(mix(uColor, uSunColor, vBack), a * uAlpha * vFade);
}
`;

export class AirDust {
  readonly points: THREE.Points;
  private mat: THREE.ShaderMaterial;

  constructor(count: number, box: number) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const rand = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = RAND();
      pos[i * 3 + 1] = RAND();
      pos[i * 3 + 2] = RAND();
      rand[i * 4] = 0.05 + RAND() * 0.085; // metres
      rand[i * 4 + 1] = 0.5 + RAND() * 1.1;
      rand[i * 4 + 2] = RAND();
      rand[i * 4 + 3] = 0.15 + RAND() * 0.85;
    }
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aRand", new THREE.BufferAttribute(rand, 4));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    this.mat = new THREE.ShaderMaterial({
      name: "AirDust",
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3() },
        uBox: { value: box },
        uWind: { value: new THREE.Vector2() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uProjScale: { value: 800 },
        uColor: { value: new THREE.Color(0xd9c9a8) },
        uSunColor: { value: new THREE.Color(0xfff4dc) },
        uAlpha: { value: 0.5 },
        uDensity: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  update(o: {
    time: number; camPos: THREE.Vector3; wind: THREE.Vector2; sunDir: THREE.Vector3;
    projScale: number; density: number; alpha: number;
  }) {
    const u = this.mat.uniforms;
    u.uTime.value = o.time;
    (u.uCamPos.value as THREE.Vector3).copy(o.camPos);
    (u.uWind.value as THREE.Vector2).copy(o.wind);
    (u.uSunDir.value as THREE.Vector3).copy(o.sunDir);
    u.uProjScale.value = o.projScale;
    u.uDensity.value = Math.min(1, o.density);
    u.uAlpha.value = o.alpha;
  }

  dispose() {
    this.points.geometry.dispose();
    this.mat.dispose();
  }
}

/* ------------------------------------------------------------------ *
 * camera facing quads — ground mist and airborne debris
 * ------------------------------------------------------------------ */

const BILLBOARD_VERT = /* glsl */ `
attribute vec3 aOffset;  // base position inside the wrap box (0..1)
attribute vec3 aRand;    // x: speed, y: phase, z: size
uniform float uTime;
uniform vec3 uCamPos;
uniform float uBox;
uniform vec2 uWind;
uniform float uAspect;
uniform float uFlutter;
uniform float uYSpan;
varying vec2 vUv;
varying float vFade;

void main() {
  vec3 base = vec3(aOffset.x * uBox, 0.0, aOffset.z * uBox);
  base.xz += uWind * aRand.x * uTime;
  // wrap around the camera in the ground plane only
  vec3 rel = mod(base - vec3(uCamPos.x, 0.0, uCamPos.z), uBox) - uBox * 0.5;
  vec3 center = vec3(uCamPos.x + rel.x, 0.0, uCamPos.z + rel.z);
  // slow vertical float inside the system's own height band
  center.y = 0.3 + aOffset.y * uYSpan
    + sin(uTime * 0.23 * (0.5 + aRand.x) + aRand.y * 12.0) * uYSpan * 0.2;

  // billboard in world space using the view matrix basis
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

  float ang = aRand.y * 6.2831 + uTime * (0.4 + aRand.x * 0.9) * uFlutter;
  float cs = cos(ang);
  float sn = sin(ang);
  vec2 corner = vec2(position.x * cs - position.y * sn, position.x * sn + position.y * cs);
  // a leaf/paper tumbles by foreshortening along its long axis
  corner.x *= mix(1.0, abs(cos(uTime * (1.1 + aRand.z * 1.7) + aRand.y * 11.0)), uFlutter);

  float size = aRand.z;
  vec3 world = center + right * corner.x * size * uAspect + up * corner.y * size;

  vec4 mv = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(-mv.z, 0.1);
  vFade = smoothstep(0.5, 3.0, dist) * (1.0 - smoothstep(uBox * 0.30, uBox * 0.47, dist));
  vUv = position.xy;
}
`;

const BILLBOARD_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform float uAlpha;
uniform float uShape;   // 0 = round blob (mist), 1 = soft rectangle (debris)
varying vec2 vUv;
varying float vFade;

void main() {
  float round_ = 1.0 - smoothstep(0.25, 1.0, length(vUv));
  float rect = (1.0 - smoothstep(0.75, 1.0, abs(vUv.x))) * (1.0 - smoothstep(0.6, 1.0, abs(vUv.y)));
  float a = mix(round_, rect, uShape);
  if (a <= 0.002) discard;
  gl_FragColor = vec4(uColor, a * uAlpha * vFade);
}
`;

export interface BillboardOptions {
  count: number;
  box: number;
  minSize: number;
  maxSize: number;
  color: number;
  alpha: number;
  aspect?: number;
  flutter?: number;
  /** height band the quads float inside (metres) */
  ySpan?: number;
  shape?: number;
}

export class BillboardField {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;

  constructor(o: BillboardOptions) {
    const quad = new THREE.PlaneGeometry(2, 2);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.attributes.position = quad.attributes.position;
    geo.attributes.uv = quad.attributes.uv;

    const count = o.count;
    const off = new Float32Array(count * 3);
    const rand = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      off[i * 3] = RAND();
      off[i * 3 + 1] = RAND();
      off[i * 3 + 2] = RAND();
      rand[i * 3] = 0.3 + RAND() * 0.9;
      rand[i * 3 + 1] = RAND();
      rand[i * 3 + 2] = o.minSize + RAND() * (o.maxSize - o.minSize);
    }
    geo.setAttribute("aOffset", new THREE.InstancedBufferAttribute(off, 3));
    geo.setAttribute("aRand", new THREE.InstancedBufferAttribute(rand, 3));
    geo.instanceCount = count;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    this.mat = new THREE.ShaderMaterial({
      name: "Billboard",
      vertexShader: BILLBOARD_VERT,
      fragmentShader: BILLBOARD_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3() },
        uBox: { value: o.box },
        uWind: { value: new THREE.Vector2() },
        uAspect: { value: o.aspect ?? 1 },
        uFlutter: { value: o.flutter ?? 0 },
        uYSpan: { value: o.ySpan ?? 4 },
        uColor: { value: new THREE.Color(o.color) },
        uAlpha: { value: o.alpha },
        uShape: { value: o.shape ?? 0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  update(o: { time: number; camPos: THREE.Vector3; wind: THREE.Vector2; alpha?: number }) {
    const u = this.mat.uniforms;
    u.uTime.value = o.time;
    (u.uCamPos.value as THREE.Vector3).copy(o.camPos);
    (u.uWind.value as THREE.Vector2).copy(o.wind);
    if (o.alpha !== undefined) u.uAlpha.value = o.alpha;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

/* ------------------------------------------------------------------ *
 * sparks and debris chips — one pooled additive point buffer
 * ------------------------------------------------------------------ */

const SPARK_VERT = /* glsl */ `
attribute float aLife;   // 1 = fresh .. 0 = dead
attribute float aSize;   // metres
attribute vec3 aColor;   // HDR, so hot sparks bloom
uniform float uProjScale;
varying float vLife;
varying vec3 vColor;

void main() {
  vec4 mv = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(-mv.z, 0.06);
  vLife = aLife;
  vColor = aColor;
  gl_PointSize = clamp(aSize * uProjScale / dist, 1.0, 26.0);
}
`;

const SPARK_FRAG = /* glsl */ `
precision highp float;
varying float vLife;
varying vec3 vColor;

void main() {
  if (vLife <= 0.001) discard;
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float a = 1.0 - r2;
  a *= a;
  // hot core that cools as the spark dies
  vec3 col = vColor * (0.45 + 0.55 * vLife);
  gl_FragColor = vec4(col, a * min(1.0, vLife * 2.2));
}
`;

export interface SparkSpawn {
  speed?: number;
  color?: number;
  /** HDR multiplier on the colour */
  heat?: number;
  size?: [number, number];
  life?: [number, number];
  spread?: number;
  up?: number;
  gravity?: number;
}

export class SparksPool {
  readonly points: THREE.Points;
  private mat: THREE.ShaderMaterial;
  private cap: number;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private aSize: Float32Array;
  private aLife: Float32Array;
  private aColor: Float32Array;
  private col: THREE.Color;
  private geo: THREE.BufferGeometry;
  private head = 0;

  constructor(capacity = 520) {
    this.cap = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity).fill(1);
    this.aSize = new Float32Array(capacity);
    this.aLife = new Float32Array(capacity);
    this.aColor = new Float32Array(capacity * 3);
    this.col = new THREE.Color();
    for (let i = 0; i < capacity; i++) this.pos[i * 3 + 1] = -1000;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute("aLife", new THREE.BufferAttribute(this.aLife, 1));
    geo.setAttribute("aSize", new THREE.BufferAttribute(this.aSize, 1));
    geo.setAttribute("aColor", new THREE.BufferAttribute(this.aColor, 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      name: "Sparks",
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      uniforms: { uProjScale: { value: 800 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }

  spawn(p: THREE.Vector3, count: number, o: SparkSpawn = {}) {
    const speed = o.speed ?? 3;
    const heat = o.heat ?? 2.4;
    const [s0, s1] = o.size ?? [0.012, 0.03];
    const [l0, l1] = o.life ?? [0.28, 0.6];
    const spread = o.spread ?? 0.06;
    const up = o.up ?? 0.35;
    this.col.set(o.color ?? 0xffcf7a).multiplyScalar(heat);
    for (let i = 0; i < count; i++) {
      const idx = this.head;
      this.head = (this.head + 1) % this.cap;
      const i3 = idx * 3;
      this.pos[i3] = p.x + (RAND() - 0.5) * spread;
      this.pos[i3 + 1] = p.y + (RAND() - 0.5) * spread;
      this.pos[i3 + 2] = p.z + (RAND() - 0.5) * spread;
      const a = RAND() * Math.PI * 2;
      const s = speed * (0.35 + RAND() * 0.9);
      this.vel[i3] = Math.cos(a) * s;
      this.vel[i3 + 1] = (up + RAND() * 0.9) * s;
      this.vel[i3 + 2] = Math.sin(a) * s;
      const life = l0 + RAND() * (l1 - l0);
      this.life[idx] = life;
      this.maxLife[idx] = life;
      this.aSize[idx] = s0 + RAND() * (s1 - s0);
      this.aLife[idx] = 1;
      this.aColor[i3] = this.col.r;
      this.aColor[i3 + 1] = this.col.g;
      this.aColor[i3 + 2] = this.col.b;
    }
  }

  update(dt: number, projScale: number, gravity = 9.5) {
    const { pos, vel, life, maxLife } = this;
    const drag = Math.exp(-dt * 1.4);
    for (let i = 0; i < this.cap; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      const i3 = i * 3;
      vel[i3 + 1] -= gravity * dt;
      vel[i3] *= drag;
      vel[i3 + 1] *= drag;
      vel[i3 + 2] *= drag;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      // sparks that reach the ground settle instead of sinking through it
      if (pos[i3 + 1] < 0.02) {
        pos[i3 + 1] = 0.02;
        vel[i3 + 1] = Math.abs(vel[i3 + 1]) * 0.18;
        vel[i3] *= 0.5;
        vel[i3 + 2] *= 0.5;
      }
      this.aLife[i] = Math.max(0, life[i]) / maxLife[i];
      if (life[i] <= 0) {
        pos[i3 + 1] = -1000;
        this.aLife[i] = 0;
      }
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aLife as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    this.mat.uniforms.uProjScale.value = projScale;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

/* ------------------------------------------------------------------ *
 * smoke — one pooled point buffer for muzzle, impacts and explosions
 * ------------------------------------------------------------------ */

const SMOKE_VERT = /* glsl */ `
attribute float aLife;   // 1 = just spawned, 0 = dead
attribute float aSize;   // metres
attribute float aTint;   // 0 warm dust .. 1 dark soot
uniform float uProjScale;
varying float vLife;
varying float vTint;
varying float vSeed;

void main() {
  vec4 mv = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(-mv.z, 0.08);
  vLife = aLife;
  vTint = aTint;
  vSeed = fract(position.x * 0.37 + position.z * 0.71);
  gl_PointSize = clamp(aSize * uProjScale / dist, 1.0, 512.0);
}
`;

const SMOKE_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uWarm;
uniform vec3 uSoot;
uniform float uAlpha;
varying float vLife;
varying float vTint;
varying float vSeed;

void main() {
  if (vLife <= 0.001) discard;
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r = length(d);
  if (r > 1.0) discard;
  // ragged edge so puffs do not read as perfect discs
  float wobble = 0.16 * sin(atan(d.y, d.x) * 5.0 + vSeed * 31.0);
  float edge = 1.0 - smoothstep(0.45 + wobble, 1.0, r);
  float t = 1.0 - vLife;                       // 0 fresh .. 1 dead
  float fade = smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(0.35, 1.0, t));
  vec3 col = mix(uWarm, uSoot, vTint);
  gl_FragColor = vec4(col, edge * fade * uAlpha);
}
`;

export interface SmokeSpawn {
  count?: number;
  size?: [number, number];
  life?: [number, number];
  spread?: number;
  rise?: number;
  drift?: THREE.Vector3;
  tint?: number;
  speed?: number;
}

export class SmokePool {
  readonly points: THREE.Points;
  private mat: THREE.ShaderMaterial;
  private cap: number;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private from: Float32Array;
  private to: Float32Array;
  private aSize: Float32Array;
  private aLife: Float32Array;
  private aTint: Float32Array;
  private head = 0;
  private geo: THREE.BufferGeometry;

  constructor(capacity = 260) {
    this.cap = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity).fill(1);
    this.from = new Float32Array(capacity);
    this.to = new Float32Array(capacity);
    this.aSize = new Float32Array(capacity);
    this.aLife = new Float32Array(capacity);
    this.aTint = new Float32Array(capacity);

    // park unused particles far below the world so they never pop in
    for (let i = 0; i < capacity; i++) this.pos[i * 3 + 1] = -1000;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute("aLife", new THREE.BufferAttribute(this.aLife, 1));
    geo.setAttribute("aSize", new THREE.BufferAttribute(this.aSize, 1));
    geo.setAttribute("aTint", new THREE.BufferAttribute(this.aTint, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      name: "Smoke",
      vertexShader: SMOKE_VERT,
      fragmentShader: SMOKE_FRAG,
      uniforms: {
        uProjScale: { value: 800 },
        uWarm: { value: new THREE.Color(0xa89a85) },
        uSoot: { value: new THREE.Color(0x4c463d) },
        uAlpha: { value: 0.62 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  spawn(p: THREE.Vector3, o: SmokeSpawn = {}) {
    const n = o.count ?? 6;
    const [s0, s1] = o.size ?? [0.12, 0.8];
    const [l0, l1] = o.life ?? [0.9, 1.9];
    const spread = o.spread ?? 0.12;
    const rise = o.rise ?? 0.5;
    const speed = o.speed ?? 0.35;
    for (let i = 0; i < n; i++) {
      const idx = this.head;
      this.head = (this.head + 1) % this.cap;
      const i3 = idx * 3;
      this.pos[i3] = p.x + (RAND() - 0.5) * spread;
      this.pos[i3 + 1] = p.y + (RAND() - 0.5) * spread;
      this.pos[i3 + 2] = p.z + (RAND() - 0.5) * spread;
      this.vel[i3] = (RAND() - 0.5) * speed + (o.drift?.x ?? 0);
      this.vel[i3 + 1] = rise * (0.4 + RAND() * 0.9);
      this.vel[i3 + 2] = (RAND() - 0.5) * speed + (o.drift?.z ?? 0);
      const life = l0 + RAND() * (l1 - l0);
      this.life[idx] = life;
      this.maxLife[idx] = life;
      this.from[idx] = s0 * (0.7 + RAND() * 0.6);
      this.to[idx] = s1 * (0.7 + RAND() * 0.6);
      this.aSize[idx] = this.from[idx];
      this.aLife[idx] = 1;
      this.aTint[idx] = o.tint ?? 0.35;
    }
  }

  /** short, tight puff out of the muzzle */
  spawnMuzzle(p: THREE.Vector3, dir: THREE.Vector3) {
    this.spawn(p, {
      count: 4,
      size: [0.08, 0.62],
      life: [0.7, 1.5],
      spread: 0.05,
      rise: 0.42,
      speed: 0.3,
      drift: dir.clone().multiplyScalar(1.5),
      tint: 0.55,
    });
  }

  /** dust kicked up by an impact, biased along the surface normal */
  spawnImpact(p: THREE.Vector3, normal: THREE.Vector3) {
    this.spawn(p, {
      count: 5,
      size: [0.1, 0.55],
      life: [0.55, 1.15],
      spread: 0.09,
      rise: 0.55,
      speed: 1.1,
      drift: normal.clone().multiplyScalar(1.1),
      tint: 0.18,
    });
  }

  update(dt: number, wind: THREE.Vector2, projScale: number, alpha: number) {
    const { pos, vel, life, maxLife, from, to } = this;
    for (let i = 0; i < this.cap; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      const i3 = i * 3;
      const t = 1 - Math.max(0, life[i]) / maxLife[i];
      // buoyancy first, then the wind takes over as the puff thins out
      vel[i3 + 1] += (1.1 - vel[i3 + 1] * 1.4) * dt;
      vel[i3] += (wind.x * 1.9 - vel[i3]) * dt * 1.5;
      vel[i3 + 2] += (wind.y * 1.9 - vel[i3 + 2]) * dt * 1.5;
      // gentle turbulence so a column never rises in a straight line
      const ph = i * 1.7;
      vel[i3] += Math.sin(ph + life[i] * 4.1) * dt * 0.45;
      vel[i3 + 2] += Math.cos(ph * 1.3 + life[i] * 3.3) * dt * 0.45;

      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      // never sink through the ground
      if (pos[i3 + 1] < 0.04) {
        pos[i3 + 1] = 0.04;
        vel[i3 + 1] = Math.abs(vel[i3 + 1]) * 0.25;
      }
      this.aSize[i] = from[i] + (to[i] - from[i]) * Math.min(1, t * 1.35);
      // normalised lifetime: the shader's fade curve is expressed in 0..1 so
      // long lived explosion smoke and short muzzle puffs fade identically
      this.aLife[i] = Math.max(0, life[i]) / maxLife[i];
      if (life[i] <= 0) {
        pos[i3 + 1] = -1000;
        this.aLife[i] = 0;
      }
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aLife as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aTint as THREE.BufferAttribute).needsUpdate = true;
    this.mat.uniforms.uProjScale.value = projScale;
    this.mat.uniforms.uAlpha.value = alpha;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
