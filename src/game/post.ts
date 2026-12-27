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

export type Quality = "low" | "medium" | "high" | "ultra";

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

/** multiplies the HDR scene by the AO buffer */
const AO_APPLY_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tAO;
uniform float uStrength;

void main() {
  vec3 c = texture2D(tScene, vUv).rgb;
  float ao = texture2D(tAO, vUv).x;
  gl_FragColor = vec4(c * mix(1.0, ao, uStrength), 1.0);
}
`;

const COPY_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
void main() { gl_FragColor = vec4(texture2D(tScene, vUv).rgb, 1.0); }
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
uniform float uVignette;
uniform float uContrast;

void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // split tone: cool shadows, warm highlights
  c *= mix(vec3(0.96, 0.99, 1.05), vec3(1.04, 1.005, 0.955), clamp(luma, 0.0, 1.0));
  // soft contrast curve, no clipping
  c = mix(c, smoothstep(0.0, 1.0, c), uContrast);
  // vignette, measured from the frame diagonal
  vec2 d = (vUv - 0.5) * vec2(1.0, 0.82);
  float v = 1.0 - uVignette * smoothstep(0.08, 0.52, length(d));
  gl_FragColor = vec4(max(c * v, vec3(0.0)), 1.0);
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
  private copyPass!: QuadPass;
  private ssrPass!: QuadPass;
  private bloom!: UnrealBloomPass;
  private gradePass!: QuadPass;
  private output!: OutputPass;
  private aa: Pass | null = null;
  private width: number;
  private height: number;
  private hdr: boolean;
  quality: Quality;
  /** set when the pipeline could not be set up or blew up at runtime */
  failed = false;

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

    // ---- composite the AO back over the HDR scene
    this.applyPass = new QuadPass(
      quadMaterial(AO_APPLY_FRAG, {
        tScene: { value: this.rt.texture },
        tAO: { value: this.aoBlurTarget.texture },
        uStrength: { value: 0.85 },
      }),
    );

    // ---- fall back to a straight copy when AO is off
    this.copyPass = new QuadPass(quadMaterial(COPY_FRAG, { tScene: { value: this.rt.texture } }));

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

    this.bloom = new UnrealBloomPass(new THREE.Vector2(dw, dh), 0.42, 0.62, 1.02);
    this.output = new OutputPass();
    this.gradePass = new QuadPass(
      quadMaterial(GRADE_FRAG, { tDiffuse: { value: null }, uVignette: { value: 0.24 }, uContrast: { value: 0.2 } }),
    );

    this.composer.addPass(this.copyPass);
    this.composer.addPass(this.applyPass);
    this.composer.addPass(this.ssrPass);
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
    const composited = q !== "low";
    const ao = q === "high" || q === "ultra";
    this.applyPass.enabled = ao;
    this.aoPass.enabled = ao;
    this.copyPass.enabled = composited && !ao;
    this.ssrPass.enabled = q === "ultra";
    this.bloom.enabled = composited;
    this.output.enabled = composited;

    this.gradePass.enabled = q === "high" || q === "ultra";
    (this.gradePass.material.uniforms.uVignette.value as number) = q === "ultra" ? 0.26 : 0.22;

    this.bloom.strength = q === "ultra" ? 0.5 : q === "high" ? 0.42 : 0.3;
    this.bloom.threshold = q === "ultra" ? 0.96 : 1.02;
    this.bloom.radius = q === "ultra" ? 0.7 : 0.6;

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

      r.setRenderTarget(this.rt);
      r.clear();
      r.render(this.scene, this.camera);
      r.clearDepth();
      r.render(this.vmScene, this.vmCamera);
      r.setRenderTarget(null);

      if (this.aoPass.enabled) {
        this.aoPass.renderToTarget(r);
        (this.aoBlurPass.material.uniforms.tAO.value as THREE.Texture) = this.aoTarget.texture;
        this.aoBlurPass.renderToTarget(r);
      }
      this.composer.render(dt);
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
