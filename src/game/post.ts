/**
 * HDR post-processing pipeline.
 *
 * The scene is rendered once into a half-float render target that carries a
 * depth texture (world first, then the first person view model with a cleared
 * depth buffer, exactly like the direct path). From there:
 *
 *   scene → SSAO (half res, depth derived normals) → SSR (ultra) → bloom →
 *   ACES tone map + sRGB → SMAA/FXAA → canvas
 *
 * Everything here is built from three.js' own addons plus a few small custom
 * shaders; no extra dependencies. If any of it fails on the current driver the
 * class reports it and the engine falls back to the plain forward renderer.
 */
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { Pass, FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";
import { FXAAPass } from "three/addons/postprocessing/FXAAPass.js";

import { FX_PRESETS, type FxSettings, type Quality } from "./settings";

export type { Quality } from "./settings";

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** shared depth reconstruction */
const DEPTH_UTILS = /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 uProj;
uniform mat4 uProjInv;

vec3 viewPos(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  vec4 clip = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vec4 v = uProjInv * clip;
  return v.xyz / v.w;
}

vec3 viewNormal(vec2 uv, vec2 texel) {
  vec3 p = viewPos(uv);
  vec3 px = viewPos(uv + vec2(texel.x, 0.0));
  vec3 py = viewPos(uv + vec2(0.0, texel.y));
  vec3 n = normalize(cross(px - p, py - p));
  if (dot(n, p) > 0.0) n = -n;
  return n;
}
`;

/* ------------------------------------------------------------------ *
 * SSAO
 * ------------------------------------------------------------------ */

const AO_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
${DEPTH_UTILS}
uniform vec2 uTexel;
uniform float uRadius;
uniform float uBias;
uniform float uIntensity;
uniform vec3 uKernel[16];

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  float d = texture2D(tDepth, vUv).x;
  if (d >= 0.99999) { gl_FragColor = vec4(1.0); return; }
  vec3 p = viewPos(vUv);
  // the view model is drawn 0.2-0.9 m away with its own camera: leave it alone
  if (-p.z < 1.1) { gl_FragColor = vec4(1.0); return; }

  vec3 n = viewNormal(vUv, uTexel);
  float a = hash12(vUv * 1024.0) * 6.2831853;
  float ca = cos(a);
  float sa = sin(a);
  vec3 up = abs(n.z) < 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 t = normalize(cross(up, n));
  vec3 b = cross(n, t);
  mat3 tbn = mat3(t * ca + b * sa, b * ca - t * sa, n);

  float occ = 0.0;
  for (int i = 0; i < 16; i++) {
    vec3 s = p + tbn * uKernel[i] * uRadius;
    vec4 off = uProj * vec4(s, 1.0);
    if (off.w <= 0.0) continue;
    vec3 ndc = off.xyz / off.w;
    vec2 suv = ndc.xy * 0.5 + 0.5;
    if (suv.x < 0.002 || suv.x > 0.998 || suv.y < 0.002 || suv.y > 0.998) continue;
    float sd = viewPos(suv).z;
    float diff = sd - s.z;
    float rc = smoothstep(0.0, 1.0, uRadius / max(abs(diff), 0.0001));
    occ += (diff > uBias ? 1.0 : 0.0) * rc;
  }
  float ao = 1.0 - clamp(occ * (1.0 / 16.0) * uIntensity, 0.0, 1.0);
  gl_FragColor = vec4(ao, ao, ao, 1.0);
}
`;

const AO_BLUR_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tAO;
uniform sampler2D tDepth;
uniform vec2 uTexel;

void main() {
  float d0 = texture2D(tDepth, vUv).x;
  float sum = 0.0;
  float wsum = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 uv = vUv + vec2(float(x), float(y)) * uTexel;
      float dd = texture2D(tDepth, uv).x;
      float w = exp(-abs(dd - d0) * 320.0) * ((x == 0 && y == 0) ? 2.5 : 1.0);
      sum += texture2D(tAO, uv).x * w;
      wsum += w;
    }
  }
  float ao = wsum > 0.0001 ? sum / wsum : 1.0;
  gl_FragColor = vec4(ao, ao, ao, 1.0);
}
`;

/**
 * Scene composite: ambient occlusion, then the aerial perspective term.
 *
 * The haze is reconstructed in world space from the depth buffer, so it obeys a
 * real exponential height falloff — thicker in the basin, thin up high — and it
 * scatters warm toward the sun. That single term is what gives distance its
 * depth: the far mesas sink into the same air the near props stand in.
 */
const COMPOSITE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
${DEPTH_UTILS}
uniform sampler2D tScene;
uniform sampler2D tAO;
uniform float uAOStrength;
uniform mat4 uCamWorld;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform vec3 uSunHaze;
uniform float uAir;
uniform float uAirNear;
uniform float uAirFar;
uniform float uHeightFalloff;

void main() {
  vec3 c = texture2D(tScene, vUv).rgb;

  if (uAOStrength > 0.001) {
    float ao = texture2D(tAO, vUv).x;
    c *= mix(1.0, ao, uAOStrength);
  }

  float d = texture2D(tDepth, vUv).x;
  if (d < 0.99999) {
    vec3 vp = viewPos(vUv);
    float dist = length(vp);
    vec3 wpos = (uCamWorld * vec4(vp, 1.0)).xyz;
    float dens = exp(-max(wpos.y, 0.0) * uHeightFalloff);
    float amt = smoothstep(uAirNear, uAirFar, dist) * mix(0.4, 1.0, dens) * uAir;
    float sunAmt = pow(max(dot(normalize(wpos - uCamPos), uSunDir), 0.0), 4.0);
    c = mix(c, mix(uFogColor, uSunHaze, sunAmt), clamp(amt, 0.0, 0.72));
  }

  gl_FragColor = vec4(c, 1.0);
}
`;

/* ------------------------------------------------------------------ *
 * god rays — light shafts through the palms and the wall
 * ------------------------------------------------------------------ */

const RAY_MASK_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform vec2 uSunUV;
uniform vec2 uAspect;
uniform float uThreshold;

void main() {
  vec3 c = texture2D(tScene, vUv).rgb;
  float d = texture2D(tDepth, vUv).x;
  float sky = step(0.9995, d);
  float lum = max(max(c.r, c.g), c.b);
  float m = sky * smoothstep(uThreshold, uThreshold * 1.9, lum);
  // only the air around the sun scatters, not the whole dome
  float radial = 1.0 - smoothstep(0.22, 0.95, length((vUv - uSunUV) * uAspect));
  gl_FragColor = vec4(c * m * radial, 1.0);
}
`;

const RAY_BLUR_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tSrc;
uniform vec2 uSunUV;
uniform vec2 uAspect;
uniform float uStep;
uniform float uDecay;

void main() {
  vec2 delta = (vUv - uSunUV) * uAspect * uStep;
  vec2 uv = vUv;
  vec3 sum = vec3(0.0);
  float w = 1.0;
  float tot = 0.0;
  for (int i = 0; i < 12; i++) {
    sum += texture2D(tSrc, uv).rgb * w;
    tot += w;
    uv -= delta;
    w *= uDecay;
  }
  gl_FragColor = vec4(sum / max(tot, 0.0001), 1.0);
}
`;

const RAY_COMPOSE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform sampler2D tRays;
uniform float uStrength;

void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  vec3 rays = texture2D(tRays, vUv).rgb;
  // conservative gain: the shafts are HDR, and they are also fed to the bloom
  // pass downstream, so a raw add would blow out the frame
  gl_FragColor = vec4(c + rays * uStrength * 0.55, 1.0);
}
`;

/**
 * Final display-referred grade: a soft S-curve, a warm/cool split between
 * highlights and shadows and a gentle vignette. Runs after tone mapping so it
 * behaves like a colourist's pass rather than an exposure change.
 */
const GRADE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uVignette;
uniform float uContrast;
uniform float uSat;
uniform vec3 uTint;
uniform float uGradeAmount; // 0 = colour grade off (lens / grain still work)
uniform float uCA;        // chromatic aberration in uv units
uniform float uGrain;
uniform float uTime;
uniform float uImpact;    // 0..1 damage / hit feedback
uniform float uFlash;     // 0..1 muzzle flash feedback

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 dir = vUv - 0.5;
  float r2 = dot(dir, dir);

  // lens: lateral chromatic aberration grows toward the edges and spikes on
  // damage, exactly where a real lens is worst
  float ca = uCA * (1.0 + uImpact * 3.0);
  vec3 c;
  c.r = texture2D(tDiffuse, vUv - dir * r2 * ca * 4.0).r;
  c.g = texture2D(tDiffuse, vUv).g;
  c.b = texture2D(tDiffuse, vUv + dir * r2 * ca * 4.0).b;

  // muzzle flash warms and lifts the whole frame for a few milliseconds
  c *= 1.0 + uFlash * 0.16;
  c += uFlash * vec3(0.05, 0.035, 0.012);

  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  if (uGradeAmount > 0.001) {
    // split tone: cool shadows, warm highlights
    c *= mix(vec3(0.96, 0.99, 1.05), vec3(1.04, 1.005, 0.955), clamp(luma, 0.0, 1.0));
    // weather grade: saturation and a tint that follows the dust loading
    c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, uSat) * uTint;
  }
  // damage: push the frame toward a hot red wash
  if (uImpact > 0.001) {
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(c, vec3(l) * vec3(1.35, 0.42, 0.36), uImpact * 0.42);
  }
  // soft contrast curve, no clipping
  c = mix(c, smoothstep(0.0, 1.0, c), uContrast);

  // vignette, measured from the frame centre; tightens when hit
  vec2 vd = dir * vec2(1.0, 0.82);
  float vig = uVignette + uImpact * 0.3;
  float v = 1.0 - vig * smoothstep(0.08, 0.52, length(vd));
  c *= v;

  // film grain, stronger in the shadows so highlights stay clean
  if (uGrain > 0.001) {
    float n = hash12(floor(vUv * uResolution) + fract(uTime) * 977.0) - 0.5;
    c += n * uGrain * 0.13 * (1.0 - clamp(dot(c, vec3(0.28)), 0.0, 1.0) * 0.7);
  }

  // ordered-ish dither kills gradient banding in the sky and the haze
  c += (hash12(vUv * uResolution + 0.37) - 0.5) * (1.0 / 255.0);

  gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
}
`;

/* ------------------------------------------------------------------ *
 * camera motion blur — reproject every pixel with last frame's view matrix
 * ------------------------------------------------------------------ */

const MOTION_BLUR_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
${DEPTH_UTILS}
uniform sampler2D tDiffuse;
uniform mat4 uPrevViewProj;
uniform mat4 uCamWorld;
uniform vec3 uCamPos;
uniform vec2 uVelScale;
uniform float uStrength;
uniform float uMaxLen;

void main() {
  vec4 base = texture2D(tDiffuse, vUv);
  float d = texture2D(tDepth, vUv).x;

  vec3 world;
  if (d >= 0.99999) {
    // sky: treat the pixel as a point at infinity along its view ray, so the
    // smear follows camera rotation instead of exploding through the far plane
    vec4 clip = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec4 v = uProjInv * clip;
    vec3 dir = normalize(mat3(uCamWorld) * normalize(v.xyz / v.w));
    world = uCamPos + dir * 900.0;
  } else {
    world = (uCamWorld * vec4(viewPos(vUv), 1.0)).xyz;
  }

  vec4 pc = uPrevViewProj * vec4(world, 1.0);
  if (pc.w <= 0.0) { gl_FragColor = base; return; }
  vec2 prevUV = pc.xy / pc.w * 0.5 + 0.5;

  vec2 vel = (vUv - prevUV) * uVelScale;
  float len = length(vel);
  if (len < 0.00035) { gl_FragColor = base; return; }
  // clamp the smear so a whip turn or a respawn never smears the whole frame
  vel *= min(1.0, uMaxLen / len) * uStrength;

  vec3 sum = base.rgb;
  float wsum = 1.0;
  for (int i = 1; i < 9; i++) {
    float t = float(i) / 8.0;
    vec2 uv = vUv - vel * t;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float sd = texture2D(tDepth, uv).x;
    // reject taps across a silhouette so nothing ghosts through geometry
    float w = 1.0;
    if (d < 0.99999 && sd < 0.99999) w = smoothstep(0.72, 0.98, min(d, sd) / max(d, sd));
    sum += texture2D(tDiffuse, uv).rgb * w;
    wsum += w;
  }
  gl_FragColor = vec4(sum / wsum, 1.0);
}
`;

/* ------------------------------------------------------------------ *
 * depth of field — thin lens approximation, background biased so the
 * crosshair, the weapon and nearby enemies always stay readable
 * ------------------------------------------------------------------ */

const DOF_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
${DEPTH_UTILS}
uniform sampler2D tDiffuse;
uniform float uFocus;     // metres
uniform float uAperture;  // 0..1
uniform vec2 uMaxBlur;    // uv radius at full circle of confusion

float coc(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  if (d >= 0.99999) return 1.0;
  float dist = -viewPos(uv).z;
  // Background only, with a long falloff: the first ~40 m past the focus plane
  // stay essentially sharp, so the blur reads as depth in the far field and
  // never softens an enemy the player is actually shooting at.
  float c = clamp((dist - uFocus) / (uFocus * 0.55 + 55.0), 0.0, 1.0);
  return c * c * uAperture;
}

void main() {
  vec3 col = texture2D(tDiffuse, vUv).rgb;
  float c0 = coc(vUv);
  if (c0 < 0.002) { gl_FragColor = vec4(col, 1.0); return; }

  vec3 sum = col;
  float wsum = 1.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.39996;
    float r = sqrt((float(i) + 0.5) / 12.0);
    vec2 off = vec2(cos(a), sin(a)) * r * uMaxBlur * c0;
    vec2 uv = vUv + off;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) continue;
    // a tap only contributes if it is out of focus too: sharp foreground is
    // never dragged into the blur
    float w = coc(uv) * c0;
    sum += texture2D(tDiffuse, uv).rgb * w;
    wsum += w;
  }
  gl_FragColor = vec4(sum / wsum, 1.0);
}
`;

/* ------------------------------------------------------------------ *
 * screen space reflections (grazing angle only, so it reads as a wet sheen)
 * ------------------------------------------------------------------ */

const SSR_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
${DEPTH_UTILS}
uniform sampler2D tDiffuse;
uniform vec2 uTexel;
uniform float uIntensity;
uniform float uMaxDist;
uniform float uThickness;

void main() {
  vec4 base = texture2D(tDiffuse, vUv);
  float d = texture2D(tDepth, vUv).x;
  if (d >= 0.99999) { gl_FragColor = base; return; }
  vec3 p = viewPos(vUv);
  if (-p.z < 2.0) { gl_FragColor = base; return; }

  vec3 n = viewNormal(vUv, uTexel);
  vec3 viewDir = normalize(p);
  float fres = pow(1.0 - clamp(dot(n, -viewDir), 0.0, 1.0), 4.0);
  if (fres < 0.04) { gl_FragColor = base; return; }

  vec3 r = reflect(viewDir, n);
  if (r.z > -0.05) { gl_FragColor = base; return; }

  float stepLen = uMaxDist / 18.0;
  vec3 pos = p + n * 0.08;
  vec3 hit = vec3(0.0);
  float found = 0.0;
  for (int i = 0; i < 18; i++) {
    pos += r * stepLen;
    if (pos.z > 0.0) break;
    vec4 off = uProj * vec4(pos, 1.0);
    if (off.w <= 0.0) break;
    vec3 ndc = off.xyz / off.w;
    vec2 suv = ndc.xy * 0.5 + 0.5;
    if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) break;
    float sd = viewPos(suv).z;
    float diff = pos.z - sd;
    if (diff < 0.0 && diff > -uThickness) {
      hit = texture2D(tDiffuse, suv).rgb;
      found = 1.0;
      break;
    }
  }
  float k = found * fres * uIntensity;
  gl_FragColor = vec4(mix(base.rgb, hit, clamp(k, 0.0, 1.0)), 1.0);
}
`;

function quadMaterial(frag: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    vertexShader: QUAD_VERT,
    fragmentShader: frag,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
  });
}

/**
 * Full screen pass that owns its own material.
 *
 * Written by hand instead of reusing `ShaderPass` because (a) `ShaderPass`
 * clones its uniforms — which silently turns render-target textures into
 * `null` and depth textures into empty shells — and (b) several of these passes
 * have to read a fixed texture instead of the composer's ping-pong buffer.
 * When `target` is given the pass renders outside the composer chain, which is
 * how the AO buffer is produced at half resolution.
 */
class QuadPass extends Pass {
  private quad: FullScreenQuad;
  private target: THREE.WebGLRenderTarget | null;
  constructor(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null = null) {
    super();
    this.material = material;
    this.target = target;
    this.needsSwap = target === null;
    this.quad = new FullScreenQuad(material);
  }
  material: THREE.ShaderMaterial;
  render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ) {
    const u = this.material.uniforms;
    // only passes that declare tDiffuse want the composer buffer; the others
    // sample their own scene / AO textures and must not be rebound
    if (u.tDiffuse !== undefined) u.tDiffuse.value = readBuffer.texture;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(this.target ?? writeBuffer);
      if (this.target) renderer.clear();
    }
    this.quad.render(renderer);
  }
  /** render straight into the pass' own target (outside the composer chain) */
  renderToTarget(renderer: THREE.WebGLRenderer) {
    if (!this.target) return;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    this.quad.render(renderer);
    renderer.setRenderTarget(null);
  }
  dispose() {
    this.quad.dispose();
    this.material.dispose();
  }
}

export interface PostLook {
  fogColor: THREE.Color;
  sunHaze: THREE.Color;
  sunDir: THREE.Vector3;
  air: number;
  airNear?: number;
  airFar?: number;
  heightFalloff?: number;
  ray: number;
  sat: number;
  tint: THREE.Color;
  vignette: number;
  contrast: number;
}

const SUN_WORK = new THREE.Vector3();
const PREV_TMP = new THREE.Matrix4();

export interface PostOptions {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  vmScene: THREE.Scene;
  vmCamera: THREE.PerspectiveCamera;
  quality: Quality;
  width: number;
  height: number;
}

export class Post {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private vmScene: THREE.Scene;
  private vmCamera: THREE.PerspectiveCamera;

  private rt!: THREE.WebGLRenderTarget;
  private depth!: THREE.DepthTexture;
  private composer: EffectComposer;
  private aoTarget!: THREE.WebGLRenderTarget;
  private aoBlurTarget!: THREE.WebGLRenderTarget;
  private aoPass!: QuadPass;
  private aoBlurPass!: QuadPass;
  private applyPass!: QuadPass;
  private ssrPass!: QuadPass;
  private rayMaskPass!: QuadPass;
  private rayBlurPass!: QuadPass;
  private rayBlurPass2!: QuadPass;
  private rayCompose!: QuadPass;
  private rayA!: THREE.WebGLRenderTarget;
  private rayB!: THREE.WebGLRenderTarget;
  private rayMask!: THREE.WebGLRenderTarget;
  private bloom!: UnrealBloomPass;
  private dofPass!: QuadPass;
  private motionBlurPass!: QuadPass;
  private gradePass!: QuadPass;
  private output!: OutputPass;
  private aa: Pass | null = null;
  private width: number;
  private height: number;
  private dw = 2;
  private dh = 2;
  private hdr: boolean;
  quality: Quality;
  /** set when the pipeline could not be set up or blew up at runtime */
  failed = false;
  /** current god ray strength (0 when the sun is off screen) */
  private rayStrength = 0;
  /** live effect toggles (quality preset, then player overrides) */
  private fx: FxSettings = { ...FX_PRESETS.high };
  /** damage / muzzle flash feedback, fed by the engine each frame */
  private feedback = { flash: 0, impact: 0 };
  private focus = 30;
  private prevViewProj = new THREE.Matrix4();
  private prevCamPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  private hasPrev = false;
  private elapsed = 0;

  constructor(o: PostOptions) {
    this.renderer = o.renderer;
    this.scene = o.scene;
    this.camera = o.camera;
    this.vmScene = o.vmScene;
    this.vmCamera = o.vmCamera;
    this.quality = o.quality;
    this.width = Math.max(2, o.width);
    this.height = Math.max(2, o.height);

    const ext = this.renderer.extensions;
    this.hdr = ext.has("EXT_color_buffer_float") || ext.has("EXT_color_buffer_half_float");
    const type = this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;

    const pr = this.renderer.getPixelRatio();
    const dw = Math.max(2, Math.round(this.width * pr));
    const dh = Math.max(2, Math.round(this.height * pr));
    this.dw = dw;
    this.dh = dh;
    // MSAA on the scene target: memory scales with samples, so trim it back on
    // very large framebuffers where SMAA alone already does a good job
    const mp = (dw * dh) / 1e6;
    const samples = o.quality === "medium" ? 0 : mp <= 2.2 ? 4 : mp <= 4.6 ? 2 : 0;

    this.depth = new THREE.DepthTexture(dw, dh, THREE.UnsignedIntType);
    this.depth.format = THREE.DepthFormat;
    this.depth.minFilter = THREE.NearestFilter;
    this.depth.magFilter = THREE.NearestFilter;
    this.rt = new THREE.WebGLRenderTarget(dw, dh, {
      type,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
      // hardware AA on the scene target: geometry edges stay clean even
      // before the post AA pass, which then only has to fix shading aliasing
      samples,
    });
    this.rt.depthTexture = this.depth;
    this.rt.texture.name = "scene.hdr";

    this.composer = new EffectComposer(this.renderer);
    this.composer.setSize(this.width, this.height);

    // ---- ambient occlusion at half resolution
    const aoW = Math.max(2, Math.floor(dw / 2));
    const aoH = Math.max(2, Math.floor(dh / 2));
    this.aoTarget = new THREE.WebGLRenderTarget(aoW, aoH, {
      type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
    });
    this.aoBlurTarget = this.aoTarget.clone();

    const kernel: THREE.Vector3[] = [];
    let seed = 1337;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 16; i++) {
      const v = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 0.9 + 0.1).normalize();
      kernel.push(v.multiplyScalar(0.22 + 0.78 * Math.pow(i / 16, 2)));
    }

    const aoUniforms = {
      tDepth: { value: this.depth },
      uProj: { value: this.camera.projectionMatrix },
      uProjInv: { value: new THREE.Matrix4() },
      uTexel: { value: new THREE.Vector2(1 / dw, 1 / dh) },
      uRadius: { value: 0.62 },
      uBias: { value: 0.02 },
      uIntensity: { value: 1.15 },
      uKernel: { value: kernel },
    };
    this.aoPass = new QuadPass(quadMaterial(AO_FRAG, aoUniforms), this.aoTarget);

    const blurUniforms = {
      tAO: { value: this.aoTarget.texture },
      tDepth: { value: this.depth },
      uTexel: { value: new THREE.Vector2(1 / aoW, 1 / aoH) },
    };
    this.aoBlurPass = new QuadPass(quadMaterial(AO_BLUR_FRAG, blurUniforms), this.aoBlurTarget);

    // ---- composite AO + aerial perspective back over the HDR scene
    this.applyPass = new QuadPass(
      quadMaterial(COMPOSITE_FRAG, {
        tDepth: { value: this.depth },
        tScene: { value: this.rt.texture },
        tAO: { value: this.aoBlurTarget.texture },
        uAOStrength: { value: 0.85 },
        uProj: { value: this.camera.projectionMatrix.clone() },
        uProjInv: { value: new THREE.Matrix4() },
        uCamWorld: { value: this.camera.matrixWorld.clone() },
        uCamPos: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uFogColor: { value: new THREE.Color(0xccd3cc) },
        uSunHaze: { value: new THREE.Color(0xffe9c4) },
        uAir: { value: 0.4 },
        uAirNear: { value: 26 },
        uAirFar: { value: 190 },
        uHeightFalloff: { value: 0.045 },
      }),
    );

    // ---- god rays: mask the sun, streak it radially, add it back
    const rayW = Math.max(2, Math.floor(dw / 4));
    const rayH = Math.max(2, Math.floor(dh / 4));
    const rayOpts = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    } as const;
    this.rayMask = new THREE.WebGLRenderTarget(rayW, rayH, rayOpts);
    this.rayA = new THREE.WebGLRenderTarget(rayW, rayH, rayOpts);
    this.rayB = new THREE.WebGLRenderTarget(rayW, rayH, rayOpts);
    this.rayMaskPass = new QuadPass(
      quadMaterial(RAY_MASK_FRAG, {
        tScene: { value: this.rt.texture },
        tDepth: { value: this.depth },
        uSunUV: { value: new THREE.Vector2(0.5, 0.5) },
        uAspect: { value: new THREE.Vector2(dw / dh, 1) },
        uThreshold: { value: 1.6 },
      }),
      this.rayMask,
    );
    const rayBlurUniforms = (src: THREE.Texture) => ({
      tSrc: { value: src },
      uSunUV: { value: new THREE.Vector2(0.5, 0.5) },
      uAspect: { value: new THREE.Vector2(dw / dh, 1) },
      uStep: { value: 0.11 },
      uDecay: { value: 0.955 },
    });
    this.rayBlurPass = new QuadPass(quadMaterial(RAY_BLUR_FRAG, rayBlurUniforms(this.rayMask.texture)), this.rayA);
    this.rayBlurPass2 = new QuadPass(quadMaterial(RAY_BLUR_FRAG, rayBlurUniforms(this.rayA.texture)), this.rayB);
    this.rayCompose = new QuadPass(
      quadMaterial(RAY_COMPOSE_FRAG, {
        tDiffuse: { value: null },
        tRays: { value: this.rayB.texture },
        uStrength: { value: 0 },
      }),
    );

    // ---- ssr
    this.ssrPass = new QuadPass(
      quadMaterial(SSR_FRAG, {
        tDiffuse: { value: null },
        tDepth: { value: this.depth },
        uProj: { value: this.camera.projectionMatrix.clone() },
        uProjInv: { value: new THREE.Matrix4() },
        uTexel: { value: new THREE.Vector2(1 / dw, 1 / dh) },
        uIntensity: { value: 0.5 },
        uMaxDist: { value: 18 },
        uThickness: { value: 0.55 },
      }),
    );

    // ---- depth of field (single gather pass, background biased)
    this.dofPass = new QuadPass(
      quadMaterial(DOF_FRAG, {
        tDiffuse: { value: null },
        tDepth: { value: this.depth },
        uProj: { value: this.camera.projectionMatrix.clone() },
        uProjInv: { value: new THREE.Matrix4() },
        uFocus: { value: 30 },
        uAperture: { value: 0.4 },
        uMaxBlur: { value: new THREE.Vector2(4 / dw, 4 / dh) },
      }),
    );

    // ---- camera motion blur, driven by last frame's view-projection
    this.motionBlurPass = new QuadPass(
      quadMaterial(MOTION_BLUR_FRAG, {
        tDiffuse: { value: null },
        tDepth: { value: this.depth },
        uProj: { value: this.camera.projectionMatrix.clone() },
        uProjInv: { value: new THREE.Matrix4() },
        uPrevViewProj: { value: new THREE.Matrix4() },
        uCamWorld: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uVelScale: { value: new THREE.Vector2(1, 1) },
        uStrength: { value: 0.5 },
        uMaxLen: { value: 0.028 },
      }),
    );

    this.bloom = new UnrealBloomPass(new THREE.Vector2(dw, dh), 0.42, 0.62, 1.02);
    this.output = new OutputPass();
    this.gradePass = new QuadPass(
      quadMaterial(GRADE_FRAG, {
        tDiffuse: { value: null },
        uResolution: { value: new THREE.Vector2(dw, dh) },
        uVignette: { value: 0.24 },
        uContrast: { value: 0.2 },
        uSat: { value: 1 },
        uTint: { value: new THREE.Color(0xffffff) },
        uGradeAmount: { value: 1 },
        uCA: { value: 0.0022 },
        uGrain: { value: 0.3 },
        uTime: { value: 0 },
        uImpact: { value: 0 },
        uFlash: { value: 0 },
      }),
    );

    this.composer.addPass(this.applyPass);
    this.composer.addPass(this.rayCompose);
    this.composer.addPass(this.ssrPass);
    this.composer.addPass(this.dofPass);
    this.composer.addPass(this.motionBlurPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.output);
    this.composer.addPass(this.gradePass);

    this.setQuality(o.quality);
  }

  /**
   * Configure the chain for a quality tier. Returns false when the tier wants
   * no post processing at all.
   */
  setQuality(q: Quality) {
    this.quality = q;
    // a new tier resets the individual toggles to that tier's preset; the
    // player can then override any of them through updateFx()
    this.fx = { ...FX_PRESETS[q] };
    const composited = q !== "low";
    (this.gradePass.material.uniforms.uVignette.value as number) = q === "ultra" ? 0.26 : 0.22;
    this.bloom.strength = q === "ultra" ? 0.5 : q === "high" ? 0.42 : 0.3;
    this.bloom.threshold = q === "ultra" ? 0.96 : 1.02;
    this.bloom.radius = q === "ultra" ? 0.72 : 0.6;
    this.output.enabled = composited;
    this.applyFx();

    // anti aliasing: SMAA where the budget allows, cheap FXAA on medium
    if (this.aa) {
      this.composer.removePass(this.aa);
      (this.aa as unknown as { dispose?: () => void }).dispose?.();
      this.aa = null;
    }
    if (q === "high" || q === "ultra") {
      this.aa = new SMAAPass();
      this.composer.addPass(this.aa);
    } else if (q === "medium") {
      this.aa = new FXAAPass();
      this.composer.addPass(this.aa);
    }
    return composited;
  }

  /** apply the current effect toggles (called on tier change and by the UI) */
  updateFx(fx: FxSettings) {
    this.fx = { ...fx };
    this.applyFx();
  }

  private applyFx() {
    const fx = this.fx;
    const composited = this.quality !== "low";
    // SSAO needs its half res buffer, which only exists on the top tiers
    const ao = fx.ssao && (this.quality === "high" || this.quality === "ultra");
    this.aoPass.enabled = ao;
    (this.applyPass.material.uniforms.uAOStrength.value as number) = ao ? 0.85 : 0;
    this.applyPass.enabled = composited;

    this.rayCompose.enabled = composited && fx.rays;
    if (!this.rayCompose.enabled) this.rayStrength = 0;

    this.ssrPass.enabled = composited && fx.ssr;
    this.dofPass.enabled = composited && fx.dof > 0.001;
    this.motionBlurPass.enabled = composited && fx.motionBlur > 0.001;
    this.bloom.enabled = composited && fx.bloom > 0.001;
    this.gradePass.enabled = composited && (fx.grade || fx.lens || fx.grain > 0.001);

    const u = this.gradePass.material.uniforms;
    u.uCA.value = fx.lens ? 0.0024 : 0;
    (u.uGrain.value as number) = fx.grain;
    (u.uContrast.value as number) = fx.grade ? (this.quality === "ultra" ? 0.22 : 0.19) : 0;
    (u.uGradeAmount.value as number) = fx.grade ? 1 : 0;

    // dof radius in pixels -> uv, refreshed here because it depends on amount
    const blurPx = 2 + fx.dof * 6;
    const mb = this.motionBlurPass.material.uniforms;
    (mb.uStrength.value as number) = fx.motionBlur;
    const dof = this.dofPass.material.uniforms;
    (dof.uAperture.value as number) = 0.35 + fx.dof * 0.75;
    (dof.uMaxBlur.value as THREE.Vector2).set(blurPx / this.dw, blurPx / this.dh);
  }

  /** focus distance in metres (and how hard the background falls off) */
  setFocus(distance: number, aperture = 1) {
    this.focus = THREE.MathUtils.clamp(distance, 10, 160);
    const dof = this.dofPass.material.uniforms;
    dof.uFocus.value = this.focus;
    (dof.uAperture.value as number) = (0.35 + this.fx.dof * 0.75) * aperture;
  }

  /** transient screen feedback: muzzle flash lift and damage punch */
  setFeedback(o: { flash?: number; impact?: number }) {
    if (o.flash !== undefined) this.feedback.flash = o.flash;
    if (o.impact !== undefined) this.feedback.impact = o.impact;
  }

  /**
   * Per frame atmosphere feed. Everything the composite, the rays and the grade
   * need, packed into one call so the engine owns the atmosphere model and the
   * pipeline just renders it.
   */
  setLook(l: PostLook) {
    const cu = this.applyPass.material.uniforms;
    (cu.uFogColor.value as THREE.Color).copy(l.fogColor);
    (cu.uSunHaze.value as THREE.Color).copy(l.sunHaze);
    (cu.uSunDir.value as THREE.Vector3).copy(l.sunDir);
    cu.uAir.value = l.air;
    if (l.airNear !== undefined) cu.uAirNear.value = l.airNear;
    if (l.airFar !== undefined) cu.uAirFar.value = l.airFar;
    if (l.heightFalloff !== undefined) cu.uHeightFalloff.value = l.heightFalloff;

    const gu = this.gradePass.material.uniforms;
    (gu.uTint.value as THREE.Color).copy(l.tint);
    gu.uSat.value = l.sat;
    gu.uVignette.value = l.vignette;
    gu.uContrast.value = l.contrast;

    // god rays: project the sun, fade them out as it leaves the frame
    if (!this.rayCompose.enabled) {
      this.rayStrength = 0;
      return;
    }
    this.camera.updateMatrixWorld();
    // sample the sun direction inside the far plane: a point past it would
    // project behind the camera and kill the rays
    SUN_WORK.copy(this.camera.position).addScaledVector(l.sunDir, this.camera.far * 0.35).project(this.camera);
    const behind = SUN_WORK.z > 1;
    const edge = Math.max(Math.abs(SUN_WORK.x), Math.abs(SUN_WORK.y));
    const vis = behind ? 0 : THREE.MathUtils.clamp(1 - (edge - 0.85) / 0.55, 0, 1);
    this.rayStrength = vis * l.ray;
    const sx = SUN_WORK.x * 0.5 + 0.5;
    const sy = SUN_WORK.y * 0.5 + 0.5;
    (this.rayMaskPass.material.uniforms.uSunUV.value as THREE.Vector2).set(sx, sy);
    (this.rayBlurPass.material.uniforms.uSunUV.value as THREE.Vector2).set(sx, sy);
    (this.rayBlurPass2.material.uniforms.uSunUV.value as THREE.Vector2).set(sx, sy);
  }

  setSize(width: number, height: number) {
    this.width = Math.max(2, Math.floor(width));
    this.height = Math.max(2, Math.floor(height));
    // every buffer below lives in device pixels; only the CSS size is passed in
    const pr = this.renderer.getPixelRatio();
    const dw = Math.max(2, Math.round(this.width * pr));
    const dh = Math.max(2, Math.round(this.height * pr));
    this.rt.setSize(dw, dh);
    const aoW = Math.max(2, Math.floor(dw / 2));
    const aoH = Math.max(2, Math.floor(dh / 2));
    this.aoTarget.setSize(aoW, aoH);
    this.aoBlurTarget.setSize(aoW, aoH);
    (this.aoPass.material.uniforms.uTexel.value as THREE.Vector2).set(1 / dw, 1 / dh);
    (this.aoBlurPass.material.uniforms.uTexel.value as THREE.Vector2).set(1 / aoW, 1 / aoH);
    (this.ssrPass.material.uniforms.uTexel.value as THREE.Vector2).set(1 / dw, 1 / dh);
    this.dw = dw;
    this.dh = dh;
    (this.gradePass.material.uniforms.uResolution.value as THREE.Vector2).set(dw, dh);
    (this.motionBlurPass.material.uniforms.uVelScale.value as THREE.Vector2).set(dw / dh, 1);
    const blurPx = 2 + this.fx.dof * 6;
    (this.dofPass.material.uniforms.uMaxBlur.value as THREE.Vector2).set(blurPx / dw, blurPx / dh);
    const rayW = Math.max(2, Math.floor(dw / 4));
    const rayH = Math.max(2, Math.floor(dh / 4));
    this.rayMask.setSize(rayW, rayH);
    this.rayA.setSize(rayW, rayH);
    this.rayB.setSize(rayW, rayH);
    const aspect = new THREE.Vector2(dw / dh, 1);
    for (const pass of [this.rayMaskPass, this.rayBlurPass, this.rayBlurPass2]) {
      (pass.material.uniforms.uAspect.value as THREE.Vector2).copy(aspect);
    }
    // the composer forwards the device size to every pass (bloom mips, SMAA)
    this.composer.setPixelRatio(pr);
    this.composer.setSize(this.width, this.height);
  }

  /** render one frame; returns false if the pipeline failed */
  render(dt: number) {
    if (this.failed) return false;
    try {
      const r = this.renderer;
      // keep the projection matrices used by the AO / SSR shaders in sync
      const pinv = this.camera.projectionMatrixInverse;
      (this.aoPass.material.uniforms.uProjInv.value as THREE.Matrix4).copy(pinv);
      (this.ssrPass.material.uniforms.uProjInv.value as THREE.Matrix4).copy(pinv);
      (this.aoPass.material.uniforms.uProj.value as THREE.Matrix4).copy(this.camera.projectionMatrix);
      (this.ssrPass.material.uniforms.uProj.value as THREE.Matrix4).copy(this.camera.projectionMatrix);

      // the aerial perspective needs the camera basis and world position
      this.camera.updateMatrixWorld();
      const cu = this.applyPass.material.uniforms;
      (cu.uProj.value as THREE.Matrix4).copy(this.camera.projectionMatrix);
      (cu.uCamWorld.value as THREE.Matrix4).copy(this.camera.matrixWorld);
      (cu.uCamPos.value as THREE.Vector3).setFromMatrixPosition(this.camera.matrixWorld);

      r.setRenderTarget(this.rt);
      r.clear();
      r.render(this.scene, this.camera);
      r.clearDepth();
      r.render(this.vmScene, this.vmCamera);
      r.setRenderTarget(null);

      /* ---- depth of field and motion blur uniforms ---- */
      const du = this.dofPass.material.uniforms;
      (du.uProj.value as THREE.Matrix4).copy(this.camera.projectionMatrix);
      (du.uProjInv.value as THREE.Matrix4).copy(this.camera.projectionMatrixInverse);

      const mu = this.motionBlurPass.material.uniforms;
      (mu.uProj.value as THREE.Matrix4).copy(this.camera.projectionMatrix);
      (mu.uProjInv.value as THREE.Matrix4).copy(this.camera.projectionMatrixInverse);
      (mu.uCamWorld.value as THREE.Matrix4).copy(this.camera.matrixWorld);
      (mu.uCamPos.value as THREE.Vector3).setFromMatrixPosition(this.camera.matrixWorld);
      // a respawn or a scene cut teleports the camera: skip that frame's
      // reprojection instead of smearing the whole screen
      const jumped = this.hasPrev && this.prevCamPos.distanceToSquared(this.camera.position) > 6.25;
      // ...and a still camera produces no blur at all, so the whole pass is
      // skipped: standing still and holding an angle costs one pass less
      const rotDelta = 1 - Math.abs(this.prevQuat.dot(this.camera.quaternion));
      const moved = this.hasPrev && !jumped && (rotDelta > 1e-7 || this.prevCamPos.distanceToSquared(this.camera.position) > 1e-6);
      this.motionBlurPass.enabled = this.fx.motionBlur > 0.001 && this.quality !== "low" && moved;
      const prev = this.hasPrev && !jumped
        ? this.prevViewProj
        : PREV_TMP.copy(this.camera.projectionMatrix).multiply(this.camera.matrixWorldInverse);
      (mu.uPrevViewProj.value as THREE.Matrix4).copy(prev);

      /* ---- transient feedback (muzzle flash, damage) ---- */
      const gu = this.gradePass.material.uniforms;
      gu.uTime.value = this.elapsed;
      gu.uImpact.value = this.feedback.impact;
      gu.uFlash.value = this.feedback.flash;
      if (this.bloom.enabled) {
        const base = this.quality === "ultra" ? 0.5 : this.quality === "high" ? 0.42 : 0.3;
        // a short, bounded lift: sustained automatic fire must not wash the frame out
        this.bloom.strength = base * this.fx.bloom * (1 + Math.min(1, this.feedback.flash) * 0.32);
      }

      if (this.aoPass.enabled) {
        this.aoPass.renderToTarget(r);
        (this.aoBlurPass.material.uniforms.tAO.value as THREE.Texture) = this.aoTarget.texture;
        this.aoBlurPass.renderToTarget(r);
      }
      if (this.rayCompose.enabled) {
        // push the current strength every frame: the sun can leave the screen
        // between frames and stale rays must not stick around
        this.rayCompose.material.uniforms.uStrength.value = this.rayStrength;
        if (this.rayStrength > 0.001) {
          this.rayMaskPass.renderToTarget(r);
          this.rayBlurPass.renderToTarget(r);
          this.rayBlurPass2.renderToTarget(r);
        }
      }
      this.composer.render(dt);

      // remember this frame's camera for the next motion blur reprojection
      PREV_TMP.copy(this.camera.projectionMatrix).multiply(this.camera.matrixWorldInverse);
      this.prevViewProj.copy(PREV_TMP);
      this.prevCamPos.copy(this.camera.position);
      this.prevQuat.copy(this.camera.quaternion);
      this.hasPrev = true;
      this.elapsed += dt;
      return true;
    } catch (err) {
      console.warn("post-processing disabled:", err);
      this.failed = true;
      this.renderer.setRenderTarget(null);
      return false;
    }
  }

  dispose() {
    this.composer.dispose();
    this.rt.dispose();
    this.depth.dispose();
    this.aoTarget.dispose();
    this.aoBlurTarget.dispose();
    this.rayMask.dispose();
    this.rayA.dispose();
    this.rayB.dispose();
    this.rayMaskPass.dispose();
    this.rayBlurPass.dispose();
    this.rayBlurPass2.dispose();
    this.rayCompose.dispose();
    this.dofPass.dispose();
    this.motionBlurPass.dispose();
    this.aoPass.dispose();
    this.aoBlurPass.dispose();
    this.bloom.dispose();
    this.gradePass.dispose();
    (this.output as unknown as { dispose?: () => void }).dispose?.();
    (this.aa as unknown as { dispose?: () => void } | null)?.dispose?.();
  }
}

/** feature probe — WebGL2 with float render targets */
export function postSupported(renderer: THREE.WebGLRenderer) {
  try {
    return renderer.capabilities.isWebGL2 !== false;
  } catch {
    return false;
  }
}
