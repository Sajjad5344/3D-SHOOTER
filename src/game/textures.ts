/**
 * Procedural PBR texture library.
 *
 * Every texture in the game is generated once at start-up from layered value
 * noise + hand drawn details, then cached. Each surface produces a real PBR
 * set: sRGB albedo, tangent space normal map (derived from a height field) and
 * a packed roughness/metalness map (r/g = roughness, b = metalness) that is fed
 * to both `roughnessMap` and `metalnessMap` of a MeshStandardMaterial.
 *
 * Keeping this procedural means zero network requests, tiny payload and full
 * artistic control over tiling, contrast and material variety.
 */
import * as THREE from "three";

const TAU = Math.PI * 2;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a || 1e-6));
  return t * t * (3 - 2 * t);
};

/* ------------------------------------------------------------------ *
 * deterministic random + tileable value noise
 * ------------------------------------------------------------------ */

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const quintic = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

export function hash2(x: number, y: number, s = 0) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** tileable value noise; sample uv in [0,1) and it wraps on both axes */
export class Noise {
  private lat = new Map<number, Float32Array>();
  constructor(private seed = 1) {}

  private grid(gx: number, gy: number) {
    const key = gx * 4096 + gy;
    let a = this.lat.get(key);
    if (!a) {
      const r = mulberry32(this.seed * 2654435761 + key * 97);
      a = new Float32Array(gx * gy);
      for (let i = 0; i < a.length; i++) a[i] = r();
      this.lat.set(key, a);
    }
    return a;
  }

  /** one octave, anisotropic (gx cells across u, gy cells across v) */
  value2(u: number, v: number, gx: number, gy = gx): number {
    const L = this.grid(gx, gy);
    const x = u * gx;
    const y = v * gy;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = quintic(x - x0);
    const fy = quintic(y - y0);
    const i0 = ((x0 % gx) + gx) % gx;
    const j0 = ((y0 % gy) + gy) % gy;
    const i1 = (i0 + 1) % gx;
    const j1 = (j0 + 1) % gy;
    const a = L[j0 * gx + i0];
    const b = L[j0 * gx + i1];
    const c = L[j1 * gx + i0];
    const d = L[j1 * gx + i1];
    const ab = a + (b - a) * fx;
    const cd = c + (d - c) * fx;
    return ab + (cd - ab) * fy;
  }

  value(u: number, v: number, g = 16) {
    return this.value2(u, v, g, g);
  }

  fbm(u: number, v: number, oct = 4, base = 4, gain = 0.5) {
    let sum = 0, amp = 1, norm = 0, g = base;
    for (let i = 0; i < oct; i++) {
      sum += this.value(u, v, Math.min(g, 128)) * amp;
      norm += amp;
      amp *= gain;
      g *= 2;
    }
    return sum / norm;
  }

  /** ridged / creased noise, great for cracks and rock */
  ridged(u: number, v: number, oct = 3, base = 4) {
    let sum = 0, amp = 1, norm = 0, g = base;
    for (let i = 0; i < oct; i++) {
      const n = 1 - Math.abs(this.value(u, v, Math.min(g, 128)) * 2 - 1);
      sum += n * n * amp;
      norm += amp;
      amp *= 0.55;
      g *= 2;
    }
    return sum / norm;
  }

  /** sparse speckles: 1 on isolated grains */
  grain(u: number, v: number, g = 96, threshold = 0.78) {
    return smoothstep(threshold, 1, this.value(u, v, g));
  }
}

/* ------------------------------------------------------------------ *
 * canvas / texture plumbing
 * ------------------------------------------------------------------ */

const registry: THREE.Texture[] = [];

/** raise anisotropy on every generated texture (called with renderer caps) */
export function setTextureAnisotropy(n: number) {
  for (const t of registry) {
    t.anisotropy = Math.max(t.anisotropy, n);
    t.needsUpdate = true;
  }
}

function canvasOf(size: number) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  return c;
}

function textureOf(c: HTMLCanvasElement, srgb: boolean) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  registry.push(t);
  return t;
}

export interface PBRMaps {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  /** r/g = roughness, b = metalness */
  rm: THREE.Texture;
}

interface Pix {
  r: number; g: number; b: number;
  rough: number; metal: number;
  h: number;
}
type PixelFn = (u: number, v: number, o: Pix) => void;

function normalCanvas(H: Float32Array, size: number, strength: number) {
  const c = canvasOf(size);
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ym = ((y - 1 + size) % size) * size;
    const yp = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const l = H[y * size + xm];
      const r = H[y * size + xp];
      const up = H[ym + x];
      const dn = H[yp + x];
      // image space -> uv space (canvas is flipped when uploaded)
      let nx = -(r - l) * strength;
      let ny = (dn - up) * strength;
      let nz = 1;
      const len = Math.sqrt(nx * nx + ny * ny + 1) || 1;
      nx /= len; ny /= len; nz = 1 / len;
      const i = (y * size + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * 0.5 + 0.5) * 255;
      d[i + 2] = (nz * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** bake albedo + packed rough/metal + normal from a single per pixel function */
export function bake(size: number, fn: PixelFn, normalStrength = 3): PBRMaps {
  const albedo = canvasOf(size);
  const rm = canvasOf(size);
  const actx = albedo.getContext("2d")!;
  const rctx = rm.getContext("2d")!;
  const aImg = actx.createImageData(size, size);
  const rImg = rctx.createImageData(size, size);
  const H = new Float32Array(size * size);
  const o: Pix = { r: 128, g: 128, b: 128, rough: 1, metal: 0, h: 0.5 };

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      o.r = 128; o.g = 128; o.b = 128; o.rough = 1; o.metal = 0; o.h = 0.5;
      fn((x + 0.5) / size, v, o);
      const i = (y * size + x) * 4;
      aImg.data[i] = o.r < 0 ? 0 : o.r > 255 ? 255 : o.r;
      aImg.data[i + 1] = o.g < 0 ? 0 : o.g > 255 ? 255 : o.g;
      aImg.data[i + 2] = o.b < 0 ? 0 : o.b > 255 ? 255 : o.b;
      aImg.data[i + 3] = 255;
      const rr = clamp01(o.rough) * 255;
      rImg.data[i] = rr;
      rImg.data[i + 1] = rr;
      rImg.data[i + 2] = clamp01(o.metal) * 255;
      rImg.data[i + 3] = 255;
      H[y * size + x] = o.h;
    }
  }
  actx.putImageData(aImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);
  return {
    map: textureOf(albedo, true),
    rm: textureOf(rm, false),
    normalMap: textureOf(normalCanvas(H, size, normalStrength), false),
  };
}

const cache = new Map<string, unknown>();
function cached<T>(key: string, make: () => T): T {
  let v = cache.get(key) as T | undefined;
  if (v === undefined) {
    v = make();
    cache.set(key, v);
  }
  return v;
}

/** soft alpha decal / sprite texture drawn with the 2D api */
function drawn(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void) {
  const c = canvasOf(size);
  const g = c.getContext("2d")!;
  draw(g, size);
  return textureOf(c, true);
}

export function cloneTex(t: THREE.Texture, rx: number, ry = rx) {
  const c = t.clone();
  c.needsUpdate = true;
  c.wrapS = c.wrapT = THREE.RepeatWrapping;
  c.repeat.set(rx, ry);
  return c;
}

/* ------------------------------------------------------------------ *
 * palette helpers
 * ------------------------------------------------------------------ */

function setRGB(o: Pix, r: number, g: number, b: number, k = 1) {
  o.r = r * k; o.g = g * k; o.b = b * k;
}

/* ------------------------------------------------------------------ *
 * ground: dry desert sand with wind ripples
 * ------------------------------------------------------------------ */

const N_SAND = new Noise(11);

export const sandTex = () =>
  cached("sand", () =>
    bake(
      512,
      (u, v, o) => {
        const n = N_SAND;
        const blotch = n.fbm(u, v, 3, 3);
        const coarse = n.value(u, v, 48);
        const grain = n.value2(u, v, 192, 192);
        const wob = n.fbm(u, v, 2, 6) * 4.2;
        const ripple = Math.sin((v * 24 + wob) * Math.PI);
        const cross = Math.sin((u * 8 + n.fbm(u, v, 2, 5) * 2.4) * Math.PI);
        const pebble = n.grain(u, v, 128, 0.86);

        const light = (blotch - 0.5) * 46 + (coarse - 0.5) * 20 + (grain - 0.5) * 16;
        const warm = ripple * 9 + cross * 5;
        setRGB(o, 198 + light + warm, 170 + light * 0.92 + warm * 0.85, 126 + light * 0.8 + warm * 0.6);
        // darker gravelly pockets
        const patch = smoothstep(0.55, 0.78, n.value(u, v, 12));
        o.r = mix(o.r, 158, patch * 0.45);
        o.g = mix(o.g, 140, patch * 0.45);
        o.b = mix(o.b, 112, patch * 0.45);
        // pebbles read as slightly darker specks with hard highlight
        if (pebble > 0.02) {
          const k = 1 - pebble * 0.35;
          o.r *= k; o.g *= k; o.b *= k;
        }
        o.rough = 0.9 - ripple * 0.02 + (grain - 0.5) * 0.05;
        o.metal = 0.02;
        o.h = 0.5 + ripple * 0.24 + cross * 0.07 + (coarse - 0.5) * 0.16 + (grain - 0.5) * 0.12 + pebble * 0.1;
      },
      2.6,
    ),
  );

/* ------------------------------------------------------------------ *
 * sandstone block wall
 * ------------------------------------------------------------------ */

const N_WALL = new Noise(23);

export const sandstoneTex = () =>
  cached("sandstone", () =>
    bake(
      384,
      (u, v, o) => {
        const n = N_WALL;
        const rows = 5, cols = 3;
        const sy = v * rows;
        const row = Math.floor(sy);
        const fy = sy - row;
        const ox = (row & 1) * 0.36;
        const sx = ((u + ox) % 1) * cols;
        const col = Math.floor(sx);
        const fx = sx - col;
        const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
        const blockMask = smoothstep(0.014, 0.032, edge);
        const id = hash2(col, row, 3);
        const id2 = hash2(col, row, 9);

        const pit = n.value2(u, v, 96, 96);
        const blotch = n.fbm(u, v, 3, 3);
        const grime = smoothstep(0.52, 0.9, n.fbm(u + 0.3, v * 0.5, 3, 4));
        const streak = Math.max(0, n.value2(u, v, 26, 4) - 0.5) * 1.35;

        // sandstone block colours, gently varied per block
        let r = 197 + (id - 0.5) * 26;
        let g = 173 + (id - 0.5) * 22;
        let b = 140 + (id2 - 0.5) * 14;
        r += (pit - 0.5) * 14 + (blotch - 0.5) * 15;
        g += (pit - 0.5) * 13 + (blotch - 0.5) * 13;
        b += (pit - 0.5) * 11 + (blotch - 0.5) * 11;

        // mortar joint: darker, greyer, sandier
        const mr = 124 + (blotch - 0.5) * 20;
        const mg = 111 + (blotch - 0.5) * 18;
        const mb = 91 + (blotch - 0.5) * 16;
        r = mix(mr, r, blockMask);
        g = mix(mg, g, blockMask);
        b = mix(mb, b, blockMask);

        // weathering streaks + dirt pooling at the bottom of every block
        const grubby = grime * 0.3 + streak * 0.16 + (1 - blockMask) * 0.12 + smoothstep(0.72, 1, fy) * 0.12;
        r *= 1 - grubby * 0.42;
        g *= 1 - grubby * 0.44;
        b *= 1 - grubby * 0.42;

        // contact darkening around every joint
        const bevel = 1 - smoothstep(0.0, 0.075, edge) * 0.22;
        r *= bevel; g *= bevel; b *= bevel;

        // chipped corners expose pale stone
        const chip = smoothstep(0.05, 0.0, edge) * smoothstep(0.55, 0.95, id2);
        r = mix(r, 226, chip * 0.7);
        g = mix(g, 210, chip * 0.7);
        b = mix(b, 182, chip * 0.7);

        o.r = r; o.g = g; o.b = b;
        o.rough = mix(0.96, 0.82 + (pit - 0.5) * 0.12, blockMask);
        o.metal = 0.0;
        o.h = mix(0.18, 0.62, blockMask) + (pit - 0.5) * 0.18 + (blotch - 0.5) * 0.1 + chip * 0.06;
      },
      6.5,
    ),
  );

/* ------------------------------------------------------------------ *
 * terracotta brick (buildings)
 * ------------------------------------------------------------------ */

const N_BRICK = new Noise(37);

export const brickTex = () =>
  cached("brick", () =>
    bake(
      384,
      (u, v, o) => {
        const n = N_BRICK;
        const rows = 8, cols = 4;
        const sy = v * rows;
        const row = Math.floor(sy);
        const fy = sy - row;
        const ox = (row & 1) * 0.5;
        const sx = ((u + ox) % 1) * cols;
        const col = Math.floor(sx);
        const fx = sx - col;
        const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
        const brick = smoothstep(0.02, 0.045, edge);
        const id = hash2(col, row, 5);
        const id2 = hash2(col, row, 17);
        const grain = n.value2(u * 2, v * 2, 96, 96);
        const blotch = n.fbm(u, v, 3, 4);
        const soot = smoothstep(0.55, 0.95, n.fbm(u + 0.4, v + 0.2, 3, 3));

        // fired clay palette: rusty reds through dusty browns, the odd dark brick
        let r = 152 + (id - 0.5) * 54;
        let g = 84 + (id - 0.5) * 34;
        let b = 62 + (id2 - 0.5) * 26;
        if (id2 > 0.82) { r *= 0.62; g *= 0.6; b *= 0.62; } // burnt brick
        r += (grain - 0.5) * 24 + (blotch - 0.5) * 16;
        g += (grain - 0.5) * 18 + (blotch - 0.5) * 12;
        b += (grain - 0.5) * 14 + (blotch - 0.5) * 10;

        // pale lime mortar
        const mr = 176 + (blotch - 0.5) * 24;
        const mg = 168 + (blotch - 0.5) * 22;
        const mb = 150 + (blotch - 0.5) * 20;
        r = mix(mr, r, brick);
        g = mix(mg, g, brick);
        b = mix(mb, b, brick);

        const dirt = soot * 0.26 + (1 - brick) * 0.16 + Math.max(0, 1 - fy * 3) * 0.1;
        r *= 1 - dirt * 0.5;
        g *= 1 - dirt * 0.5;
        b *= 1 - dirt * 0.5;

        o.r = r; o.g = g; o.b = b;
        o.rough = mix(0.97, 0.86 + (grain - 0.5) * 0.1, brick);
        o.metal = 0;
        o.h = mix(0.2, 0.66, brick) + (grain - 0.5) * 0.2 + (blotch - 0.5) * 0.08;
      },
      7,
    ),
  );

/* ------------------------------------------------------------------ *
 * weathered plaster / stucco
 * ------------------------------------------------------------------ */

const N_PLAS = new Noise(41);

export const plasterTex = () =>
  cached("plaster", () =>
    bake(
      384,
      (u, v, o) => {
        const n = N_PLAS;
        const base = n.fbm(u, v, 4, 4);
        const fine = n.value2(u, v, 128, 128);
        const blotch = n.fbm(u + 0.2, v + 0.7, 3, 3);
        const stain = smoothstep(0.5, 0.9, n.fbm(u * 0.8 + 0.5, v + 0.15, 3, 3));
        // hairline cracks
        const crack = smoothstep(0.93, 1, n.ridged(u, v, 3, 8));
        // exposed brick patches
        const exposed = smoothstep(0.68, 0.74, n.fbm(u + 0.33, v * 0.9, 3, 3));

        let r = 202 + (base - 0.5) * 30 + (fine - 0.5) * 18;
        let g = 190 + (base - 0.5) * 28 + (fine - 0.5) * 16;
        let b = 168 + (base - 0.5) * 26 + (fine - 0.5) * 14;
        r = mix(r, 214, stain * 0.4);
        g = mix(g, 200, stain * 0.4);
        b = mix(b, 176, stain * 0.4);
        // brick showing through
        r = mix(r, 146, exposed * 0.75);
        g = mix(g, 88, exposed * 0.75);
        b = mix(b, 66, exposed * 0.75);
        // dirt streaks
        const dirt = blotch * 0.22 + stain * 0.18;
        r *= 1 - dirt * 0.4; g *= 1 - dirt * 0.42; b *= 1 - dirt * 0.44;
        const k = 1 - crack * 0.42;
        r *= k; g *= k; b *= k;

        o.r = r; o.g = g; o.b = b;
        o.rough = 0.94 - fine * 0.06 + crack * 0.04;
        o.metal = 0;
        o.h = 0.55 + (fine - 0.5) * 0.3 + (base - 0.5) * 0.12 - crack * 0.32 + exposed * 0.06;
      },
      3.4,
    ),
  );

/* ------------------------------------------------------------------ *
 * cast concrete (barriers, plinths)
 * ------------------------------------------------------------------ */

const N_CONC = new Noise(53);

export const concreteTex = () =>
  cached("concrete", () =>
    bake(
      384,
      (u, v, o) => {
        const n = N_CONC;
        const mottle = n.fbm(u, v, 4, 4);
        const agg = n.value2(u, v, 160, 160);
        const agg2 = n.grain(u, v, 96, 0.8);
        const pit = n.grain(u, v, 200, 0.88);
        const stain = smoothstep(0.48, 0.85, n.fbm(u + 0.6, v * 0.7, 3, 4));
        const rust = smoothstep(0.72, 0.9, n.fbm(u * 1.4 + 0.2, v * 0.35, 3, 4));
        const formLine = Math.abs(Math.sin(v * Math.PI * 2)) > 0.985 ? 0.35 : 0;
        const crack = smoothstep(0.94, 1, n.ridged(u, v, 3, 6));

        let c = 158 + (mottle - 0.5) * 44 + (agg - 0.5) * 12 + (agg2 - 0.5) * 14;
        let r = c + 6, g = c + 2, b = c - 4;
        r = mix(r, 118, stain * 0.4);
        g = mix(g, 112, stain * 0.4);
        b = mix(b, 104, stain * 0.4);
        r = mix(r, 138, rust * 0.5);
        g = mix(g, 92, rust * 0.5);
        b = mix(b, 62, rust * 0.5);
        const k = 1 - formLine * 0.25 - crack * 0.4 - pit * 0.14;
        r *= k; g *= k; b *= k;

        o.r = r; o.g = g; o.b = b;
        o.rough = 0.92 - agg * 0.05 + rust * 0.05;
        o.metal = 0;
        o.h = 0.54 + (agg - 0.5) * 0.3 + (agg2 - 0.5) * 0.2 - formLine * 0.2 - crack * 0.3 - pit * 0.12;
      },
      4,
    ),
  );

/* ------------------------------------------------------------------ *
 * wooden crate planks
 * ------------------------------------------------------------------ */

const N_WOOD = new Noise(61);

export const crateTex = () =>
  cached("crate", () =>
    bake(
      384,
      (u, v, o) => {
        const n = N_WOOD;
        const planks = 5;
        const py = v * planks;
        const plank = Math.floor(py);
        const fy = py - plank;
        const gap = smoothstep(0.0, 0.05, Math.min(fy, 1 - fy));
        // grain runs along the plank (u direction), stretched noise
        const grainN = n.value2(u * 1.0, v * 1.0, 64, 8);
        const fine = n.value2(u, v, 128, 24);
        const rings = Math.sin((v * planks * 4.6 + grainN * 4.2) * Math.PI);
        const pid = hash2(plank, 0, 7);
        const knot = smoothstep(0.82, 0.97, n.value2(u * 0.5, v * 0.5, 18, 18));
        const scratch = smoothstep(0.9, 1, n.value2(u * 1.0, v * 1.0, 40, 6));

        let r = 150 + (pid - 0.5) * 40 + rings * 7 + (grainN - 0.5) * 30;
        let g = 105 + (pid - 0.5) * 30 + rings * 5 + (grainN - 0.5) * 23;
        let b = 62 + (pid - 0.5) * 20 + rings * 3 + (grainN - 0.5) * 15;
        r += (fine - 0.5) * 18; g += (fine - 0.5) * 14; b += (fine - 0.5) * 10;
        // knots darken and tighten the grain
        r = mix(r, 96, knot * 0.7); g = mix(g, 62, knot * 0.7); b = mix(b, 38, knot * 0.7);
        // weathered silvering on the sun-facing boards
        const sun = smoothstep(0.55, 0.9, n.fbm(u + 0.7, v + 0.1, 3, 3)) * 0.35;
        r = mix(r, 176, sun); g = mix(g, 158, sun); b = mix(b, 132, sun);
        // dirt in the seams
        const dark = (1 - gap) * 0.72 + scratch * 0.12;
        r *= 1 - dark; g *= 1 - dark; b *= 1 - dark;

        o.r = r; o.g = g; o.b = b;
        o.rough = mix(0.96, 0.78 + (grainN - 0.5) * 0.14, gap);
        o.metal = 0;
        o.h = mix(0.18, 0.6, gap) + rings * 0.03 + (grainN - 0.5) * 0.06 - scratch * 0.06;
      },
      4.2,
    ),
  );

/* ------------------------------------------------------------------ *
 * painted / scratched steel plate
 * ------------------------------------------------------------------ */

const N_METAL = new Noise(71);

export const paintedMetalTex = () =>
  cached("paintedMetal", () =>
    bake(
      256,
      (u, v, o) => {
        const n = N_METAL;
        const blotch = n.fbm(u, v, 3, 4);
        const fine = n.value2(u, v, 96, 96);
        const scratchN = n.value2(u, v, 24, 96);
        const scratch = smoothstep(0.78, 0.86, scratchN) * smoothstep(0.35, 0.8, n.fbm(u, v, 2, 8));
        const dent = n.fbm(u, v, 2, 6);
        const rust = smoothstep(0.68, 0.86, n.fbm(u + 0.4, v * 1.2, 3, 4));

        // olive-drab enamel
        let r = 74 + (blotch - 0.5) * 22 + (fine - 0.5) * 10;
        let g = 82 + (blotch - 0.5) * 22 + (fine - 0.5) * 10;
        let b = 62 + (blotch - 0.5) * 18 + (fine - 0.5) * 8;
        // exposed bright steel in scratches + rust bloom in the dents
        r = mix(r, 178, scratch * 0.8);
        g = mix(g, 182, scratch * 0.8);
        b = mix(b, 188, scratch * 0.8);
        r = mix(r, 124, rust * 0.55);
        g = mix(g, 76, rust * 0.55);
        b = mix(b, 46, rust * 0.55);
        const dirt = (1 - dent) * 0.1;
        r *= 1 - dirt; g *= 1 - dirt; b *= 1 - dirt;

        o.r = r; o.g = g; o.b = b;
        o.rough = mix(0.52 + (fine - 0.5) * 0.16, 0.34, scratch) + rust * 0.4;
        o.metal = mix(0.72, 0.98, scratch) * (1 - rust * 0.85);
        o.h = 0.55 + (fine - 0.5) * 0.14 - scratch * 0.12 + rust * 0.12 + (blotch - 0.5) * 0.1;
      },
      2.6,
    ),
  );

/* ------------------------------------------------------------------ *
 * rusty oil drum
 * ------------------------------------------------------------------ */

const N_RUST = new Noise(83);

export const rustTex = () =>
  cached("rust", () =>
    bake(
      256,
      (u, v, o) => {
        const n = N_RUST;
        const patch = n.fbm(u, v, 4, 4);
        const fine = n.value2(u, v, 110, 110);
        const pit = n.grain(u, v, 200, 0.84);
        const edge = smoothstep(0.42, 0.62, patch);
        const deep = smoothstep(0.62, 0.8, n.fbm(u + 0.3, v + 0.6, 3, 6));
        const paintLeft = smoothstep(0.5, 0.7, n.fbm(u + 0.9, v + 0.3, 3, 3));

        // layered rust: ochre -> burnt orange -> dark iron
        let r = mix(96, 168, edge);
        let g = mix(64, 96, edge);
        let b = mix(48, 52, edge);
        r = mix(r, 62, deep * 0.7);
        g = mix(g, 44, deep * 0.7);
        b = mix(b, 36, deep * 0.7);
        // remaining olive paint on the top third
        const pm = paintLeft * smoothstep(0.35, 0.75, v);
        r = mix(r, 78, pm * 0.7);
        g = mix(g, 88, pm * 0.7);
        b = mix(b, 62, pm * 0.7);
        r += (fine - 0.5) * 26;
        g += (fine - 0.5) * 20;
        b += (fine - 0.5) * 14;
        const k = 1 - pit * 0.3;
        r *= k; g *= k; b *= k;

        o.r = r; o.g = g; o.b = b;
        o.rough = 0.94 - fine * 0.08;
        o.metal = (1 - edge) * 0.85 * (1 - pm);
        o.h = 0.5 + (fine - 0.5) * 0.3 + edge * 0.16 - pit * 0.18 + deep * 0.1;
      },
      4,
    ),
  );

/* ------------------------------------------------------------------ *
 * desert rock
 * ------------------------------------------------------------------ */

const N_ROCK = new Noise(97);

export const rockTex = () =>
  cached("rock", () =>
    bake(
      256,
      (u, v, o) => {
        const n = N_ROCK;
        const mott = n.fbm(u, v, 4, 3);
        const fine = n.value2(u, v, 100, 100);
        const crackN = n.ridged(u, v, 3, 5);
        const crack = smoothstep(0.78, 0.95, crackN);
        const strata = Math.sin((v * 6 + n.fbm(u, v * 2, 2, 4) * 2.4) * Math.PI) * 0.5 + 0.5;
        const dust = smoothstep(0.45, 0.85, n.fbm(u + 0.5, v + 0.5, 3, 3));

        let c = 132 + (mott - 0.5) * 64 + (fine - 0.5) * 24;
        let r = c + 14 + strata * 12;
        let g = c + 6 + strata * 10;
        let b = c - 16 + strata * 6;
        // sun-bleached dust settling on upward faces
        r = mix(r, 186, dust * 0.45);
        g = mix(g, 168, dust * 0.45);
        b = mix(b, 138, dust * 0.45);
        const k = 1 - crack * 0.55;
        r *= k; g *= k; b *= k;

        o.r = r; o.g = g; o.b = b;
        o.rough = 0.9 - fine * 0.06;
        o.metal = 0.02;
        o.h = 0.55 + (mott - 0.5) * 0.34 + (fine - 0.5) * 0.2 - crack * 0.4 + strata * 0.1;
      },
      6,
    ),
  );

/* ------------------------------------------------------------------ *
 * weapon materials
 * ------------------------------------------------------------------ */

const N_GUN = new Noise(103);

export const gunmetalTex = () =>
  cached("gunmetal", () =>
    bake(
      256,
      (u, v, o) => {
        const n = N_GUN;
        const brushed = n.value2(u, v, 100, 4);
        const micro = n.value2(u, v, 150, 150);
        const wear = smoothstep(0.7, 0.9, n.fbm(u, v, 3, 5));
        const sct = smoothstep(0.8, 0.9, n.value2(u, v, 40, 120));

        let c = 54 + (brushed - 0.5) * 26 + (micro - 0.5) * 12;
        let r = c, g = c + 2, b = c + 6;
        // worn edges polish up to bare steel
        r = mix(r, 152, wear * 0.55);
        g = mix(g, 156, wear * 0.55);
        b = mix(b, 162, wear * 0.55);
        const k = 1 - sct * 0.35;
        r *= k; g *= k; b *= k;

        o.r = r; o.g = g; o.b = b;
        o.rough = 0.42 + (brushed - 0.5) * 0.18 - wear * 0.16 + sct * 0.1;
        o.metal = 0.94;
        o.h = 0.5 + (micro - 0.5) * 0.12 - sct * 0.1;
      },
      2,
    ),
  );

export const polymerTex = () =>
  cached("polymer", () =>
    bake(
      256,
      (u, v, o) => {
        const n = N_GUN;
        const stipple = n.value2(u, v, 96, 96);
        const cell = n.value(u, v, 48);
        const scuff = smoothstep(0.8, 0.95, n.fbm(u, v, 3, 6));
        let c = 32 + (cell - 0.5) * 10 + (stipple - 0.5) * 14;
        let r = c, g = c + 1, b = c + 3;
        r = mix(r, 78, scuff * 0.6); g = mix(g, 80, scuff * 0.6); b = mix(b, 82, scuff * 0.6);
        o.r = r; o.g = g; o.b = b;
        o.rough = 0.66 - stipple * 0.1 + scuff * 0.1;
        o.metal = 0.04;
        o.h = 0.5 + (stipple - 0.5) * 0.5 + (cell - 0.5) * 0.16;
      },
      3,
    ),
  );

export const gunWoodTex = () =>
  cached("gunWood", () =>
    bake(
      256,
      (u, v, o) => {
        const n = N_WOOD;
        const grainN = n.value2(u, v, 60, 5);
        const fine = n.value2(u, v, 120, 12);
        const rings = Math.sin((v * 9 + grainN * 7) * Math.PI);
        const gloss = smoothstep(0.35, 0.8, n.fbm(u + 0.2, v + 0.5, 3, 3));

        let r = 112 + rings * 14 + (grainN - 0.5) * 40 + (fine - 0.5) * 16;
        let g = 62 + rings * 9 + (grainN - 0.5) * 28 + (fine - 0.5) * 12;
        let b = 32 + rings * 5 + (grainN - 0.5) * 16 + (fine - 0.5) * 8;
        o.r = r; o.g = g; o.b = b;
        o.rough = 0.36 + gloss * 0.2 + (fine - 0.5) * 0.1;
        o.metal = 0;
        o.h = 0.5 + rings * 0.05 + (grainN - 0.5) * 0.08;
      },
      2.2,
    ),
  );

export const brassTex = () =>
  cached("brass", () =>
    bake(
      128,
      (u, v, o) => {
        const n = N_GUN;
        const fine = n.value2(u, v, 64, 64);
        const c = 168 + (fine - 0.5) * 30;
        o.r = c; o.g = c * 0.84; o.b = c * 0.5;
        o.rough = 0.32 + (fine - 0.5) * 0.14;
        o.metal = 1;
        o.h = 0.5;
      },
      1.6,
    ),
  );

/* ------------------------------------------------------------------ *
 * fabric / burlap (sandbags, tarps)
 * ------------------------------------------------------------------ */

const N_FAB = new Noise(131);

export const burlapTex = () =>
  cached("burlap", () =>
    bake(
      512,
      (u, v, o) => {
        const n = N_FAB;
        const weaveU = Math.sin(u * TAU * 42);
        const weaveV = Math.sin(v * TAU * 42);
        const weave = (weaveU * 0.5 + 0.5) * (weaveV * 0.5 + 0.5);
        const blotch = n.fbm(u, v, 3, 4);
        const stain = smoothstep(0.5, 0.9, n.fbm(u + 0.3, v + 0.8, 3, 3));
        const c = 150 + (blotch - 0.5) * 34 + (weave - 0.5) * 20;
        let r = c + 12, g = c + 2, b = c - 18;
        r = mix(r, 112, stain * 0.5); g = mix(g, 98, stain * 0.5); b = mix(b, 74, stain * 0.5);
        o.r = r; o.g = g; o.b = b;
        o.rough = 0.94 - weave * 0.04;
        o.metal = 0;
        o.h = 0.5 + (weave - 0.5) * 0.5 + (blotch - 0.5) * 0.1;
      },
      4,
    ),
  );

/* ------------------------------------------------------------------ *
 * character + weapon surfaces: nylon, leather, skin, composite
 * ------------------------------------------------------------------ */

/** tight ripstop nylon — tactical webbing, pouches, carriers */
export const corduraTex = () =>
  cached("cordura", () =>
    bake(
      512,
      (u, v, o) => {
        const n = N_FAB;
        // fine warp/weft plus the heavier ripstop grid every 32 px
        const warp = Math.sin(u * TAU * 96);
        const weft = Math.sin(v * TAU * 96);
        const weave = (warp * 0.5 + 0.5) * (weft * 0.5 + 0.5);
        const gu = Math.abs(((u * 8) % 1) - 0.5) * 2;
        const gv = Math.abs(((v * 8) % 1) - 0.5) * 2;
        const grid = Math.max(smoothstep(0.82, 1.0, gu), smoothstep(0.82, 1.0, gv));
        const blotch = n.fbm(u, v, 3, 5);
        const scuff = smoothstep(0.72, 0.95, n.fbm(u + 0.4, v + 0.2, 2, 7));
        const c = 74 + (blotch - 0.5) * 22 + (weave - 0.5) * 12 + grid * 10 - scuff * 16;
        o.r = c + 2; o.g = c + 3; o.b = c;
        o.rough = 0.84 - weave * 0.05 + scuff * 0.1;
        o.metal = 0.02;
        o.h = 0.5 + (weave - 0.5) * 0.35 + grid * 0.22 + (blotch - 0.5) * 0.18;
      },
      3,
    ),
  );

/** three-tone camouflage: blotchy woodland/desert pattern over a fabric weave */
export const camoTex = () =>
  cached("camo", () =>
    bake(
      384,
      (u, v, o) => {
        const n = N_FAB;
        const warp = Math.sin(u * TAU * 110);
        const weft = Math.sin(v * TAU * 110);
        const weave = (warp * 0.5 + 0.5) * (weft * 0.5 + 0.5);
        // two overlapping blotch fields give the classic macro/micro patches
        const a = n.fbm(u * 1.1, v * 1.1, 3, 4);
        const b = n.fbm(u * 2.3 + 4.1, v * 2.3 + 1.7, 3, 7);
        const dark = smoothstep(0.44, 0.56, a);
        const light = smoothstep(0.52, 0.66, b) * (1 - dark);
        const fleck = smoothstep(0.78, 0.9, n.fbm(u * 5.1 + 9, v * 5.1 + 2, 2, 9));
        let r = 78, g = 84, bch = 62;                       // olive base
        r = mix(r, 46, dark); g = mix(g, 50, dark); bch = mix(bch, 38, dark);
        r = mix(r, 118, light); g = mix(g, 110, light); bch = mix(bch, 82, light);
        r = mix(r, 104, fleck * 0.7); g = mix(g, 92, fleck * 0.7); bch = mix(bch, 64, fleck * 0.7);
        const weaveMod = (weave - 0.5) * 10;
        o.r = r + weaveMod; o.g = g + weaveMod; o.b = bch + weaveMod;
        o.rough = 0.9 - weave * 0.05;
        o.metal = 0.02;
        o.h = 0.5 + (weave - 0.5) * 0.5 + (dark - 0.5) * 0.12;
      },
      3,
    ),
  );

/** pebbled leather for boots and gloves — grain clusters plus a worn sheen */
export const leatherTex = () =>
  cached("leather", () =>
    bake(
      512,
      (u, v, o) => {
        const n = N_FAB;
        const pebble = n.fbm(u * 1.0, v * 1.0, 4, 26);
        const fine = n.value2(u, v, 120, 120);
        const crease = 1 - smoothstep(0.0, 0.34, Math.abs(n.ridged(u, v * 1.6, 3, 6) - 0.5));
        const worn = smoothstep(0.6, 0.95, n.fbm(u + 0.7, v + 0.1, 2, 4));
        const c = 54 + (pebble - 0.5) * 40 + (fine - 0.5) * 14 - crease * 14 + worn * 26;
        o.r = c + 8; o.g = c + 1; o.b = c - 6;
        o.rough = 0.62 + (1 - pebble) * 0.2 - worn * 0.18 + crease * 0.08;
        o.metal = 0.04;
        o.h = 0.5 + (pebble - 0.5) * 0.7 + (fine - 0.5) * 0.15 - crease * 0.25;
      },
      5,
    ),
  );

/** skin: fine pores over soft mottling, low amplitude so it never reads as cloth */
export const skinTex = () =>
  cached("skin", () =>
    bake(
      320,
      (u, v, o) => {
        const n = N_FAB;
        const pore = n.value2(u, v, 150, 150);
        const pores = smoothstep(0.72, 0.95, pore);
        const mottle = n.fbm(u, v, 3, 6);
        const blush = n.fbm(u + 0.5, v + 0.5, 2, 3);
        const base = 198 + (mottle - 0.5) * 26;
        o.r = base + blush * 14;
        o.g = base - 26 + (mottle - 0.5) * 18;
        o.b = base - 62 + (mottle - 0.5) * 12;
        o.rough = 0.58 + (1 - pores) * 0.1 + (mottle - 0.5) * 0.06;
        o.metal = 0;
        o.h = 0.5 - pores * 0.5 + (mottle - 0.5) * 0.12;
      },
      2.2,
    ),
  );

/** matte composite shell (helmets, pads): broad roughness breakup, faint scratches */
export const compositeTex = () =>
  cached("composite", () =>
    bake(
      256,
      (u, v, o) => {
        const n = N_FAB;
        const grain = n.value2(u, v, 64, 64);
        const broad = n.fbm(u, v, 3, 4);
        const scratch = smoothstep(0.86, 1.0, n.ridged(u * 1.0, v * 0.35, 2, 9));
        const c = 58 + (broad - 0.5) * 24 + (grain - 0.5) * 12 - scratch * 22;
        o.r = c + 1; o.g = c + 1; o.b = c - 1;
        o.rough = 0.66 + (broad - 0.5) * 0.2 - scratch * 0.25;
        o.metal = 0.05;
        o.h = 0.5 + (grain - 0.5) * 0.3 + (broad - 0.5) * 0.2 - scratch * 0.3;
      },
      2.5,
    ),
  );

/* ------------------------------------------------------------------ *
 * palm trunk bark + frond + grass alpha cards
 * ------------------------------------------------------------------ */

export const palmBarkTex = () =>
  cached("palmBark", () =>
    bake(
      256,
      (u, v, o) => {
        const n = N_FAB;
        const ring = Math.sin(v * TAU * 14 + n.fbm(u, v * 0.5, 2, 6) * 3);
        const facet = n.value2(u, v, 20, 30);
        const fibre = n.value2(u, v, 90, 14);
        let r = 96 + ring * 14 + (facet - 0.5) * 34 + (fibre - 0.5) * 16;
        let g = 74 + ring * 11 + (facet - 0.5) * 26 + (fibre - 0.5) * 12;
        let b = 52 + ring * 8 + (facet - 0.5) * 18 + (fibre - 0.5) * 8;
        o.r = r; o.g = g; o.b = b;
        o.rough = 0.92;
        o.metal = 0;
        o.h = 0.5 + ring * 0.22 + (facet - 0.5) * 0.24 + (fibre - 0.5) * 0.1;
      },
      4,
    ),
  );

/** palm frond: central spine with fanned leaflets, alpha cut */
export const frondTex = () =>
  cached("frond", () =>
    drawn(256, (g, s) => {
      g.clearRect(0, 0, s, s);
      const rand = mulberry32(4242);
      const cx = s / 2;
      // spine
      g.strokeStyle = "#7d8a3f";
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(cx, s * 0.98);
      g.quadraticCurveTo(cx + 6, s * 0.4, cx, s * 0.03);
      g.stroke();
      // leaflets
      for (let i = 0; i < 40; i++) {
        const t = i / 40; // 0 at the base, 1 at the tip
        const y = s * 0.95 - t * s * 0.9;
        // leaflet length: short at the base, longest around a third of the way up
        const profile = Math.sin(Math.PI * clamp01(0.18 + t * 0.86));
        const len = (0.16 + profile * 0.36) * s;
        const sweep = -len * (0.55 - t * 0.35); // leaflets angle towards the tip
        for (const dir of [-1, 1]) {
          const shade = 88 + Math.floor(rand() * 58);
          g.strokeStyle = `rgb(${Math.floor(shade * 0.64)},${shade + 16},${Math.floor(shade * 0.44)})`;
          g.lineWidth = 4.2;
          g.beginPath();
          g.moveTo(cx, y);
          g.quadraticCurveTo(cx + dir * len * 0.5, y + sweep * 0.35, cx + dir * len, y + sweep);
          g.stroke();
        }
      }
      // dead hanging tips at the base
      g.strokeStyle = "#8a7a44";
      g.lineWidth = 3;
      for (const dir of [-1, 1]) {
        g.beginPath();
        g.moveTo(cx, s * 0.95);
        g.quadraticCurveTo(cx + dir * 22, s * 0.86, cx + dir * 30, s * 0.99);
        g.stroke();
      }
    }),
  );

/** dry desert grass tuft, alpha cut */
export const grassTex = () =>
  cached("grass", () =>
    drawn(128, (g, s) => {
      g.clearRect(0, 0, s, s);
      const rand = mulberry32(777);
      for (let i = 0; i < 26; i++) {
        const x = s * 0.5 + (rand() - 0.5) * s * 0.8;
        const h = s * (0.35 + rand() * 0.6);
        const lean = (rand() - 0.5) * s * 0.45;
        const shade = 96 + Math.floor(rand() * 70);
        g.strokeStyle = `rgb(${Math.floor(shade * 0.95)},${Math.floor(shade * 0.95)},${Math.floor(shade * 0.5)})`;
        g.lineWidth = 1.5 + rand() * 2;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(x, s);
        g.quadraticCurveTo(x + lean * 0.4, s - h * 0.6, x + lean, s - h);
        g.stroke();
      }
    }),
  );

/** small leafy desert shrub card */
export const shrubTex = () =>
  cached("shrub", () =>
    drawn(128, (g, s) => {
      g.clearRect(0, 0, s, s);
      const rand = mulberry32(999);
      g.lineCap = "round";
      for (let i = 0; i < 90; i++) {
        const a = rand() * TAU;
        const r = Math.pow(rand(), 0.6) * s * 0.42;
        const x = s / 2 + Math.cos(a) * r;
        const y = s * 0.62 + Math.sin(a) * r * 0.8;
        const shade = 70 + Math.floor(rand() * 52);
        const rad = 4 + rand() * 7;
        g.fillStyle = `rgba(${Math.floor(shade * 0.72)},${shade + 22},${Math.floor(shade * 0.5)},${0.75 + rand() * 0.25})`;
        g.beginPath();
        g.ellipse(x, y, rad, rad * 0.62, a, 0, TAU);
        g.fill();
      }
    }),
  );

/* ------------------------------------------------------------------ *
 * decals & fx sprites
 * ------------------------------------------------------------------ */

/** soft radial blob used for contact shadows, dust and smoke */
export const softCircleTex = () =>
  cached("softCircle", () =>
    drawn(128, (g, s) => {
      const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      grd.addColorStop(0, "rgba(255,255,255,1)");
      grd.addColorStop(0.45, "rgba(255,255,255,0.55)");
      grd.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grd;
      g.fillRect(0, 0, s, s);
    }),
  );

/** 4-point muzzle flash star */
export const flashTex = () =>
  cached("flash", () =>
    drawn(128, (g, s) => {
      g.clearRect(0, 0, s, s);
      g.translate(s / 2, s / 2);
      const grd = g.createRadialGradient(0, 0, 0, 0, 0, s * 0.3);
      grd.addColorStop(0, "rgba(255,255,240,1)");
      grd.addColorStop(0.35, "rgba(255,206,110,0.9)");
      grd.addColorStop(1, "rgba(255,120,30,0)");
      g.fillStyle = grd;
      g.beginPath();
      g.arc(0, 0, s * 0.3, 0, TAU);
      g.fill();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + 0.3;
        g.save();
        g.rotate(a);
        const grd2 = g.createLinearGradient(0, 0, s * 0.5, 0);
        grd2.addColorStop(0, "rgba(255,230,170,0.85)");
        grd2.addColorStop(1, "rgba(255,140,40,0)");
        g.fillStyle = grd2;
        g.beginPath();
        g.moveTo(0, -3);
        g.lineTo(s * 0.5, 0);
        g.lineTo(0, 3);
        g.closePath();
        g.fill();
        g.restore();
      }
    }),
  );

/** cracked, chipped bullet impact decal */
export const bulletHoleTex = () =>
  cached("bulletHole", () =>
    drawn(64, (g, s) => {
      g.clearRect(0, 0, s, s);
      const rand = mulberry32(31337);
      const cx = s / 2, cy = s / 2;
      // dust ring
      const grd = g.createRadialGradient(cx, cy, 0, cx, cy, s * 0.5);
      grd.addColorStop(0, "rgba(30,24,18,0.95)");
      grd.addColorStop(0.28, "rgba(52,44,34,0.8)");
      grd.addColorStop(0.6, "rgba(120,106,86,0.28)");
      grd.addColorStop(1, "rgba(120,106,86,0)");
      g.fillStyle = grd;
      g.fillRect(0, 0, s, s);
      // cracks
      g.strokeStyle = "rgba(24,20,16,0.7)";
      for (let i = 0; i < 7; i++) {
        const a = rand() * TAU;
        g.lineWidth = 0.8 + rand() * 1.2;
        g.beginPath();
        g.moveTo(cx, cy);
        let x = cx, y = cy;
        for (let k = 0; k < 4; k++) {
          const step = 3 + rand() * 6;
          x += Math.cos(a + (rand() - 0.5)) * step;
          y += Math.sin(a + (rand() - 0.5)) * step;
          g.lineTo(x, y);
        }
        g.stroke();
      }
      // bright chipped lip
      g.fillStyle = "rgba(214,198,170,0.55)";
      g.beginPath();
      g.arc(cx, cy, s * 0.11, 0, TAU);
      g.fill();
      g.fillStyle = "rgba(20,16,12,0.95)";
      g.beginPath();
      g.arc(cx, cy, s * 0.075, 0, TAU);
      g.fill();
    }),
  );

/** irregular grime / oil stain */
export const stainTex = () =>
  cached("stain", () =>
    drawn(128, (g, s) => {
      g.clearRect(0, 0, s, s);
      const rand = mulberry32(2024);
      for (let i = 0; i < 16; i++) {
        const x = s * 0.5 + (rand() - 0.5) * s * 0.5;
        const y = s * 0.5 + (rand() - 0.5) * s * 0.5;
        const r = s * (0.12 + rand() * 0.28);
        const grd = g.createRadialGradient(x, y, 0, x, y, r);
        grd.addColorStop(0, `rgba(40,32,22,${0.18 + rand() * 0.2})`);
        grd.addColorStop(1, "rgba(40,32,22,0)");
        g.fillStyle = grd;
        g.fillRect(0, 0, s, s);
      }
    }),
  );

/** hairline wall crack decal */
export const crackTex = () =>
  cached("crack", () =>
    drawn(128, (g, s) => {
      g.clearRect(0, 0, s, s);
      const rand = mulberry32(5150);
      const branch = (x: number, y: number, a: number, len: number, w: number, depth: number) => {
        if (depth <= 0 || len < 3) return;
        let cx = x, cy = y, ang = a;
        g.strokeStyle = `rgba(26,20,14,${0.35 + w * 0.12})`;
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(cx, cy);
        let l = len;
        while (l > 0) {
          ang += (rand() - 0.5) * 0.5;
          cx += Math.cos(ang) * 4;
          cy += Math.sin(ang) * 4;
          g.lineTo(cx, cy);
          l -= 4;
        }
        g.stroke();
        if (rand() > 0.45) branch(cx, cy, ang + 0.7, len * 0.55, w * 0.6, depth - 1);
        if (rand() > 0.5) branch(cx, cy, ang - 0.7, len * 0.5, w * 0.6, depth - 1);
      };
      branch(s * 0.5, s * 0.9, -Math.PI / 2 + 0.2, s * 0.55, 2.2, 3);
      branch(s * 0.3, s * 0.35, -0.4, s * 0.32, 1.5, 2);
    }),
  );

/** scorch mark from explosions */
export const scorchTex = () =>
  cached("scorch", () =>
    drawn(128, (g, s) => {
      g.clearRect(0, 0, s, s);
      const rand = mulberry32(8181);
      for (let i = 0; i < 12; i++) {
        const a = rand() * TAU;
        const d = rand() * s * 0.16;
        const x = s / 2 + Math.cos(a) * d;
        const y = s / 2 + Math.sin(a) * d;
        const r = s * (0.18 + rand() * 0.22);
        const grd = g.createRadialGradient(x, y, 0, x, y, r);
        grd.addColorStop(0, `rgba(18,14,12,${0.5 + rand() * 0.35})`);
        grd.addColorStop(1, "rgba(18,14,12,0)");
        g.fillStyle = grd;
        g.fillRect(0, 0, s, s);
      }
    }),
  );

/** equirectangular desert sky: used as background and as the IBL source */
export const skyTex = () =>
  cached("sky", () => {
    const w = 1024, h = 512;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d")!;
    // vertical gradient: deep zenith blue -> hazy warm horizon
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0.0, "#1d4f8f");
    sky.addColorStop(0.22, "#3a76b8");
    sky.addColorStop(0.44, "#7fa8cd");
    sky.addColorStop(0.52, "#b9cdd9");
    sky.addColorStop(0.58, "#dfdcc9");
    sky.addColorStop(0.66, "#c8a97d");
    sky.addColorStop(1.0, "#8f7446");
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);

    // sun glow placed to match SUN_DIR so specular highlights agree with it
    const sunX = w * 0.586;
    const sunY = h * 0.177;
    const glow = g.createRadialGradient(sunX, sunY, 0, sunX, sunY, w * 0.4);
    glow.addColorStop(0, "rgba(255,250,232,1)");
    glow.addColorStop(0.03, "rgba(255,244,214,0.95)");
    glow.addColorStop(0.12, "rgba(255,226,168,0.35)");
    glow.addColorStop(0.35, "rgba(255,214,150,0.1)");
    glow.addColorStop(1, "rgba(255,214,150,0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);

    // thin cirrus streaks
    const rand = mulberry32(606);
    for (let i = 0; i < 40; i++) {
      const y = h * (0.08 + rand() * 0.36);
      const x = rand() * w;
      const len = w * (0.05 + rand() * 0.16);
      g.strokeStyle = `rgba(255,255,255,${0.03 + rand() * 0.06})`;
      g.lineWidth = 1 + rand() * 5;
      g.beginPath();
      g.moveTo(x, y);
      g.bezierCurveTo(x + len * 0.3, y - 6, x + len * 0.7, y + 6, x + len, y);
      g.stroke();
    }

    const t = new THREE.CanvasTexture(c);
    t.mapping = THREE.EquirectangularReflectionMapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  });

/* ------------------------------------------------------------------ *
 * warm-up
 * ------------------------------------------------------------------ */

/**
 * Generate every texture set ahead of time (called while the player is still
 * in the menu) so entering a match never hitches on texture baking.
 */
export function warmupTextures() {
  sandTex(); sandstoneTex(); brickTex(); plasterTex(); concreteTex(); crateTex();
  paintedMetalTex(); rustTex(); rockTex(); gunmetalTex(); polymerTex(); gunWoodTex();
  burlapTex(); palmBarkTex(); brassTex();
  frondTex(); grassTex(); shrubTex(); skyTex();
  bulletHoleTex(); crackTex(); stainTex(); scorchTex(); flashTex(); softCircleTex();
}
