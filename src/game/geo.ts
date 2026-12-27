/**
 * Geometry helpers: per-face UV scaling (so a shared tiling texture never
 * stretches on differently sized boxes) and a merger that collapses many
 * small detail meshes into one mesh per material, keeping draw calls low while
 * the visual detail goes up.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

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

  add(geo: THREE.BufferGeometry, mat: THREE.Material, xf?: Xf) {
    const m = new THREE.Matrix4();
    applyXf(m, xf);
    const g = geo.clone().applyMatrix4(m);
    let list = this.parts.get(mat);
    if (!list) {
      list = [];
      this.parts.set(mat, list);
    }
    list.push(g);
    return this;
  }

  addBox(w: number, h: number, d: number, mat: THREE.Material, xf?: Xf, uvScale = 1) {
    return this.add(boxGeo(w, h, d, uvScale), mat, xf);
  }

  addCyl(rTop: number, rBot: number, h: number, seg: number, mat: THREE.Material, xf?: Xf, uvScale = 1) {
    return this.add(cylGeo(rTop, rBot, h, seg, uvScale), mat, xf);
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
