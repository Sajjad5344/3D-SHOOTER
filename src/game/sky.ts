/**
 * Sky + image based lighting.
 *
 * Two things live here:
 *
 * 1. A procedural equirectangular canvas (`skyTex`) that is filtered through
 *    `PMREMGenerator` into the environment map — that is what gives the PBR
 *    materials their reflections, and it stays cheap (built once).
 * 2. A shader driven sky dome that is the *visible* sky. Being procedural it
 *    can breathe: two layers of fbm clouds drift across it, the sun disc and
 *    its forward-scatter halo sit exactly on `SUN_DIR`, and the atmosphere
 *    module can push haze, zenith and horizon colours around for weather.
 *
 * The dome writes HDR values (the sun disc is > 1) and runs through the same
 * tone mapping / colour space path as everything else via the standard
 * `<tonemapping_fragment>` / `<colorspace_fragment>` includes, so the forward
 * and the post-processed renderer agree.
 */
import * as THREE from "three";
import { skyTex } from "./textures";

/** direction the sun light comes from (matches the painted sun in the sky) */
export const SUN_DIR = new THREE.Vector3(0.47, 0.85, 0.28).normalize();

/**
 * Haze colour sampled from the sky gradient at eye level. The fog uses exactly
 * this value, so distant geometry dissolves into the horizon band instead of
 * ending on a mismatched grey wall.
 */
export const HORIZON = 0xccd3cc;

export interface SkyEnv {
  envMap: THREE.Texture | null;
  dispose: () => void;
}

export function setupSky(scene: THREE.Scene, renderer: THREE.WebGLRenderer, quality = "high"): SkyEnv {
  const tex = skyTex();
  scene.background = new THREE.Color(HORIZON);

  // hazy air that dissolves the far desert into the horizon band. Distances sit
  // just inside the playable radius so the world never visibly ends.
  scene.fog = new THREE.Fog(HORIZON, 52, 210);

  let envMap: THREE.Texture | null = null;
  if (quality !== "low") {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      envMap = pmrem.fromEquirectangular(tex).texture;
      pmrem.dispose();
      scene.environment = envMap;
      scene.environmentIntensity = quality === "ultra" ? 0.95 : 0.85;
    } catch {
      /* IBL unavailable: lights alone still work */
    }
  }
  return {
    envMap,
    dispose: () => {
      envMap?.dispose();
    },
  };
}

/* ------------------------------------------------------------------ *
 * visible sky dome
 * ------------------------------------------------------------------ */

/** everything the atmosphere module can dial in per frame */
export interface SkyLook {
  /** dust loading 0..1 — thickens the horizon, dims and warms the sun */
  haze: number;
  /** cloud coverage 0..1 */
  cloud: number;
  /** sun brightness multiplier (HDR, >1 blooms) */
  sunI: number;
  /** 1 = full cloud detail, 0 = single layer (low preset) */
  detail: number;
  zenith: THREE.Color;
  horizon: THREE.Color;
  ground: THREE.Color;
  sunColor: THREE.Color;
}

const DOME_RADIUS = 320;

const SKY_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec3 vWorld;
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunColor;
uniform float uSunI;
uniform float uHaze;
uniform float uCloud;
uniform float uDetail;
uniform float uTime;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}

void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  float h = dir.y;

  // vertical gradient: the horizon band is compressed, exactly like a real
  // atmosphere, so the sky reads as deep space overhead and thick air at eye level
  vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.58));
  col = mix(col, uGround, smoothstep(0.0, -0.12, h));

  float sd = dot(dir, uSunDir);
  float sdC = max(sd, 0.0);
  // Mie forward scatter: a broad warm halo, wider and stronger in dust
  col += uSunColor * pow(sdC, 7.0) * (0.16 + 0.55 * uHaze) * uSunI;
  col += uSunColor * pow(sdC, 64.0) * 0.5 * uSunI;
  // the disc itself is HDR so bloom picks it up
  col += uSunColor * smoothstep(0.99955, 0.99988, sd) * 22.0 * uSunI;

  // two drifting cloud sheets stacked as fbm, brightest toward the sun.
  // uDetail drops the second sheet on the low preset (it is the expensive half)
  if (h > -0.02 && uCloud > 0.002) {
    vec2 p = dir.xz / max(abs(h) + 0.14, 0.02);
    float c1 = fbm(p * 0.30 + vec2(uTime * 0.0052, uTime * 0.0021));
    float cov = c1;
    if (uDetail > 0.5) {
      float c2 = fbm(p * 0.62 - vec2(uTime * 0.0090, -uTime * 0.0034) + 7.31);
      cov = mix(c1, c2, 0.42);
    }
    float c = smoothstep(1.0 - uCloud, 1.0 - uCloud + 0.26, cov);
    c *= smoothstep(-0.01, 0.15, h);
    float lit = pow(sdC * 0.5 + 0.5, 2.2);
    vec3 cloudCol = mix(vec3(0.52, 0.55, 0.62), vec3(1.06, 1.02, 0.95), lit);
    cloudCol = mix(cloudCol, uSunColor * 1.05, pow(sdC, 12.0) * 0.85);
    col = mix(col, cloudCol * mix(1.0, 0.74, uHaze), c * 0.88);
  }

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface SkyDome {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  /** follows the camera and uploads the current atmosphere */
  update: (time: number, look: SkyLook, camera: THREE.Camera) => void;
  dispose: () => void;
}

export function makeSkyDome(): SkyDome {
  const material = new THREE.ShaderMaterial({
    name: "SkyDome",
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
      uZenith: { value: new THREE.Color(0x2a63a8) },
      uHorizon: { value: new THREE.Color(HORIZON) },
      uGround: { value: new THREE.Color(0xb9a179) },
      uSunColor: { value: new THREE.Color(0xfff1d6) },
      uSunI: { value: 1 },
      uHaze: { value: 0.25 },
      uCloud: { value: 0.32 },
      uDetail: { value: 1 },
      uTime: { value: 0 },
    },
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS, 32, 20), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.matrixAutoUpdate = true;

  const u = material.uniforms;
  return {
    mesh,
    material,
    update: (time, look, camera) => {
      u.uTime.value = time;
      u.uSunI.value = look.sunI;
      u.uHaze.value = look.haze;
      u.uCloud.value = look.cloud;
      u.uDetail.value = look.detail;
      (u.uZenith.value as THREE.Color).copy(look.zenith);
      (u.uHorizon.value as THREE.Color).copy(look.horizon);
      (u.uGround.value as THREE.Color).copy(look.ground);
      (u.uSunColor.value as THREE.Color).copy(look.sunColor);
      mesh.position.copy(camera.position);
    },
    dispose: () => {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
