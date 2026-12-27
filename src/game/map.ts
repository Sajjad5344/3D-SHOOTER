import * as THREE from "three";
import { boxGeo, Merger } from "./geo";
import { crateWood, crateWoodDark } from "./materials";
import {
  brick, concrete, concreteDark, groundSand, outerSand, plaster,
  sandstone, sandstoneDark,
} from "./materials";
import {
  DecalBatch, decalMaterialFor, distantScenery, grassField, makeAmmoBox,
  makeAwning, makeCrate, makeDrum, makeJerseyBarrier, makeLantern, makePallet, makePipe,
  makeFlag, makePlanks, makeRubble, makeSandbagWall, makeTyre, makeWindow, mergeStatic, palmGrove,
  updateLanterns,
  pebbleField, rockField, shadowMaterial, shrubField,
} from "./props";
import { mulberry32 } from "./textures";

export const HALF = 32;
/** decorative flag poles standing on the boundary walls */
const WALL_FLAGS: [number, number][] = [
  [-32.5, -32.5], [32.5, -32.5], [-32.5, 32.5], [32.5, 32.5], [-32.5, 0], [32.5, 0],
];

export interface Box {
  x: number; z: number; w: number; d: number; h: number;
  kind: "wall" | "crate" | "barrier" | "building";
}

const b = (x: number, z: number, w: number, d: number, h: number, kind: Box["kind"]): Box => ({ x, z, w, d, h, kind });

// one half, mirrored (point symmetry) to keep both teams fair
const HALF_LAYOUT: Box[] = [
  b(-13, 21, 12, 1, 4, "wall"),
  b(13, 21, 12, 1, 4, "wall"),
  b(-22, 11, 7, 7, 5, "building"),
  b(-8, 12, 2.4, 2.4, 2.2, "crate"),
  b(-5.6, 12, 1.2, 1.2, 1.1, "crate"),
  b(7, 9, 1, 8, 3.5, "wall"),
  b(18, 12, 2.4, 2.4, 2.2, "crate"),
  b(20.4, 12, 1.2, 1.2, 1.1, "crate"),
  b(27, 6, 6, 1, 3, "wall"),
  b(0, 16, 6, 0.8, 1.2, "barrier"),
  b(14, 1.5, 4, 0.8, 1.2, "barrier"),
  b(-26, 24, 2.4, 2.4, 2.2, "crate"),
  b(25, 25, 2.4, 2.4, 2.2, "crate"),
  b(-15, 4, 1.2, 1.2, 1.1, "crate"),
];

export const BOXES: Box[] = [
  ...HALF_LAYOUT,
  ...HALF_LAYOUT.map((o) => ({ ...o, x: -o.x, z: -o.z })),
  b(0, 0, 5, 5, 1.2, "crate"),
  b(0, 0, 2, 2, 2.4, "crate"),
  // outer walls
  b(0, -HALF - 0.5, HALF * 2 + 2, 1, 7, "wall"),
  b(0, HALF + 0.5, HALF * 2 + 2, 1, 7, "wall"),
  b(-HALF - 0.5, 0, 1, HALF * 2, 7, "wall"),
  b(HALF + 0.5, 0, 1, HALF * 2, 7, "wall"),
];

export const SPAWNS: [number, number][][] = [
  [[-4, 28], [0, 29], [4, 28], [-8, 27], [8, 27], [-2, 26], [2, 26], [12, 28]],
  [[4, -28], [0, -29], [-4, -28], [8, -27], [-8, -27], [2, -26], [-2, -26], [-12, -28]],
];

export const SHOP_ZONES: { x: number; z: number; r: number }[] = [
  { x: 0, z: 27, r: 6 },
  { x: 0, z: -27, r: 6 },
];

export const ENEMY_SPAWNS: [number, number][] = [
  [-29, -29], [0, -29], [29, -29], [-29, 0], [29, 0], [-29, 29], [29, 29], [0, 29],
  [-16, -26], [16, -26], [16, 26], [-16, 26],
];

/* ================================================================== *
 * visual construction
 * ================================================================== */

const wallUV = 0.42;
const brickUV = 0.85;
const concUV = 0.7;

export interface MapEnv {
  update: (dt: number) => void;
}

type Quality = "low" | "medium" | "high" | "ultra";

/** true when a point is inside (or very close to) a collidable box */
function blocked(x: number, z: number, pad = 0.6) {
  return BOXES.some(
    (o) => Math.abs(x - o.x) < o.w / 2 + pad && Math.abs(z - o.z) < o.d / 2 + pad,
  );
}

function outsideArena(x: number, z: number, pad = 0.8) {
  return Math.abs(x) > HALF + pad || Math.abs(z) > HALF + pad;
}

/** free ground, outside the arena footprint and clear of props and shop rings */
function freeOutside(x: number, z: number, pad = 1) {
  if (!outsideArena(x, z, pad)) return false;
  if (blocked(x, z, pad)) return false;
  for (const s of SHOP_ZONES) if (Math.hypot(x - s.x, z - s.z) < s.r + 1.5) return false;
  return true;
}

/** inside the arena, clear of walls, props and the shop rings */
function freeInside(x: number, z: number, pad = 0.8) {
  if (Math.abs(x) > HALF - 1.4 || Math.abs(z) > HALF - 1.4) return false;
  if (blocked(x, z, pad)) return false;
  for (const s of SHOP_ZONES) if (Math.hypot(x - s.x, z - s.z) < s.r + 0.8) return false;
  return true;
}

/** which face of a box looks towards the arena centre */
function innerFace(o: Box) {
  const dx = -o.x, dz = -o.z;
  if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? "px" : "nx";
  return dz >= 0 ? "pz" : "nz";
}

/** local-space transform (relative to the box centre) for a point on one face */
function faceLocal(o: Box, face: string, along: number, y: number, offset = 0.03) {
  switch (face) {
    case "px": return { pos: new THREE.Vector3(o.w / 2 + offset, y, along), ry: Math.PI / 2 };
    case "nx": return { pos: new THREE.Vector3(-o.w / 2 - offset, y, along), ry: -Math.PI / 2 };
    case "pz": return { pos: new THREE.Vector3(along, y, o.d / 2 + offset), ry: 0 };
    default: return { pos: new THREE.Vector3(along, y, -o.d / 2 - offset), ry: Math.PI };
  }
}

/** sun-baked sandstone boundary wall with plinth, coping, crenellations and fittings */
function buildWall(o: Box, decor: THREE.Object3D, rnd: () => number) {
  const g = new THREE.Group();
  const boundary = o.h >= 6;
  const capH = 0.22;
  const bodyH = o.h - capH;

  const body = new THREE.Mesh(boxGeo(o.w, bodyH, o.d, wallUV), sandstone());
  body.position.y = bodyH / 2;
  g.add(body);

  // eroded plinth along the base
  const plinth = new THREE.Mesh(boxGeo(o.w + 0.16, 0.5, o.d + 0.16, wallUV * 0.9), sandstoneDark());
  plinth.position.y = 0.25;
  g.add(plinth);

  // capping stones: top face sits exactly on the collision height
  const cap = new THREE.Mesh(boxGeo(o.w + 0.24, capH, o.d + 0.24, wallUV), concreteDark());
  cap.position.y = o.h - capH / 2;
  g.add(cap);

  if (boundary) {
    // crenellated parapet along the outer edge of the boundary wall
    const merlons = new THREE.Group();
    const long = Math.max(o.w, o.d);
    const count = Math.max(2, Math.floor(long / 2.6));
    const step = long / count;
    const alongX = o.w >= o.d;
    for (let i = 0; i < count; i++) {
      const t = -long / 2 + step * (i + 0.5);
      const merlon = new THREE.Mesh(boxGeo(alongX ? 1.1 : o.d, 0.62, alongX ? o.d : 1.1, wallUV), sandstone());
      merlon.position.set(alongX ? t : 0, o.h + 0.31, alongX ? 0 : t);
      merlon.castShadow = true;
      merlon.receiveShadow = true;
      merlons.add(merlon);
    }
    g.add(merlons);
  }

  // wall fittings mounted on the inner face (conduit run + lanterns)
  if (boundary) {
    const alongX = o.w >= o.d;
    const inward = alongX ? -Math.sign(o.z) : -Math.sign(o.x);
    const faceOff = (alongX ? o.d : o.w) / 2 + 0.08;
    const len = (alongX ? o.w : o.d) * 0.55;
    const yaw = alongX ? (inward > 0 ? Math.PI : 0) : inward > 0 ? Math.PI / 2 : -Math.PI / 2;

    const pipe = makePipe(len, 0.055);
    pipe.rotation.y = yaw;
    pipe.position.set(alongX ? 0 : inward * faceOff, 2.2, alongX ? inward * faceOff : 0);
    g.add(pipe);

    for (const side of [-1, 1]) {
      const lantern = makeLantern();
      lantern.scale.setScalar(1.5);
      lantern.rotation.y = yaw;
      lantern.position.set(
        alongX ? side * 6.5 : inward * faceOff,
        3.15,
        alongX ? inward * faceOff : side * 6.5,
      );
      g.add(lantern);
    }

    // projecting stone string courses break up the very long wall faces
    for (const yy of [2.8, 4.75]) {
      const band = new THREE.Mesh(
        boxGeo(alongX ? o.w : 0.2, 0.16, alongX ? 0.2 : o.d, wallUV),
        sandstoneDark(),
      );
      band.position.set(
        alongX ? 0 : inward * (o.w / 2),
        yy,
        alongX ? inward * (o.d / 2) : 0,
      );
      band.castShadow = true;
      band.receiveShadow = true;
      g.add(band);
    }
  }
  // stray rubble piled against the outside foot of long walls
  if (o.w > 5 || o.d > 5) {
    const rubble = makeRubble(1.6, Math.floor(rnd() * 999), 7);
    if (Math.abs(o.z) > Math.abs(o.x)) {
      rubble.position.set(o.x + (rnd() - 0.5) * o.w * 0.6, 0, o.z + Math.sign(o.z) * (o.d / 2 + 0.45));
    } else {
      rubble.position.set(o.x + Math.sign(o.x) * (o.w / 2 + 0.45), 0, o.z + (rnd() - 0.5) * o.d * 0.6);
    }
    decor.add(rubble);
  }
  // ---- surface relief: recessed stone courses and proud blocks. The static
  // groups are merged per material, so this detail costs triangles only.
  {
    const alongX = o.w >= o.d;
    const inward = alongX ? -Math.sign(o.z || 1) : -Math.sign(o.x || 1);
    const faceW = alongX ? o.w : o.d;
    const halfDepth = (alongX ? o.d : o.w) / 2;
    for (const yy of [1.7, 3.4, 5.1, 6.8]) {
      if (yy > o.h - 0.9) break;
      const line = new THREE.Mesh(boxGeo(alongX ? faceW : 0.06, 0.05, alongX ? 0.06 : faceW, wallUV), sandstoneDark());
      line.position.set(alongX ? 0 : inward * (halfDepth - 0.01), yy, alongX ? inward * (halfDepth - 0.01) : 0);
      line.receiveShadow = true;
      g.add(line);
    }
    const n = Math.max(4, Math.floor(faceW / 1.5));
    for (let i = 0; i < n; i++) {
      const along = -faceW / 2 + (i + 0.5) * (faceW / n) + (rnd() - 0.5) * 0.5;
      const yy = 0.75 + Math.floor(rnd() * Math.max(1, (o.h - 1.6) / 0.6)) * 0.6;
      const sw = 0.26 + rnd() * 0.36;
      const sh = 0.15 + rnd() * 0.1;
      const st = new THREE.Mesh(
        boxGeo(alongX ? sw : 0.07, sh, alongX ? 0.07 : sw, wallUV),
        rnd() > 0.45 ? sandstone() : sandstoneDark(),
      );
      st.position.set(
        alongX ? along : inward * (halfDepth + 0.022),
        yy,
        alongX ? inward * (halfDepth + 0.022) : along,
      );
      st.castShadow = true;
      st.receiveShadow = true;
      g.add(st);
    }
  }
  g.position.set(o.x, 0, o.z);
  return g;
}

/** brick compound building with windows, door, awning and rooftop parapet */
function buildBuilding(o: Box, rnd: () => number) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(boxGeo(o.w, o.h - 0.3, o.d, brickUV), brick());
  body.position.y = (o.h - 0.3) / 2;
  g.add(body);

  const plinth = new THREE.Mesh(boxGeo(o.w + 0.14, 0.45, o.d + 0.14, concUV), concreteDark());
  plinth.position.y = 0.225;
  g.add(plinth);

  // roof: slab + parapet rim
  const roof = new THREE.Mesh(boxGeo(o.w + 0.1, 0.3, o.d + 0.1, concUV), concrete());
  roof.position.y = o.h - 0.15;
  g.add(roof);
  for (const s of [-1, 1]) {
    const rimX = new THREE.Mesh(boxGeo(o.w + 0.24, 0.34, 0.2, concUV), concrete());
    rimX.position.set(0, o.h + 0.05, s * (o.d / 2 + 0.02));
    g.add(rimX);
    const rimZ = new THREE.Mesh(boxGeo(0.2, 0.34, o.d + 0.24, concUV), concrete());
    rimZ.position.set(s * (o.w / 2 + 0.02), o.h + 0.05, 0);
    g.add(rimZ);
  }

  // plaster repair patches on a couple of faces
  for (let i = 0; i < 3; i++) {
    const face = ["px", "nx", "pz", "nz"][Math.floor(rnd() * 4)];
    const t = faceLocal(o, face, (rnd() - 0.5) * (o.w * 0.5), 1.4 + rnd() * (o.h - 2.4), 0.035);
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(1.2 + rnd() * 2, 0.8 + rnd() * 2), plaster());
    patch.position.copy(t.pos);
    patch.rotation.y = t.ry;
    patch.receiveShadow = true;
    g.add(patch);
  }

  // one shuttered window on the arena-facing wall, clear of the doorway
  const face = innerFace(o);
  const span = face === "px" || face === "nx" ? o.d : o.w;
  {
    const t = faceLocal(o, face, -span * 0.27, 2.95, 0.05);
    const win = makeWindow(1.05, 1.45, 0x47624f);
    win.position.copy(t.pos);
    win.rotation.y = t.ry;
    g.add(win);
  }
  // side face window for depth
  const sideFace = face === "px" || face === "nx" ? "pz" : "px";
  const t2 = faceLocal(o, sideFace, 0, 3.1, 0.05);
  const win2 = makeWindow(0.9, 1.3, 0x47624f);
  win2.position.copy(t2.pos);
  win2.rotation.y = t2.ry;
  g.add(win2);

  // doorway with awning on the face pointing at the arena
  const doorT = faceLocal(o, face, span * 0.24, 1.15, 0.06);
  const doorGroup = new THREE.Group();
  const door = new THREE.Mesh(boxGeo(1.25, 2.3, 0.12, 1.2), concrete());
  door.position.set(0, 0, 0);
  const dark = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 2.1), new THREE.MeshStandardMaterial({ color: 0x1a1611, roughness: 0.9 }));
  dark.position.set(0, 0, 0.07);
  const frameL = new THREE.Mesh(boxGeo(0.16, 2.5, 0.2, 1.2), plaster());
  frameL.position.set(-0.7, 0.06, 0.02);
  const frameR = frameL.clone();
  frameR.position.x = 0.7;
  const lintel = new THREE.Mesh(boxGeo(1.66, 0.18, 0.22, 1.2), plaster());
  lintel.position.set(0, 1.3, 0.02);
  doorGroup.add(door, dark, frameL, frameR, lintel);
  doorGroup.position.copy(doorT.pos);
  doorGroup.rotation.y = doorT.ry;
  g.add(doorGroup);

  const awn = makeAwning(2.2, 1.1, 0xb8a887);
  const awnT = faceLocal(o, face, span * 0.24, 2.72, 0.1);
  awn.position.copy(awnT.pos);
  awn.rotation.y = awnT.ry;
  g.add(awn);

  // brazier/lantern by the door
  const lamp = makeLantern();
  lamp.scale.setScalar(1.5);
  const lampT = faceLocal(o, face, -span * 0.02, 3.05, 0.12);
  lamp.position.copy(lampT.pos);
  lamp.rotation.y = lampT.ry;
  g.add(lamp);

  g.position.set(o.x, 0, o.z);
  return g;
}

/** wooden crate / plank deck that matches the collision footprint */
function buildCrate(o: Box, rnd: () => number) {
  const g = new THREE.Group();
  if (o.w > 3 || o.d > 3) {
    // a raisable deck: individual planks on joists under a side skirt, instead
    // of one enormous cube. Collision is unchanged (same footprint and height).
    const m = new Merger();
    const rows = Math.max(3, Math.round(o.d / 0.27));
    for (let i = 0; i < rows; i++) {
      const z = -o.d / 2 + (i + 0.5) * (o.d / rows);
      const len = o.w * (0.9 + rnd() * 0.1);
      const x = (rnd() - 0.5) * (o.w - len);
      m.addBox(len, 0.085, (o.d / rows) * 0.84, rnd() > 0.5 ? crateWood() : crateWoodDark(), { x, y: o.h - 0.045, z, ry: (rnd() - 0.5) * 0.03 }, 1.5);
    }
    for (const s2 of [-1, 1]) {
      m.addBox(o.w, 0.17, 0.1, crateWoodDark(), { y: o.h - 0.155, z: s2 * (o.d / 2 - 0.04) }, 1.5);
      m.addBox(0.1, 0.17, o.d, crateWoodDark(), { y: o.h - 0.155, x: s2 * (o.w / 2 - 0.04) }, 1.5);
    }
    const posts = Math.max(3, Math.round(o.w / 1.6));
    for (let i = 0; i < posts; i++) {
      const x = -o.w / 2 + 0.1 + i * ((o.w - 0.2) / Math.max(1, posts - 1));
      for (const s2 of [-1, 1]) {
        m.addBox(0.14, o.h - 0.09, 0.14, crateWoodDark(), { x, y: (o.h - 0.09) / 2, z: s2 * (o.d / 2 - 0.1) }, 1.6);
      }
    }
    m.finish(g);
  } else {
    g.add(makeCrate(o.w, o.h, o.d, rnd() > 0.6));
  }
  // small props resting on top — purely decorative, above the collision top
  const top = o.h;
  if (o.w > 4) {
    const ammo = makeAmmoBox(0.55, 0.26, 0.32);
    ammo.position.set(-1.1, top, 0.9);
    ammo.rotation.y = 0.4;
    g.add(ammo);
    const bags = makeSandbagWall(2.2, 1, 4);
    bags.position.set(0.6, top, -1.2);
    bags.rotation.y = 0.15;
    g.add(bags);
    const crate2 = makeCrate(1.0, 0.9, 0.9, true);
    crate2.position.set(1.3, top, 1.0);
    crate2.rotation.y = -0.5;
    g.add(crate2);
  } else if (o.w > 1.5) {
    const ammo = makeAmmoBox(0.42, 0.2, 0.26);
    ammo.position.set(o.w * 0.2, top, -o.d * 0.15);
    ammo.rotation.y = rnd() * 1.4;
    g.add(ammo);
  }
  g.position.set(o.x, 0, o.z);
  return g;
}

function buildBarrier(o: Box) {
  const g = makeJerseyBarrier(o.w, o.h, o.d);
  g.position.set(o.x, 0, o.z);
  return g;
}

/** soft dark contact bands so every solid object sits in the sand */
function addContactBatches(scene: THREE.Scene) {
  const big = new DecalBatch(shadowMaterial(), 1);
  const edge = new DecalBatch(shadowMaterial(), 1);
  for (const o of BOXES) {
    big.addOnGround(o.x, o.z, o.w * 1.45, o.d * 1.45, 0.014);
    if (o.kind === "barrier") continue;
    edge.addOnGround(o.x + o.w / 2 + 0.32, o.z, 1.1, o.d * 1.12, 0.02);
    edge.addOnGround(o.x - o.w / 2 - 0.32, o.z, 1.1, o.d * 1.12, 0.02);
    edge.addOnGround(o.x, o.z + o.d / 2 + 0.32, o.w * 1.12, 1.1, 0.02);
    edge.addOnGround(o.x, o.z - o.d / 2 - 0.32, o.w * 1.12, 1.1, 0.02);
  }
  const a = big.build();
  const c = edge.build();
  if (a) scene.add(a);
  if (c) scene.add(c);
}

export function buildMap(scene: THREE.Scene, quality: Quality = "high"): MapEnv {
  const low = quality === "low";
  const rnd = mulberry32(20251227);

  /* ---------------- ground ---------------- */
  // static geometry is collected into two groups and merged at the end
  const statics = new THREE.Group();
  const scenery = new THREE.Group();
  scene.add(statics, scenery);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, HALF * 2), groundSand());
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // desert floor stretching to the horizon
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(700, 700), outerSand());
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.04;
  outer.receiveShadow = false;
  scene.add(outer);
  scenery.add(distantScenery(135));

  /* ---------------- collidable geometry ---------------- */
  for (const o of BOXES) {
    if (o.kind === "wall") statics.add(buildWall(o, statics, rnd));
    else if (o.kind === "building") statics.add(buildBuilding(o, rnd));
    else if (o.kind === "barrier") statics.add(buildBarrier(o));
    else statics.add(buildCrate(o, rnd));
  }
  addContactBatches(scene);

  /* ---------------- palms ---------------- */
  statics.add(
    palmGrove(
      (i, r) => {
        let x = 0, z = 0, ok = false;
        for (let k = 0; k < 12 && !ok; k++) {
          const a = (i / 17) * Math.PI * 2 + r() * 0.5;
          const rad = 39 + r() * 26;
          x = Math.cos(a) * rad;
          z = Math.sin(a) * rad;
          ok = freeOutside(x, z, 2.2);
        }
        if (!ok) return null;
        return { x, z, s: 0.82 + r() * 0.5, ry: r() * Math.PI * 2 };
      },
      low ? 9 : 17,
    ),
  );

  /* ---------------- rocks, gravel, vegetation ---------------- */
  statics.add(
    rockField(
      (_i, r) => {
        const a = r() * Math.PI * 2;
        const rad = 35 + r() * 52;
        const x = Math.cos(a) * rad;
        const z = Math.sin(a) * rad;
        if (!freeOutside(x, z, 1.5)) return null;
        return { x, z, s: 0.7 + r() * 2.6, ry: r() * Math.PI * 2 };
      },
      low ? 18 : 46,
      41,
    ),
  );
  // hand-placed boulders framing the arena corners
  statics.add(
    rockField(
      (i, r) => {
        const corners: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
        const [sx, sz] = corners[i % 4];
        const x = sx * (36 + r() * 9);
        const z = sz * (36 + r() * 9);
        if (!freeOutside(x, z, 1.5)) return null;
        return { x, z, s: 1.6 + r() * 1.6, ry: r() * Math.PI * 2 };
      },
      low ? 4 : 16,
      55,
      true,
    ),
  );
  // small rocks inside the arena (low enough to step over)
  statics.add(
    rockField(
      (_i, r) => {
        const x = (r() - 0.5) * HALF * 1.9;
        const z = (r() - 0.5) * HALF * 1.9;
        if (!freeInside(x, z, 0.7)) return null;
        return { x, z, s: 0.16 + r() * 0.16, ry: r() * Math.PI * 2 };
      },
      low ? 8 : 26,
      63,
      true,
    ),
  );
  statics.add(
    pebbleField(
      (_i, r) => {
        const x = (r() - 0.5) * HALF * 1.94;
        const z = (r() - 0.5) * HALF * 1.94;
        return { x, z, s: 0.06 + r() * 0.1, ry: r() * 6.283 };
      },
      low ? 90 : 320,
      71,
    ),
  );
  statics.add(
    grassField(
      (_i, r) => {
        const x = (r() - 0.5) * HALF * 1.96;
        const z = (r() - 0.5) * HALF * 1.96;
        if (blocked(x, z, 0.35)) return null;
        return { x, z, s: 0.55 + r() * 0.9, ry: r() * Math.PI * 2 };
      },
      low ? 60 : 210,
      81,
    ),
  );
  statics.add(
    grassField(
      (_i, r) => {
        const a = r() * Math.PI * 2;
        const rad = 34 + r() * 34;
        const x = Math.cos(a) * rad;
        const z = Math.sin(a) * rad;
        if (!freeOutside(x, z, 0.6)) return null;
        return { x, z, s: 0.7 + r() * 1.1, ry: r() * Math.PI * 2 };
      },
      low ? 70 : 260,
      87,
    ),
  );
  statics.add(
    shrubField(
      (_i, r) => {
        const a = r() * Math.PI * 2;
        const rad = 35 + r() * 30;
        const x = Math.cos(a) * rad;
        const z = Math.sin(a) * rad;
        if (!freeOutside(x, z, 1)) return null;
        return { x, z, s: 0.7 + r() * 0.9, ry: r() * Math.PI * 2 };
      },
      low ? 10 : 30,
      91,
    ),
  );

  /* ---------------- set dressing outside the walls ---------------- */
  const dress = new THREE.Group();
  const addProp = (obj: THREE.Object3D, x: number, z: number, ry = 0, y = 0) => {
    obj.position.set(x, y, z);
    obj.rotation.y = ry;
    dress.add(obj);
  };

  // drums clustered near the walls
  for (let i = 0; i < (low ? 7 : 16); i++) {
    const a = rnd() * Math.PI * 2;
    const rad = 33.5 + rnd() * 5;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    if (!freeOutside(x, z, 1.1)) continue;
    addProp(makeDrum(rnd() > 0.35), x, z, rnd() * 6);
  }
  // crate stacks
  for (let i = 0; i < (low ? 4 : 10); i++) {
    const a = rnd() * Math.PI * 2;
    const rad = 34 + rnd() * 8;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    if (!freeOutside(x, z, 1.4)) continue;
    const s = 0.75 + rnd() * 0.5;
    const c1 = makeCrate(s, s * 0.9, s, rnd() > 0.5);
    const g = new THREE.Group();
    g.add(c1);
    if (rnd() > 0.4) {
      const c2 = makeCrate(s * 0.7, s * 0.6, s * 0.7, false);
      c2.position.y = s * 0.93;
      c2.rotation.y = rnd() * 0.8;
      g.add(c2);
    }
    addProp(g, x, z, rnd() * Math.PI * 2);
  }
  // pallets, tyres, ammo crates, planks
  for (let i = 0; i < 6; i++) {
    const a = rnd() * Math.PI * 2;
    const rad = 33.5 + rnd() * 7;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    if (!freeOutside(x, z, 1.2)) continue;
    addProp(makePallet(), x, z, rnd() * 6);
  }
  for (let i = 0; i < 5; i++) {
    const a = rnd() * Math.PI * 2;
    const rad = 34 + rnd() * 8;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    if (!freeOutside(x, z, 1)) continue;
    const g = new THREE.Group();
    const t1 = makeTyre();
    g.add(t1);
    if (rnd() > 0.4) {
      const t2 = makeTyre();
      t2.position.y = 0.12;
      t2.rotation.y = rnd();
      g.add(t2);
    }
    addProp(g, x, z, rnd() * 6);
  }
  for (let i = 0; i < 5; i++) {
    const a = rnd() * Math.PI * 2;
    const rad = 33.5 + rnd() * 6;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    if (!freeOutside(x, z, 0.9)) continue;
    addProp(makePlanks(1.4 + rnd()), x, z, rnd() * 6);
  }
  // sandbag emplacements
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rnd() * 0.4;
    const rad = 37 + rnd() * 6;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    if (!freeOutside(x, z, 1.6)) continue;
    const wall = makeSandbagWall(2.4 + rnd() * 1.6, 2 + Math.floor(rnd() * 2), Math.floor(rnd() * 500));
    addProp(wall, x, z, rnd() * Math.PI);
  }
  // rubble against the outside of the boundary walls
  for (let i = 0; i < 10; i++) {
    const a = rnd() * Math.PI * 2;
    const rad = 33 + rnd() * 2.5;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    if (!freeOutside(x, z, 0.4)) continue;
    addProp(makeRubble(2.2, Math.floor(rnd() * 999), 9), x, z, rnd() * 6);
  }
  statics.add(dress);

  /* ---------------- collapse the static world into a few draw calls ---------------- */
  mergeStatic(statics, true, true);
  mergeStatic(scenery, false, false);

  /* ---------------- decals ---------------- */
  const stains = new DecalBatch(decalMaterialFor("stain", 0.85), 2);
  for (let i = 0; i < 16; i++) {
    const x = (rnd() - 0.5) * HALF * 1.85;
    const z = (rnd() - 0.5) * HALF * 1.85;
    stains.addOnGround(x, z, 2 + rnd() * 4.5, undefined, 0.016, rnd() * 6);
  }
  const stainMesh = stains.build();
  if (stainMesh) scene.add(stainMesh);

  const cracks = new DecalBatch(decalMaterialFor("crack", 0.8), 2);
  for (let i = 0; i < 10; i++) {
    const x = (rnd() - 0.5) * HALF * 1.8;
    const z = (rnd() - 0.5) * HALF * 1.8;
    cracks.addOnGround(x, z, 2.5 + rnd() * 4, undefined, 0.017, rnd() * 6);
  }
  const crackMesh = cracks.build();
  if (crackMesh) scene.add(crackMesh);

  const scorch = new DecalBatch(decalMaterialFor("scorch", 0.75), 2);
  for (let i = 0; i < 4; i++) {
    const x = (rnd() - 0.5) * 22;
    const z = (rnd() - 0.5) * 22;
    scorch.addOnGround(x, z, 1.6 + rnd() * 2, undefined, 0.018, rnd() * 6);
  }
  const scorchMesh = scorch.build();
  if (scorchMesh) scene.add(scorchMesh);

  // battle damage on the masonry: bullet impacts + hairline cracks
  const holes = new DecalBatch(decalMaterialFor("hole", 0.95), 3);
  const faces = ["px", "nx", "pz", "nz"];
  for (const o of BOXES) {
    if (o.kind === "crate") continue;
    const count = o.h > 3 ? 6 : 3;
    for (let i = 0; i < count; i++) {
      const face = rnd() > 0.45 ? innerFace(o) : faces[Math.floor(rnd() * 4)];
      const span = face === "px" || face === "nx" ? o.d : o.w;
      const along = (rnd() - 0.5) * span * 0.85;
      const t = faceLocal(o, face, along, 0.7 + rnd() * (o.h - 1.1), 0.025);
      holes.addOnWall(o.x + t.pos.x, t.pos.y, o.z + t.pos.z, 0.15 + rnd() * 0.12, undefined, t.ry);
    }
  }
  const holeMesh = holes.build();
  if (holeMesh) scene.add(holeMesh);

  const wallCracks = new DecalBatch(decalMaterialFor("crack", 0.7), 3);
  for (const o of BOXES) {
    if (o.kind === "crate" || o.kind === "barrier") continue;
    const face = faces[Math.floor(rnd() * 4)];
    const span = face === "px" || face === "nx" ? o.d : o.w;
    const t = faceLocal(o, face, (rnd() - 0.5) * span * 0.7, 0.8 + rnd() * (o.h - 1.6), 0.022);
    wallCracks.addOnWall(o.x + t.pos.x, t.pos.y, o.z + t.pos.z, 0.9 + rnd() * 1.4, undefined, t.ry);
  }
  const wallCrackMesh = wallCracks.build();
  if (wallCrackMesh) scene.add(wallCrackMesh);

  /* ---------------- animated dressing: flags, lanterns ---------------- */
  const flags: { update: (t: number) => void }[] = [];
  const flagGroup = new THREE.Group();
  for (const [fx, fz] of WALL_FLAGS) {
    const f = makeFlag(rnd() > 0.55 ? 0x8d3232 : 0x2f4a6d, 1.7, 1.05);
    f.group.position.set(fx, 7, fz);
    f.group.rotation.y = Math.atan2(-fx, -fz) + 0.7;
    flagGroup.add(f.group);
    flags.push(f);
  }
  scene.add(flagGroup);

  let t = 0;
  return {
    update: (dt: number) => {
      t += dt;
      updateLanterns(t);
      for (const f of flags) f.update(t);
    },
  };
}

/* ================================================================== *
 * shop zones (kept gameplay-identical, better looking)
 * ================================================================== */

export function buildShopZones(scene: THREE.Scene, teams: number[]) {
  for (const i of teams) {
    const z = SHOP_ZONES[i];
    const col = i === 0 ? 0x38bdf8 : 0xfb923c;
    const group = new THREE.Group();

    // soft light pooling on the sand
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(z.r, 48),
      new THREE.MeshBasicMaterial({
        color: col, transparent: true, opacity: 0.1, depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.04;

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(z.r - 0.22, z.r, 64),
      new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;

    const inner = new THREE.Mesh(
      new THREE.RingGeometry(z.r * 0.55, z.r * 0.55 + 0.07, 48),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }),
    );
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.045;

    const glow = new THREE.Mesh(
      new THREE.CylinderGeometry(z.r, z.r * 0.97, 1.1, 48, 1, true),
      new THREE.MeshBasicMaterial({
        color: col, transparent: true, opacity: 0.1, side: THREE.DoubleSide,
        depthWrite: false, blending: THREE.AdditiveBlending,
      }),
    );
    glow.position.y = 0.55;

    // marker posts around the edge
    const postGeo = new THREE.CylinderGeometry(0.05, 0.06, 1.5, 6);
    const postMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.55 });
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(Math.cos(a) * (z.r - 0.3), 0.75, Math.sin(a) * (z.r - 0.3));
      group.add(post);
    }

    group.add(disc, ring, inner, glow);
    group.position.set(z.x, 0, z.z);
    scene.add(group);
  }
}

/** ray vs map boxes; returns distance or Infinity */
export function rayMap(o: THREE.Vector3, d: THREE.Vector3, max = 500): number {
  let best = Infinity;
  for (const bx of BOXES) {
    const t = rayBox(o, d, bx.x - bx.w / 2, 0, bx.z - bx.d / 2, bx.x + bx.w / 2, bx.h, bx.z + bx.d / 2);
    if (t < best) best = t;
  }
  if (d.y < -1e-6) {
    const t = -o.y / d.y;
    if (t >= 0 && t < best) best = t;
  }
  return best <= max ? best : Infinity;
}

/**
 * Closest surface normal to a point in the world; used to orient bullet impact
 * decals and explosion scorch marks on whatever they hit.
 */
export function nearestSurfaceNormal(p: THREE.Vector3): THREE.Vector3 {
  const n = new THREE.Vector3(0, 1, 0);
  let best = p.y < 0.12 ? p.y + 0.02 : 0.5;
  if (p.y < 0.12) n.set(0, 1, 0);
  for (const o of BOXES) {
    const cx = THREE.MathUtils.clamp(p.x, o.x - o.w / 2, o.x + o.w / 2);
    const cy = THREE.MathUtils.clamp(p.y, 0, o.h);
    const cz = THREE.MathUtils.clamp(p.z, o.z - o.d / 2, o.z + o.d / 2);
    const dx = p.x - cx;
    const dy = p.y - cy;
    const dz = p.z - cz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < best && d > 1e-4) {
      best = d;
      n.set(dx, dy, dz).normalize();
    }
  }
  return n;
}

export function rayBox(o: THREE.Vector3, d: THREE.Vector3, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  let tmin = 0;
  let tmax = Infinity;
  const axes: [number, number, number, number][] = [[o.x, d.x, x0, x1], [o.y, d.y, y0, y1], [o.z, d.z, z0, z1]];
  for (const [p, v, lo, hi] of axes) {
    if (Math.abs(v) < 1e-8) {
      if (p < lo || p > hi) return Infinity;
      continue;
    }
    let a = (lo - p) / v;
    let c = (hi - p) / v;
    if (a > c) [a, c] = [c, a];
    tmin = Math.max(tmin, a);
    tmax = Math.min(tmax, c);
    if (tmin > tmax) return Infinity;
  }
  return tmin;
}

/** move a vertical cylinder through the world (axis separated) */
export function moveBody(pos: THREE.Vector3, dx: number, dz: number, radius: number, height: number, step = 0.35) {
  const blocked = (x: number, z: number) =>
    BOXES.some(
      (o) =>
        o.h > pos.y + step &&
        pos.y + height > 0 &&
        x + radius > o.x - o.w / 2 && x - radius < o.x + o.w / 2 &&
        z + radius > o.z - o.d / 2 && z - radius < o.z + o.d / 2,
    );
  if (!blocked(pos.x + dx, pos.z)) pos.x += dx;
  if (!blocked(pos.x, pos.z + dz)) pos.z += dz;
}

export function floorHeight(pos: THREE.Vector3, radius: number) {
  let h = 0;
  for (const o of BOXES) {
    if (
      o.h <= pos.y + 0.36 && o.h > h &&
      pos.x + radius > o.x - o.w / 2 && pos.x - radius < o.x + o.w / 2 &&
      pos.z + radius > o.z - o.d / 2 && pos.z - radius < o.z + o.d / 2
    ) h = o.h;
  }
  return h;
}

// ---------- pathfinding (grid A*) ----------
const N = HALF * 2;
const grid = new Uint8Array(N * N);
for (let gz = 0; gz < N; gz++)
  for (let gx = 0; gx < N; gx++) {
    const x = gx - HALF + 0.5;
    const z = gz - HALF + 0.5;
    grid[gz * N + gx] = BOXES.some((o) => Math.abs(x - o.x) < o.w / 2 + 0.45 && Math.abs(z - o.z) < o.d / 2 + 0.45) ? 1 : 0;
  }

const cell = (v: number) => Math.max(0, Math.min(N - 1, Math.floor(v + HALF)));

export function findPath(fx: number, fz: number, tx: number, tz: number): [number, number][] {
  const start = cell(fz) * N + cell(fx);
  const goal = cell(tz) * N + cell(tx);
  const came = new Int32Array(N * N).fill(-1);
  const g = new Float32Array(N * N).fill(Infinity);
  const open: [number, number][] = [[0, start]];
  g[start] = 0;
  const h = (i: number) => Math.hypot((i % N) - (goal % N), ((i / N) | 0) - ((goal / N) | 0));
  let found = false;
  let iter = 0;
  while (open.length && iter++ < 3000) {
    // pop min from binary heap
    const top = open[0];
    const last = open.pop()!;
    if (open.length) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= open.length) break;
        if (c + 1 < open.length && open[c + 1][0] < open[c][0]) c++;
        if (open[c][0] >= last[0]) break;
        open[i] = open[c];
        i = c;
      }
      open[i] = last;
    }
    const cur = top[1];
    if (cur === goal) { found = true; break; }
    const cx = cur % N;
    const cz = (cur / N) | 0;
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        const ni = nz * N + nx;
        if (grid[ni] && ni !== goal) continue;
        if (dx && dz && (grid[cz * N + nx] || grid[nz * N + cx])) continue;
        const cost = g[cur] + (dx && dz ? 1.414 : 1);
        if (cost < g[ni]) {
          g[ni] = cost;
          came[ni] = cur;
          const f = cost + h(ni);
          let i = open.length;
          open.push([f, ni]);
          while (i > 0) {
            const p = (i - 1) >> 1;
            if (open[p][0] <= f) break;
            open[i] = open[p];
            i = p;
          }
          open[i] = [f, ni];
        }
      }
  }
  if (!found) return [[tx, tz]];
  const path: [number, number][] = [];
  for (let c = goal; c !== start && c !== -1; c = came[c]) path.push([(c % N) - HALF + 0.5, ((c / N) | 0) - HALF + 0.5]);
  return path.reverse();
}
