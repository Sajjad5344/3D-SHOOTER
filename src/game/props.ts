/**
 * Environmental prop builders.
 *
 * Everything here is assembled from a handful of primitives but reads as a
 * believable object: crates with steel corner brackets, drums with rolling
 * hoops, jersey barriers with a proper profile, palms with bent fronds.
 * Repeated items are merged per material or instanced, so hundreds of details
 * cost only a few draw calls.
 */
import * as THREE from "three";
import { wind } from "./anim";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { Merger, boxGeo, chamferGeo, cylGeo, planeGeo } from "./geo";
import {
  brass, burlap, cloth, concrete, contactShadowMaterial, crateWood, crateWoodDark, decalMaterial,
  frond as frondMat, glass, glow, grass as grassMat, gunmetal, paintedMetal, palmBark, plaster,
  polymer, rock as rockMat, rockPale, rustedMetal, shrub as shrubMat, tinted,
} from "./materials";
import {
  bulletHoleTex, crackTex, mulberry32, scorchTex, softCircleTex, stainTex,
} from "./textures";

/** merge a batch of primitives into one mesh per material */
export function merged(build: (m: Merger) => void, cast = true, receive = true) {
  const m = new Merger();
  build(m);
  return m.finish(new THREE.Group(), cast, receive);
}

function mergeAll(parts: THREE.BufferGeometry[]) {
  return mergeGeometries(parts, false) ?? parts[0];
}

/* ------------------------------------------------------------------ *
 * decal batching (ground stains, cracks, impacts, contact shadows)
 * ------------------------------------------------------------------ */

/**
 * Collects many flat quads that share one material and merges them into a
 * single mesh, so surface detail costs one draw call instead of dozens.
 */
export class DecalBatch {
  private geos: THREE.BufferGeometry[] = [];
  constructor(private mat: THREE.Material, private order = 2) {}

  addOnGround(x: number, z: number, w: number, d = w, y = 0.018, rotY = 0) {
    const g = new THREE.PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2);
    if (rotY) g.rotateY(rotY);
    g.translate(x, y, z);
    this.geos.push(g);
    return this;
  }

  /** quad lying against a wall; `rotY` = 0 faces +z */
  addOnWall(x: number, y: number, z: number, w: number, h = w, rotY = 0) {
    const g = new THREE.PlaneGeometry(w, h);
    g.rotateY(rotY);
    g.translate(x, y, z);
    this.geos.push(g);
    return this;
  }

  build(): THREE.Mesh | null {
    if (!this.geos.length) return null;
    const geo = mergeGeometries(this.geos, false);
    for (const g of this.geos) g.dispose();
    this.geos = [];
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.renderOrder = this.order;
    mesh.receiveShadow = false;
    return mesh;
  }
}

export const decalMaterialFor = (kind: "stain" | "crack" | "scorch" | "hole", opacity = 1) => {
  const tex = kind === "stain" ? stainTex() : kind === "crack" ? crackTex() : kind === "scorch" ? scorchTex() : bulletHoleTex();
  return decalMaterial(tex, opacity);
};

export const shadowMaterial = () => {
  const m = contactShadowMaterial(0.4);
  m.map = softCircleTex();
  return m;
};

/* ------------------------------------------------------------------ *
 * static batching
 * ------------------------------------------------------------------ */

/**
 * Collapses every static mesh under `root` into one mesh per material
 * (instanced meshes and transparent surfaces are preserved). The whole
 * battlefield therefore renders in a couple of dozen draw calls instead of
 * several hundred, which is what lets us afford all the extra detail.
 * `root` must sit at the world origin.
 */
export function mergeStatic(root: THREE.Group, cast = true, receive = true) {
  root.updateMatrixWorld(true);
  const batches = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  const keep: { obj: THREE.Object3D; matrix: THREE.Matrix4 }[] = [];

  root.traverse((o) => {
    const inst = o as THREE.InstancedMesh;
    const pts = o as THREE.Points;
    const spr = o as THREE.Sprite;
    if (inst.isInstancedMesh || pts.isPoints || spr.isSprite) {
      keep.push({ obj: o, matrix: o.matrixWorld.clone() });
      return;
    }
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const mat = mesh.material;
    if (Array.isArray(mat) || !mat || (mat as THREE.Material).transparent) return;
    const key = mat.uuid + (mesh.geometry.index ? "i" : "n");
    let batch = batches.get(key);
    if (!batch) {
      batch = { mat, geos: [] };
      batches.set(key, batch);
    }
    batch.geos.push(mesh.geometry.clone().applyMatrix4(mesh.matrixWorld));
  });

  for (const child of [...root.children]) root.remove(child);
  for (const k of keep) {
    k.matrix.decompose(k.obj.position, k.obj.quaternion, k.obj.scale);
    root.add(k.obj);
  }
  for (const { mat, geos } of batches.values()) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    root.add(mesh);
    if (merged !== geos[0]) for (const g of geos) g.dispose();
  }
  return root;
}

/* ------------------------------------------------------------------ *
 * crates
 * ------------------------------------------------------------------ */

/** wooden crate with steel corner brackets and a lid; origin at the base */
export function makeCrate(w: number, h: number, d: number, dark = false) {
  const wood = dark ? crateWoodDark() : crateWood();
  const steel = paintedMetal();
  return merged((m) => {
    m.addBox(w * 0.97, h * 0.97, d * 0.97, wood, { y: h * 0.5 }, 1.15);
    // lid plank + rim
    m.addBox(w * 1.02, 0.06, d * 1.02, wood, { y: h + 0.03 }, 1.15);
    // vertical corner posts
    const t = 0.07;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        m.addBox(t, h, t, steel, { x: sx * (w / 2 - t / 2), y: h / 2, z: sz * (d / 2 - t / 2) }, 1.4);
    // horizontal steel straps
    for (const sy of [0.08, h - 0.08]) {
      m.addBox(w + 0.012, 0.05, d + 0.012, steel, { y: sy }, 1.4);
    }
    // side band
    for (const sx of [-1, 1]) m.addBox(0.028, h * 0.86, d + 0.014, steel, { x: sx * w * 0.235, y: h / 2 }, 1.4);
  });
}

/* ------------------------------------------------------------------ *
 * oil drums
 * ------------------------------------------------------------------ */

export function makeDrum(rusty = true, r = 0.3) {
  const metal = rusty ? rustedMetal() : paintedMetal();
  const h = r * 2.95;
  return merged((m) => {
    m.addCyl(r, r, h, 16, metal, { y: h / 2 }, 1.5);
    // rolling hoops
    m.addCyl(r * 1.05, r * 1.05, 0.055, 16, gunmetal(), { y: h * 0.68 }, 1.5);
    m.addCyl(r * 1.05, r * 1.05, 0.055, 16, gunmetal(), { y: h * 0.3 }, 1.5);
    // rims and lid
    m.addCyl(r * 1.02, r * 1.02, 0.04, 16, gunmetal(), { y: h - 0.02 }, 1.5);
    m.addCyl(r * 1.02, r * 1.02, 0.04, 16, gunmetal(), { y: 0.02 }, 1.5);
    m.addCyl(r * 0.94, r * 0.94, 0.03, 16, metal, { y: h + 0.005 }, 1.5);
    m.addCyl(r * 0.2, r * 0.2, 0.04, 8, gunmetal(), { x: r * 0.5, y: h + 0.03, z: r * 0.15 });
  });
}

/* ------------------------------------------------------------------ *
 * sandbags
 * ------------------------------------------------------------------ */

/** stacked sandbag wall; w along x */
export function makeSandbagWall(w: number, rows = 3, seed = 1) {
  const rnd = mulberry32(seed);
  const bagW = 0.62, bagH = 0.22, bagD = 0.36;
  return merged((m) => {
    for (let r = 0; r < rows; r++) {
      const count = Math.max(2, Math.round(w / bagW));
      const offset = (r % 2 ? 0.5 : 0) + (rnd() - 0.5) * 0.12;
      for (let i = 0; i < count; i++) {
        const x = -w / 2 + (i + 0.5) * (w / count) + ((offset % 1) - 0.5) * (w / count) * 0.9;
        const y = bagH * (r + 0.62) + (rnd() - 0.5) * 0.02;
        m.add(new THREE.SphereGeometry(0.5, 10, 7), burlap(), {
          x, y,
          z: (rnd() - 0.5) * 0.07,
          sx: bagW, sy: bagH * 1.5, sz: bagD,
          ry: (rnd() - 0.5) * 0.26,
          rz: (rnd() - 0.5) * 0.08,
        });
      }
    }
  });
}

/* ------------------------------------------------------------------ *
 * concrete jersey barrier
 * ------------------------------------------------------------------ */

export function makeJerseyBarrier(w: number, h = 1.2, d = 0.8) {
  return merged((m) => {
    const profile = [
      { y: 0.0, w: 1.0 },
      { y: 0.22, w: 0.86 },
      { y: 0.55, w: 0.62 },
      { y: 0.95, w: 0.46 },
      { y: 1.0, w: 0.4 },
    ];
    for (let i = 0; i < profile.length - 1; i++) {
      const a = profile[i], b = profile[i + 1];
      const hh = (b.y - a.y) * h;
      m.addBox(w, hh, ((a.w + b.w) / 2) * d, concrete(), { y: a.y * h + hh / 2 }, 0.8);
    }
    m.addBox(w, 0.05, 0.42 * d, concrete(), { y: h + 0.02 }, 0.8);
    // hazard stripe plates
    for (const s of [-0.28, 0.28]) {
      m.addBox(w * 0.94, 0.15, 0.02, paintedMetal(), { y: h * 0.78, z: s * d }, 1.6);
    }
  });
}

/* ------------------------------------------------------------------ *
 * pallets, planks, tyres, ammo boxes
 * ------------------------------------------------------------------ */

export function makePallet() {
  return merged((m) => {
    const w = 1.2, d = 0.9;
    for (let i = 0; i < 7; i++) {
      m.addBox(w, 0.035, 0.11, crateWoodDark(), { y: 0.16, z: -d / 2 + 0.07 + i * ((d - 0.14) / 6) }, 1.6);
    }
    for (const x of [-w / 2 + 0.09, 0, w / 2 - 0.09]) {
      m.addBox(0.1, 0.1, d, crateWood(), { x, y: 0.08 }, 1.6);
      for (const z of [-d / 2 + 0.08, d / 2 - 0.08]) {
        m.addBox(0.13, 0.14, 0.14, crateWood(), { x, y: 0.07, z }, 1.6);
      }
    }
    m.addBox(w, 0.03, d * 0.9, crateWoodDark(), { y: 0.015 }, 1.4);
  });
}

/** a couple of loose boards lying flat (keep them low so they never block movement) */
export function makePlanks(len = 1.8) {
  const g = merged((m) => {
    m.addBox(len, 0.045, 0.24, crateWood(), { y: 0.022, rz: 0.01 }, 1.5);
    m.addBox(len * 0.8, 0.045, 0.22, crateWoodDark(), { y: 0.07, x: len * 0.08, ry: 0.16 }, 1.5);
  });
  return g;
}

export function makeTyre() {
  const g = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.13, 8, 16), polymer());
  tyre.rotation.x = Math.PI / 2;
  tyre.position.y = 0.13;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.09, 12), gunmetal());
  hub.position.y = 0.13;
  g.add(tyre, hub);
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

export function makeAmmoBox(w = 0.5, h = 0.24, d = 0.28) {
  return merged((m) => {
    m.addBox(w, h, d, paintedMetal(), { y: h / 2 }, 1.6);
    m.addBox(w * 1.02, 0.03, d * 0.95, gunmetal(), { y: h }, 1.6);
    m.addBox(w * 0.28, 0.025, d * 0.18, gunmetal(), { y: h + 0.025 }, 1.6);
    m.addBox(0.09, 0.02, d * 0.98, gunmetal(), { y: h * 0.55 }, 1.6);
  });
}

/* ------------------------------------------------------------------ *
 * fragmentation grenade (thrown projectile)
 * ------------------------------------------------------------------ */

export function makeGrenade() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), paintedMetal());
  body.scale.y = 1.25;
  body.castShadow = true;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.086, 0.086, 0.05, 12, 1, true), brass());
  band.position.y = 0.02;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.06, 8), gunmetal());
  neck.position.y = 0.12;
  const lever = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.11, 0.03), gunmetal());
  lever.position.set(0.055, 0.08, 0);
  lever.rotation.z = 0.2;
  const pin = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.006, 6, 10), brass());
  pin.position.set(0.05, 0.15, 0);
  pin.rotation.y = Math.PI / 2;
  g.add(body, band, neck, lever, pin);
  return g;
}

/* ------------------------------------------------------------------ *
 * rubble
 * ------------------------------------------------------------------ */

export function makeRubble(w: number, seed = 3, count = 12) {
  const rnd = mulberry32(seed);
  return merged((m) => {
    for (let i = 0; i < count; i++) {
      const s = 0.1 + rnd() * 0.3;
      const mat = rnd() > 0.35 ? concrete() : plaster();
      m.add(boxGeo(s, s * (0.5 + rnd() * 0.6), s * (0.7 + rnd() * 0.5), 2.2), mat, {
        x: (rnd() - 0.5) * w,
        y: s * 0.3 + rnd() * 0.05,
        z: (rnd() - 0.5) * w * 0.6,
        rx: rnd() * 0.6, ry: rnd() * Math.PI, rz: rnd() * 0.6,
      });
    }
  });
}

/* ------------------------------------------------------------------ *
 * vegetation
 * ------------------------------------------------------------------ */

/** bent palm frond card; spine along +y, base at the origin */
function frondGeo(len: number, wid: number) {
  const g = new THREE.PlaneGeometry(wid, len, 1, 8);
  g.translate(0, len / 2, 0);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    // clamp: plane UVs can land a hair below 0 and Math.pow(<0, 2.1) is NaN
    const t = Math.min(1, Math.max(0, pos.getY(i) / len)); // 0 base -> 1 tip
    pos.setZ(i, -Math.pow(t, 2.1) * len * 0.34);
    pos.setX(i, pos.getX(i) * (1 - Math.pow(t, 3) * 0.4));
  }
  g.computeVertexNormals();
  return g;
}

let palmCache: { trunk: THREE.BufferGeometry; crown: THREE.BufferGeometry } | null = null;
function palmGeometry() {
  if (palmCache) return palmCache;
  const rnd = mulberry32(9182);

  const segs = 7;
  let lean = 0;
  const trunkParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < segs; i++) {
    const t = i / segs;
    const h = 1.5;
    lean += 0.035 + t * 0.02;
    const geo = new THREE.CylinderGeometry(0.2 - t * 0.03, 0.28 - t * 0.04, h, 9, 1);
    geo.translate(lean * 1.9, h / 2 + i * h * 0.98, 0);
    geo.rotateZ(-lean * 0.55);
    trunkParts.push(geo);
  }
  // flared base with a few dead boot roots
  {
    const geo = new THREE.CylinderGeometry(0.3, 0.55, 0.5, 10, 1);
    geo.translate(0, 0.22, 0);
    trunkParts.push(geo);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const g2 = new THREE.BoxGeometry(0.12, 0.1, 0.5);
      const o = new THREE.Object3D();
      o.position.set(Math.cos(a) * 0.35, 0.1, Math.sin(a) * 0.35);
      o.rotation.set(-0.25, -a, 0);
      o.updateMatrix();
      trunkParts.push(g2.applyMatrix4(o.matrix));
    }
  }
  const trunk = mergeAll(trunkParts);

  const topX = lean * 1.9;
  const topY = segs * 1.5 * 0.98;
  const crownParts: THREE.BufferGeometry[] = [];
  const fronds = 11;
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + rnd() * 0.25;
    const len = 4.3 + rnd() * 1.4;
    const geo = frondGeo(len, 1.7);
    const tilt = 0.5 + rnd() * 0.5;
    const base = new THREE.Object3D();
    base.position.set(topX, topY, 0);
    base.rotation.y = -a;
    base.updateMatrix();
    const inner = new THREE.Object3D();
    inner.rotation.x = -Math.PI / 2 + tilt;
    inner.rotation.z = (rnd() - 0.5) * 0.3;
    inner.updateMatrix();
    crownParts.push(geo.applyMatrix4(base.matrix.clone().multiply(inner.matrix)));
  }
  // coconuts
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const geo = new THREE.SphereGeometry(0.14, 8, 6);
    geo.translate(topX + Math.cos(a) * 0.3, topY - 0.22, Math.sin(a) * 0.3);
    crownParts.push(geo);
  }
  const crown = mergeAll(crownParts);
  palmCache = { trunk, crown };
  return palmCache;
}

interface Placement { x: number; z: number; s: number; ry: number; y?: number }
type Place = (i: number, rnd: () => number) => Placement | null;

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], cast: boolean, receive: boolean) {
  const im = new THREE.InstancedMesh(geo, mat, mats.length);
  mats.forEach((m, i) => im.setMatrixAt(i, m));
  im.instanceMatrix.needsUpdate = true;
  im.castShadow = cast;
  im.receiveShadow = receive;
  im.computeBoundingSphere();
  return im;
}

/** instanced palm grove */
export function palmGrove(place: Place, count: number, seed = 4) {
  const group = new THREE.Group();
  const { trunk, crown } = palmGeometry();
  const rnd = mulberry32(seed);
  const mats: THREE.Matrix4[] = [];
  for (let i = 0; i < count; i++) {
    const p = place(i, rnd);
    if (!p) continue;
    const o = new THREE.Object3D();
    o.position.set(p.x, p.y ?? 0, p.z);
    o.rotation.y = p.ry;
    o.scale.setScalar(p.s);
    o.updateMatrix();
    mats.push(o.matrix);
  }
  if (!mats.length) return group;
  group.add(instanced(trunk, palmBark(), mats, true, true));
  group.add(instanced(crown, frondMat(), mats, true, false));
  return group;
}

function crossCards(w: number, h: number) {
  const a = planeGeo(w, h);
  a.translate(0, h / 2, 0);
  const b = a.clone();
  b.rotateY(Math.PI / 2);
  return mergeAll([a, b]);
}

export function grassField(place: Place, count: number, seed = 8) {
  const geo = crossCards(0.66, 0.6);
  const rnd = mulberry32(seed);
  const mats: THREE.Matrix4[] = [];
  for (let i = 0; i < count; i++) {
    const p = place(i, rnd);
    if (!p) continue;
    const o = new THREE.Object3D();
    o.position.set(p.x, p.y ?? 0, p.z);
    o.rotation.y = p.ry;
    o.scale.setScalar(p.s);
    o.updateMatrix();
    mats.push(o.matrix);
  }
  if (!mats.length) return new THREE.Group();
  return instanced(geo, grassMat(), mats, false, false);
}

export function shrubField(place: Place, count: number, seed = 12) {
  const geo = crossCards(1.2, 0.85);
  const rnd = mulberry32(seed);
  const mats: THREE.Matrix4[] = [];
  for (let i = 0; i < count; i++) {
    const p = place(i, rnd);
    if (!p) continue;
    const o = new THREE.Object3D();
    o.position.set(p.x, p.y ?? 0, p.z);
    o.rotation.y = p.ry;
    o.scale.setScalar(p.s);
    o.updateMatrix();
    mats.push(o.matrix);
  }
  if (!mats.length) return new THREE.Group();
  return instanced(geo, shrubMat(), mats, true, false);
}

/* ------------------------------------------------------------------ *
 * rocks & pebbles
 * ------------------------------------------------------------------ */

/** lumpy low-poly rock, roughly 1m across before scaling */
export function rockGeo(seed: number, detail = 1) {
  const g = new THREE.IcosahedronGeometry(0.5, detail);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const rnd = mulberry32(seed);
  const scale = 0.55 + rnd() * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n =
      Math.sin(x * 4.1 + seed) * 0.14 +
      Math.cos(y * 5.3 + seed * 1.7) * 0.12 +
      Math.sin(z * 3.7 - seed) * 0.1;
    const k = 1 + n;
    pos.setXYZ(i, x * k * scale, y * k * scale * 0.78, z * k * scale);
  }
  g.computeVertexNormals();
  return g;
}

export function rockField(place: Place, count: number, seed = 21, pale = false) {
  const rnd = mulberry32(seed);
  const geos = [rockGeo(seed), rockGeo(seed + 7), rockGeo(seed + 13)];
  const buckets: THREE.Matrix4[][] = [[], [], []];
  for (let i = 0; i < count; i++) {
    const p = place(i, rnd);
    if (!p) continue;
    const o = new THREE.Object3D();
    o.position.set(p.x, p.y ?? 0, p.z);
    o.rotation.set(0, p.ry, (rnd() - 0.5) * 0.4);
    o.scale.setScalar(p.s);
    o.updateMatrix();
    buckets[i % 3].push(o.matrix);
  }
  const grp = new THREE.Group();
  const mat = pale ? rockPale() : rockMat();
  buckets.forEach((mats, i) => {
    if (mats.length) grp.add(instanced(geos[i], mat, mats, true, true));
  });
  return grp;
}

export function pebbleField(place: Place, count: number, seed = 33) {
  const geo = rockGeo(seed, 0);
  const rnd = mulberry32(seed);
  const mats: THREE.Matrix4[] = [];
  for (let i = 0; i < count; i++) {
    const p = place(i, rnd);
    if (!p) continue;
    const o = new THREE.Object3D();
    o.position.set(p.x, 0.005, p.z);
    o.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    o.scale.setScalar(p.s);
    o.updateMatrix();
    mats.push(o.matrix);
  }
  if (!mats.length) return new THREE.Group();
  return instanced(geo, rockPale(), mats, false, true);
}

/* ------------------------------------------------------------------ *
 * architectural details that glue onto existing walls
 * ------------------------------------------------------------------ */

/** recessed window with stone frame, sill, mullions and shutters */
export function makeWindow(w = 1.1, h = 1.5, shutterColor = 0x4c6b57) {
  const g = new THREE.Group();
  g.add(
    merged((m) => {
      m.addBox(w, h, 0.06, polymer(), { z: -0.14 }); // dark interior
      m.addBox(w + 0.26, 0.14, 0.18, plaster(), { y: h / 2 + 0.07, z: 0.01 }, 1.2);
      m.addBox(w + 0.26, 0.14, 0.18, plaster(), { y: -h / 2 - 0.07, z: 0.01 }, 1.2);
      m.addBox(0.14, h + 0.28, 0.18, plaster(), { x: -w / 2 - 0.07, z: 0.01 }, 1.2);
      m.addBox(0.14, h + 0.28, 0.18, plaster(), { x: w / 2 + 0.07, z: 0.01 }, 1.2);
      m.addBox(w + 0.56, 0.1, 0.3, concrete(), { y: -h / 2 - 0.18, z: 0.1 }, 1.4);
      m.addBox(0.05, h, 0.05, gunmetal(), { z: -0.08 });
      m.addBox(w, 0.05, 0.05, gunmetal(), { z: -0.08 });
    }),
  );
  // glazed pane: a smooth dielectric reflection over the dark interior reads
  // as real glass from any angle, and it picks up the sky through PMREM
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glass(0x2c3a42, 0.26));
  pane.position.set(0, 0, -0.085);
  pane.renderOrder = 2;
  g.add(pane);
  const shutter = tinted(crateWoodDark(), "shutter" + shutterColor, shutterColor);
  for (const s of [-1, 1]) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w * 0.48, h * 0.94, 0.05), shutter);
    mesh.position.set(s * (w * 0.76), 0, 0.07);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  return g;
}

/** a run of conduit / pipe along a wall */
export function makePipe(len: number, r = 0.05) {
  return merged((m) => {
    m.addCyl(r, r, len, 8, gunmetal(), { rz: Math.PI / 2 }, 3);
    for (const s of [-0.38, 0, 0.38]) m.addBox(0.07, 0.07, 0.16, gunmetal(), { x: s * len, z: -0.05 });
  });
}

/** warm wall lantern (emissive core only, no dynamic light) */
/** lantern glass materials, pulsed together by updateLanterns() */
const lanternGlows: { mat: THREE.MeshBasicMaterial; phase: number }[] = [];

export function updateLanterns(t: number) {
  for (const l of lanternGlows) {
    // flame flicker, kept above 1.0 in linear space so the core stays a
    // blown-out HDR light and the bloom pass grows the halo for us
    const f = 0.9 + 0.08 * Math.sin(t * 2.6 + l.phase) + 0.04 * Math.sin(t * 7.1 + l.phase * 2.3);
    const k = 2.9 * f;
    l.mat.color.setRGB(1.0 * k, 0.78 * k, 0.5 * k);
  }
}

export function makeLantern() {
  const g = new THREE.Group();
  g.add(
    merged((m) => {
      m.addBox(0.16, 0.26, 0.16, gunmetal());
      m.addBox(0.22, 0.04, 0.22, gunmetal(), { y: 0.15 });
      m.addBox(0.06, 0.18, 0.06, gunmetal(), { y: -0.2 });
      m.addBox(0.3, 0.03, 0.06, gunmetal(), { y: 0.28, z: -0.14 });
    }),
  );
  const glowMat = glow(0xffc078, 2.9).clone();
  glowMat.toneMapped = false;
  lanternGlows.push({ mat: glowMat, phase: Math.random() * 6.28 });
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.16, 0.1), glowMat);
  g.add(core);
  // thin glass panes around the core catch the sky and sell the housing;
  // all four sides are merged so a lantern still costs a single extra draw call
  const sides: THREE.BufferGeometry[] = [];
  for (const [x, z, rot] of [
    [0.082, 0, Math.PI / 2], [-0.082, 0, Math.PI / 2], [0, 0.082, 0], [0, -0.082, Math.PI],
  ] as const) {
    const q = new THREE.PlaneGeometry(0.15, 0.235);
    q.rotateY(rot);
    q.translate(x, 0, z);
    sides.push(q);
  }
  const panes = new THREE.Mesh(mergeAll(sides), glass(0x2a1e12, 0.3));
  panes.renderOrder = 2;
  g.add(panes);
  return g;
}

/**
 * Cloth banner on a pole. The cloth is a small CPU-animated grid: the pole
 * edge is pinned and the free edge whips with the wind gust, which reads as
 * real fabric without a single draw call of extra cost.
 */
export function makeFlag(color = 0x9b2c2c, w = 1.7, h = 1.05) {
  const g = new THREE.Group();
  g.add(
    merged((m) => {
      m.addCyl(0.035, 0.05, 4.2, 8, gunmetal(), { y: 2.1 });
      m.addCyl(0.085, 0.105, 0.18, 8, gunmetal(), { y: 4.25 });
      m.addBox(0.06, 0.06, 0.06, gunmetal(), { y: 4.37 });
    }),
  );
  const geo = new THREE.PlaneGeometry(w, h, 12, 6);
  geo.translate(w / 2, 0, 0); // pole edge sits on the pole
  const attr = geo.attributes.position as THREE.BufferAttribute;
  const base = Float32Array.from(attr.array as Float32Array);
  const mat = cloth(color).clone();
  mat.side = THREE.DoubleSide;
  mat.roughness = 0.93;
  mat.metalness = 0;
  const banner = new THREE.Mesh(geo, mat);
  banner.position.set(0.02, 3.7 - h / 2, 0);
  banner.castShadow = true;
  banner.receiveShadow = true;
  g.add(banner);
  let frame = 0;
  const update = (t: number) => {
    const arr = attr.array as Float32Array;
    const gust = wind.gust;
    for (let i = 0; i < attr.count; i++) {
      const i3 = i * 3;
      const x = base[i3];
      const y = base[i3 + 1];
      const k = x / w; // 0 at the pole → 1 at the free edge
      const wave =
        Math.sin(x * 2.9 - t * 6.1) * 0.55 +
        Math.sin(x * 5.1 - t * 8.6 + y * 1.9) * 0.3 +
        Math.sin(x * 1.3 - t * 2.2) * 0.15;
      arr[i3] = x * (1 - 0.05 * gust * Math.abs(wave) * k);
      arr[i3 + 1] = y + wave * 0.075 * k * gust;
      arr[i3 + 2] = wave * 0.24 * k * gust + Math.sin(t * 1.6) * 0.04 * k;
    }
    attr.needsUpdate = true;
    if ((frame++ & 1) === 0) geo.computeVertexNormals();
  };
  return { group: g, update };
}

/** hanging canvas awning above a doorway */
export function makeAwning(w: number, depth: number, color = 0xc8b48d) {
  const geo = new THREE.PlaneGeometry(w, depth, 1, 3);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getX(i) + w / 2) / w;
    pos.setZ(i, Math.sin(t * Math.PI) * 0.1);
  }
  geo.computeVertexNormals();
  geo.rotateX(-0.32);
  geo.translate(0, 0, depth * 0.45);
  const canvasMat = cloth(color).clone();
  canvasMat.side = THREE.DoubleSide;
  const m = new THREE.Mesh(geo, canvasMat);
  m.castShadow = true;
  const g = new THREE.Group();
  g.add(m);
  g.add(
    merged((p) => {
      for (const s of [-1, 1]) {
        p.addCyl(0.03, 0.03, depth * 0.95, 6, gunmetal(), {
          x: s * (w / 2 - 0.06), y: -0.14, z: depth * 0.45, rx: Math.PI / 2 - 0.32,
        });
      }
    }),
  );
  return g;
}

/* ------------------------------------------------------------------ *
 * distant scenery: dunes + mesa silhouettes
 * ------------------------------------------------------------------ */

export function distantScenery(radius = 130) {
  const group = new THREE.Group();
  const rnd = mulberry32(4711);
  const hillMat = new THREE.MeshStandardMaterial({ color: 0xbb9769, roughness: 1, metalness: 0 });
  const mesaMat = new THREE.MeshStandardMaterial({ color: 0xa17a55, roughness: 1, metalness: 0, flatShading: true });

  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + rnd() * 0.12;
    const r = radius * (0.8 + rnd() * 0.5);
    const w = 26 + rnd() * 40;
    const geo = new THREE.SphereGeometry(w, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < pos.count; k++) {
      const y = pos.getY(k);
      if (y > 0.01) pos.setY(k, y * (0.35 + rnd() * 0.5));
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, hillMat);
    mesh.position.set(Math.cos(a) * r, -1.5, Math.sin(a) * r);
    group.add(mesh);
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.4;
    const r = radius * 1.5;
    const h = 22 + rnd() * 26;
    const geo = new THREE.CylinderGeometry(14 + rnd() * 10, 22 + rnd() * 14, h, 6, 1);
    const mesh = new THREE.Mesh(geo, mesaMat);
    mesh.position.set(Math.cos(a) * r, h / 2 - 4, Math.sin(a) * r);
    mesh.rotation.y = rnd() * Math.PI;
    group.add(mesh);
  }
  group.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  return group;
}


/* ================================================================== *
 * distant town — the skyline beyond the arena walls
 * ================================================================== */

/**
 * Beyond the boundary wall the world used to stop at dunes. This adds a hazy
 * low-rise town: flat-roofed blocks with parapets and stair bulkheads, a couple
 * of domes and a minaret, water tanks, a radio mast and some ruined shells.
 * Everything is unlit-by-shadow-casting and fogged by the scene fog, so it
 * reads as depth rather than as more level geometry.
 */
export function distantTown(radius = 58) {
  const group = new THREE.Group();
  const rnd = mulberry32(9001);
  const plasterA = new THREE.MeshStandardMaterial({ color: 0xc9b291, roughness: 1, metalness: 0 });
  const plasterB = new THREE.MeshStandardMaterial({ color: 0xb9a184, roughness: 1, metalness: 0 });
  const plasterC = new THREE.MeshStandardMaterial({ color: 0xd3bf9d, roughness: 1, metalness: 0 });
  const shadeMat = new THREE.MeshStandardMaterial({ color: 0x6d6152, roughness: 1, metalness: 0, flatShading: true });
  const domeMat = new THREE.MeshStandardMaterial({ color: 0x8d8a76, roughness: 0.9, metalness: 0.05, flatShading: true });
  const mats = [plasterA, plasterB, plasterC];

  const block = (x: number, z: number, w: number, d: number, h: number, mat: THREE.Material, ry: number) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(chamferGeo(w, h, d, 0.06, 0.4), mat);
    body.position.y = h / 2;
    g.add(body);
    // parapet
    const rim = new THREE.Mesh(chamferGeo(w + 0.24, 0.34, d + 0.24, 0.05, 0.4), shadeMat);
    rim.position.y = h + 0.1;
    g.add(rim);
    // roof bulkhead / stair hut
    if (rnd() > 0.45) {
      const hut = new THREE.Mesh(chamferGeo(w * 0.32, 1.1, d * 0.32, 0.05, 0.5), mat);
      hut.position.set((rnd() - 0.5) * w * 0.4, h + 0.5, (rnd() - 0.5) * d * 0.4);
      g.add(hut);
    }
    // rooftop water tank
    if (rnd() > 0.55) {
      const tank = new THREE.Mesh(cylGeo(0.55, 0.55, 1.1, 10, 0.6), shadeMat);
      tank.position.set((rnd() - 0.5) * w * 0.5, h + 0.9, (rnd() - 0.5) * d * 0.5);
      g.add(tank);
    }
    // awning-ish ledge over the ground floor
    if (rnd() > 0.5) {
      const ledge = new THREE.Mesh(chamferGeo(w * 0.8, 0.14, d + 0.6, 0.04, 0.5), shadeMat);
      ledge.position.set(0, 2.4, 0);
      g.add(ledge);
    }
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    return g;
  };

  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2 + (rnd() - 0.5) * 0.12;
    const r = radius + rnd() * 30;
    const w = 5 + rnd() * 9;
    const d = 4 + rnd() * 8;
    // never let a block reach the arena wall: keep the whole footprint clear
    if (r - Math.max(w, d) * 0.75 < radius * 0.72) continue;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = 3.6 + rnd() * 9;
    group.add(block(x, z, w, d, h, mats[i % mats.length], rnd() * Math.PI));
  }

  // a minaret with a dome, the landmark that gives the skyline a centre
  {
    const a = 0.9;
    const r = radius + 22;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const base = new THREE.Mesh(cylGeo(2.6, 3.1, 9, 10, 0.4), plasterC);
    base.position.set(x, 4.5, z);
    group.add(base);
    const shaft = new THREE.Mesh(cylGeo(1.7, 2.1, 12, 10, 0.4), plasterA);
    shaft.position.set(x, 15, z);
    group.add(shaft);
    const gallery = new THREE.Mesh(cylGeo(2.5, 2.5, 0.7, 12, 0.5), domeMat);
    gallery.position.set(x, 21.2, z);
    group.add(gallery);
    const top = new THREE.Mesh(cylGeo(1.1, 1.5, 3.2, 10, 0.5), plasterA);
    top.position.set(x, 23.2, z);
    group.add(top);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.5, 3.4, 10), domeMat);
    cap.position.set(x, 26.5, z);
    group.add(cap);
  }
  // two domed halls
  for (const [a, r, s] of [[2.6, radius + 30, 1.0], [4.4, radius + 26, 0.75]] as [number, number, number][]) {
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const hall = new THREE.Mesh(chamferGeo(14 * s, 6 * s, 12 * s, 0.08, 0.3), plasterB);
    hall.position.set(x, 3 * s, z);
    group.add(hall);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(6.2 * s, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
    dome.position.set(x, 6 * s, z);
    group.add(dome);
  }
  // radio mast on the far side
  {
    const x = Math.cos(5.4) * (radius + 18);
    const z = Math.sin(5.4) * (radius + 18);
    const mast = new THREE.Mesh(cylGeo(0.16, 0.4, 22, 6, 0.4), shadeMat);
    mast.position.set(x, 11, z);
    group.add(mast);
    for (let i = 0; i < 4; i++) {
      const arm = new THREE.Mesh(boxGeo(3.2 - i * 0.5, 0.12, 0.12, 1), shadeMat);
      arm.position.set(x, 12 + i * 2.4, z);
      group.add(arm);
    }
  }
  // ruined shells closer in, poking above the wall line
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.55;
    const r = radius * 0.98 + rnd() * 10;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const w = 4 + rnd() * 5;
    const h = 4.4 + rnd() * 2.6;
    const shell = new THREE.Mesh(chamferGeo(w, h, w * 0.8, 0.05, 0.5), i % 2 ? plasterB : plasterA);
    shell.position.set(x, h / 2, z);
    shell.rotation.y = rnd() * Math.PI;
    group.add(shell);
    // broken upper floor: a short wall on one corner
    const stub = new THREE.Mesh(chamferGeo(w * 0.5, 1.4, 0.3, 0.04, 0.5), shadeMat);
    stub.position.set(x, h + 0.7, z);
    stub.rotation.y = shell.rotation.y;
    group.add(stub);
  }

  group.traverse((o) => {
    o.castShadow = false;
    o.receiveShadow = false;
  });
  return group;
}

/* ================================================================== *
 * wind-blown sand drift
 * ================================================================== */

const driftCache = new Map<string, THREE.BufferGeometry>();

/**
 * Sand banked against a wall: a dome whose rim is pushed outward by noise, so it
 * feathers into the ground instead of reading as a smooth pale blob.
 */
export function driftGeo(radius: number, height: number, seed = 1): THREE.BufferGeometry {
  const key = `${radius.toFixed(2)}|${height.toFixed(2)}|${seed}`;
  const hit = driftCache.get(key);
  if (hit) return hit;
  const geo = new THREE.SphereGeometry(radius, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const rnd = mulberry32(seed * 7919 + 13);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const d = Math.hypot(x, z) / radius;
    // feather the rim, rumple the surface
    const rim = Math.max(0, 1 - d * d);
    const n = 0.82 + rnd() * 0.36;
    pos.setXYZ(i, x * n, y * height * (0.55 + 0.45 * rim) * (0.7 + rnd() * 0.6), z * n);
  }
  geo.computeVertexNormals();
  if (driftCache.size < 80) driftCache.set(key, geo);
  return geo;
}
