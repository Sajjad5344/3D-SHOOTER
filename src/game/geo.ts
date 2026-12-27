/**
 * Geometry helpers: per-face UV scaling (so a shared tiling texture never
 * stretches on differently sized boxes) and a merger that collapses many
 * small detail meshes into one mesh per material, keeping draw calls low while
 * the visual detail goes up.
 */
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { ConvexGeometry } from "three/addons/geometries/ConvexGeometry.js";

/** BoxGeometry face order is +x,-x,+y,-y,+z,-z with 4 verts each. */
const FACE_DIMS: ((w: number, h: number, d: number) => [number, number])[] = [
  (_w, h, d) => [d, h],
  (_w, h, d) => [d, h],
  (w, _h, d) => [w, d],
  (w, _h, d) => [w, d],
  (w, h) => [w, h],
  (w, h) => [w, h],
];

/** multiply UVs so 1 texture tile == `scale` meters on every face */
export function scaleBoxUV(geo: THREE.BufferGeometry, w: number, h: number, d: number, scale = 1) {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  if (!uv) return geo;
  for (let f = 0; f < 6; f++) {
    const [du, dv] = FACE_DIMS[f](w, h, d);
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      if (idx >= uv.count) break;
      uv.setXY(idx, uv.getX(idx) * du * scale, uv.getY(idx) * dv * scale);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

export function boxGeo(w: number, h: number, d: number, uvScale = 1) {
  const g = new THREE.BoxGeometry(w, h, d);
  return scaleBoxUV(g, w, h, d, uvScale);
}

/**
 * Metric UVs: project every triangle onto its dominant axis plane and scale by
 * metres, so a chamfered box tiles a texture at exactly the same density as a
 * plain box on every face (including the bevels).
 */
export function metricUV(geo: THREE.BufferGeometry, uvScale = 1) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  // convex hulls come back without UVs: give them a buffer and fill it below
  if (!geo.attributes.uv) {
    geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    const x = pos.getX(i) * uvScale, y = pos.getY(i) * uvScale, z = pos.getZ(i) * uvScale;
    if (nx >= ny && nx >= nz) uv.setXY(i, z, y);
    else if (ny >= nx && ny >= nz) uv.setXY(i, x, z);
    else uv.setXY(i, x, y);
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Beveled box: a box whose 12 edges are cut back at 45° and whose 8 corners are
 * cut to triangles (26 faces, 44 triangles, indexed).
 *
 * Real objects never have a mathematically sharp 90° edge, and the bevel picks
 * up a specular highlight along every silhouette — it is the single cheapest
 * way to stop a primitive-built scene reading as "boxes". The hull is built
 * from 24 inset corner points, so the outer dimensions are preserved exactly
 * and collision, shadows and layout are untouched.
 *
 * Cheaper and crisper than RoundedBoxGeometry for hard surface props: 44 tris
 * against 108.
 */
/** repeated prop sizes are hulled once and cloned from here */
const chamferCache = new Map<string, THREE.BufferGeometry>();

export function chamferGeo(w: number, h: number, d: number, r = 0.03, uvScale = 1) {
  const key = `${w.toFixed(4)}|${h.toFixed(4)}|${d.toFixed(4)}|${r.toFixed(4)}|${uvScale}`;
  const hit = chamferCache.get(key);
  if (hit) return hit;
  const g = buildChamfer(w, h, d, r, uvScale);
  if (chamferCache.size < 320) chamferCache.set(key, g);
  return g;
}

function buildChamfer(w: number, h: number, d: number, r: number, uvScale: number) {
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const c = Math.max(0.0008, Math.min(r, hx * 0.6, hy * 0.6, hz * 0.6));
  const pts: THREE.Vector3[] = [];
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        pts.push(new THREE.Vector3(sx * hx, sy * (hy - c), sz * (hz - c)));
        pts.push(new THREE.Vector3(sx * (hx - c), sy * hy, sz * (hz - c)));
        pts.push(new THREE.Vector3(sx * (hx - c), sy * (hy - c), sz * hz));
      }
  const g = new ConvexGeometry(pts);
  return metricUV(mergeVertices(g), uvScale);
}

export function planeGeo(w: number, h: number, uvScale = 1) {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w * uvScale, uv.getY(i) * h * uvScale);
  return g;
}

export function cylGeo(rTop: number, rBot: number, h: number, seg = 12, uvScale = 1) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, false);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(1, h * uvScale * 2), uv.getY(i) * Math.max(1, h * uvScale));
  return g;
}

export interface Xf {
  x?: number; y?: number; z?: number;
  rx?: number; ry?: number; rz?: number;
  sx?: number; sy?: number; sz?: number;
}

const tmpObj = new THREE.Object3D();

function applyXf(m: THREE.Matrix4, o?: Xf) {
  tmpObj.position.set(o?.x ?? 0, o?.y ?? 0, o?.z ?? 0);
  tmpObj.rotation.set(o?.rx ?? 0, o?.ry ?? 0, o?.rz ?? 0);
  tmpObj.scale.set(o?.sx ?? 1, o?.sy ?? 1, o?.sz ?? 1);
  tmpObj.updateMatrix();
  m.multiply(tmpObj.matrix);
}

/**
 * Accumulates transformed geometries per material and emits one merged mesh
 * per material. Huge draw-call saver for detailed props and characters.
 */
export class Merger {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  /**
   * Every box the players can walk up to or hold gets rounded edges. Real
   * objects never have a mathematically sharp 90° edge, and the bevel picks up
   * a specular highlight along the silhouette — this is the single cheapest
   * way to stop a primitive-based scene reading as "boxes". Outer dimensions
   * are preserved exactly (the rounding is inset), so collision, shadows and
   * layout are unaffected.
   */
  autoChamfer = true;

  add(geo: THREE.BufferGeometry, mat: THREE.Material, xf?: Xf) {
    const m = new THREE.Matrix4();
    applyXf(m, xf);
    const g = geo.clone().applyMatrix4(m);
    // mergeGeometries() refuses to mix indexed and non-indexed inputs, and the
    // architectural builders emit both (ExtrudeGeometry is non-indexed). Give
    // every part a trivial index so a merged mesh can take either.
    if (!g.index) {
      const n = g.attributes.position.count;
      const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n);
      for (let i = 0; i < n; i++) idx[i] = i;
      g.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    let list = this.parts.get(mat);
    if (!list) {
      list = [];
      this.parts.set(mat, list);
    }
    list.push(g);
    return this;
  }

  addBox(w: number, h: number, d: number, mat: THREE.Material, xf?: Xf, uvScale = 1) {
    const thin = Math.min(w, h, d);
    if (this.autoChamfer && thin >= 0.06) {
      const r = Math.min(0.034, thin * 0.24);
      return this.add(chamferGeo(w, h, d, r, uvScale), mat, xf);
    }
    return this.add(boxGeo(w, h, d, uvScale), mat, xf);
  }

  addCyl(rTop: number, rBot: number, h: number, seg: number, mat: THREE.Material, xf?: Xf, uvScale = 1) {
    return this.add(cylGeo(rTop, rBot, h, seg, uvScale), mat, xf);
  }

  /** box with rounded edges — use for anything the player walks past closely */
  addChamfer(w: number, h: number, d: number, r: number, mat: THREE.Material, xf?: Xf, uvScale = 1) {
    return this.add(chamferGeo(w, h, d, r, uvScale), mat, xf);
  }

  get empty() {
    return this.parts.size === 0;
  }

  /** build into `target` (one mesh per material) */
  finish<T extends THREE.Object3D>(target: T, castShadow = true, receiveShadow = true): T {
    for (const [mat, list] of this.parts) {
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      target.add(mesh);
      if (merged !== list[0]) list[0].dispose();
    }
    this.parts.clear();
    return target;
  }
}

/** convenience: merge a list of {geo, mat, xf} into a single group */
export function buildMerged(
  parts: { geo: THREE.BufferGeometry; mat: THREE.Material; xf?: Xf }[],
  castShadow = true,
  receiveShadow = true,
) {
  const m = new Merger();
  for (const p of parts) m.add(p.geo, p.mat, p.xf);
  return m.finish(new THREE.Group(), castShadow, receiveShadow);
}
