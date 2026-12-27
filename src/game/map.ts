import * as THREE from "three";
import { boxGeo, chamferGeo, cylGeo, Merger } from "./geo";
import {
  addACUnit, addBlindArch, addButtress, addCornice, addDish, addLoophole, addMerlon,
  addStairs, addTank, archRingGeo, cableSagGeo, faceOf, facePoint, tubePathGeo,
  type FaceFrame,
} from "./architecture";
import { envDecalMaterial, hazardStripeMaterial } from "./envAssets";
import { crateWood, crateWoodDark } from "./materials";
import {
  brick, concrete, concreteDark, groundSand, outerSand, paintedMetal, plaster,
  rustedMetal, sandstone, sandstoneDark, tinted,
} from "./materials";
import {
  DecalBatch, decalMaterialFor, distantScenery, distantTown, driftGeo, grassField, makeAmmoBox,
  makeAwning, makeCrate, makeDrum, makeJerseyBarrier, makeLantern, makePallet,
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

/**
 * Sun-baked sandstone boundary wall.
 *
 * Rebuilt around masonry *profiles* instead of one stretched cube: a battered
 * two-step plinth, engaged pilasters with capitals, a real cornice under the
 * coping, a blind arcade of recessed arches on the arena-facing side, arrow
 * loops, chamfered merlons with weathered caps and a conduit run on brackets.
 * The collision box and the coping height are unchanged.
 */
function buildWall(o: Box, decor: THREE.Object3D, rnd: () => number) {
  const g = new THREE.Group();
  const m = new Merger();
  const boundary = o.h >= 6;
  const capH = 0.26;
  const bodyH = o.h - capH;
  const alongX = o.w >= o.d;
  const faceName = innerFace(o);
  const inner = faceOf(o, faceName);
  const outer = faceOf(o, alongX ? (o.z >= 0 ? "nz" : "pz") : o.x >= 0 ? "nx" : "px");
  // every wall gets its own weathered tint: identical materials on every face is
  // what made the masonry read as one extruded shape
  const tintSeed = Math.abs(Math.round(o.x * 13 + o.z * 7));
  const tints = [0xf2ead9, 0xdccfb6, 0xd8c8ac];
  const stone = tinted(sandstone(), "wallStone" + (tintSeed % tints.length), tints[tintSeed % tints.length]);
  const darkStone = tinted(sandstoneDark(), "wallDark" + (tintSeed % tints.length), tints[(tintSeed + 2) % tints.length]);
  const capStone = concreteDark();

  /* ---- mass: body + battered plinth + coping ---- */
  m.addBox(o.w, bodyH, o.d, stone, { x: o.x, y: bodyH / 2, z: o.z }, wallUV);
  m.add(chamferGeo(o.w + 0.3, 0.34, o.d + 0.3, 0.06, wallUV * 0.9), darkStone, { x: o.x, y: 0.17, z: o.z });
  m.add(chamferGeo(o.w + 0.18, 0.24, o.d + 0.18, 0.05, wallUV * 0.9), stone, { x: o.x, y: 0.44, z: o.z });
  // coping: chamfered cap plus a projecting cornice under it
  m.add(chamferGeo(o.w + 0.3, capH, o.d + 0.3, 0.055, wallUV), capStone, { x: o.x, y: o.h - capH / 2, z: o.z });
  addCornice(m, darkStone, inner, o.h - capH - 0.2, 0.2, 0.16);
  addCornice(m, darkStone, outer, o.h - capH - 0.16, 0.16, 0.12);

  /* ---- vertical rhythm: engaged pilasters on the arena side ---- */
  const len = inner.len;
  const bays = Math.max(2, Math.round(len / 5.4));
  const bay = len / bays;
  for (let i = 0; i <= bays; i++) {
    const a = -len / 2 + i * bay;
    const p = facePoint(inner, a, 0, 0.09);
    // shaft, capital and base of an engaged pilaster
    m.add(chamferGeo(0.44, bodyH - 0.7, 0.26, 0.035, wallUV * 1.1), stone, { x: p.x, y: 0.62 + (bodyH - 0.7) / 2, z: p.z, ry: p.ry });
    m.add(chamferGeo(0.58, 0.18, 0.34, 0.04, wallUV), darkStone, { x: p.x, y: bodyH - 0.6, z: p.z, ry: p.ry });
    m.add(chamferGeo(0.56, 0.2, 0.32, 0.04, wallUV), darkStone, { x: p.x, y: 0.52, z: p.z, ry: p.ry });
    if (boundary) {
      // small stone corbel bracket under the cornice
      m.add(chamferGeo(0.2, 0.28, 0.3, 0.03, wallUV), darkStone, { x: p.x, y: o.h - 1.15, z: p.z, ry: p.ry });
    }
  }

  /* ---- blind arcade + arrow loops (boundary walls only) ---- */
  if (boundary) {
    for (let i = 0; i < bays; i++) {
      const a = -len / 2 + (i + 0.5) * bay;
      addBlindArch(m, darkStone, capStone, inner, a, 2.62, Math.min(0.78, bay * 0.28), 1.05);
      // arrow loop above each arch
      addLoophole(m, darkStone, capStone, inner, a, 4.62);
    }
    // string courses tied into the arcade
    addCornice(m, darkStone, inner, 2.28, 0.16, 0.1);
    addCornice(m, darkStone, inner, 4.18, 0.14, 0.08);
  } else {
    // low interior walls: string course + a couple of recessed panels
    addCornice(m, darkStone, inner, 1.72, 0.14, 0.09);
    const panels = Math.max(1, Math.round(len / 3.2));
    for (let i = 0; i < panels; i++) {
      const a = -len / 2 + (i + 0.5) * (len / panels);
      const p = facePoint(inner, a, 2.45, 0.03);
      m.add(chamferGeo((len / panels) * 0.62, 0.9, 0.06, 0.03, 1.2), darkStone, { x: p.x, y: p.y, z: p.z, ry: p.ry });
    }
  }

  /* ---- crenellated parapet ---- */
  if (boundary) {
    const count = Math.max(2, Math.floor(len / 2.4));
    const step = len / count;
    for (let i = 0; i < count; i++) addMerlon(m, stone, capStone, outer, -len / 2 + step * (i + 0.5), o.h, 1.0, 0.62);
    // inner parapet lip, lower than the merlons
    const lip = facePoint(inner, 0, o.h + 0.18, -0.12);
    m.add(chamferGeo(len, 0.36, 0.24, 0.04, wallUV), stone, { x: lip.x, y: lip.y, z: lip.z, ry: lip.ry });
  }

  /* ---- wall fittings: conduit run, junction boxes, lanterns ---- */
  if (boundary) {
    const p1 = facePoint(inner, -len * 0.42, 2.05, 0.14);
    const p2 = facePoint(inner, len * 0.42, 2.05, 0.14);
    m.add(tubePathGeo([
      new THREE.Vector3(p1.x, p1.y, p1.z),
      new THREE.Vector3((p1.x + p2.x) / 2, p1.y - 0.16, (p1.z + p2.z) / 2),
      new THREE.Vector3(p2.x, p2.y, p2.z),
    ], 0.055), rustedMetal(), {});
    // brackets holding the conduit off the stone
    const brackets = Math.max(2, Math.round(len / 4));
    for (let i = 0; i <= brackets; i++) {
      const a = -len * 0.42 + (len * 0.84 * i) / brackets;
      const b = facePoint(inner, a, 2.05, 0.08);
      m.add(chamferGeo(0.13, 0.1, 0.12, 0.02, 2), paintedMetal(), { x: b.x, y: b.y, z: b.z, ry: b.ry });
    }
    // junction box near one end
    const box = facePoint(inner, -len * 0.28, 1.62, 0.12);
    m.add(chamferGeo(0.42, 0.56, 0.22, 0.03, 2), paintedMetal(), { x: box.x, y: box.y, z: box.z, ry: box.ry });
    m.add(chamferGeo(0.46, 0.05, 0.24, 0.02, 2), rustedMetal(), { x: box.x, y: box.y + 0.3, z: box.z, ry: box.ry });

    for (const side of [-1, 1]) {
      const lp = facePoint(inner, side * len * 0.3, 3.15, 0.24);
      const lantern = makeLantern();
      lantern.scale.setScalar(1.5);
      lantern.rotation.y = lp.ry;
      lantern.position.set(lp.x, lp.y, lp.z);
      g.add(lantern);
      // wrought arm the lantern hangs from
      m.add(chamferGeo(0.09, 0.09, 0.42, 0.02, 2), rustedMetal(), { x: lp.x, y: lp.y + 0.52, z: lp.z, ry: lp.ry });
    }
  }

  /* ---- outer face: buttresses and a plinth band, so the wall reads from outside ---- */
  {
    const oLen = outer.len;
    const count = Math.max(2, Math.round(oLen / 5.6));
    for (let i = 0; i < count; i++) {
      const a = -oLen / 2 + (i + 0.5) * (oLen / count);
      addButtress(m, stone, darkStone, outer, a, 0.62, boundary ? 0.5 : 0.34, boundary ? o.h - 0.5 : o.h);
    }
    const band = facePoint(outer, 0, 0.62, 0.04);
    m.add(chamferGeo(oLen, 0.2, 0.1, 0.03, wallUV), darkStone, { x: band.x, y: band.y, z: band.z, ry: band.ry });
  }

  // stray rubble piled against the foot of long walls
  if (o.w > 5 || o.d > 5) {
    const rubble = makeRubble(1.6, Math.floor(rnd() * 999), 7);
    const side = rnd() > 0.5 ? 1 : -1;
    const rp = facePoint(inner, side * (len / 2 - 1.2), 0, 0.34);
    rubble.position.set(rp.x, 0, rp.z);
    rubble.rotation.y = rnd() * 6;
    decor.add(rubble);
  }
  // scattered proud stones: the wall was built, not extruded
  const n = Math.max(4, Math.floor(len / 1.6));
  for (let i = 0; i < n; i++) {
    const a = -len / 2 + (i + 0.5) * (len / n) + (rnd() - 0.5) * 0.5;
    const yy = 0.8 + Math.floor(rnd() * Math.max(1, (o.h - 1.8) / 0.6)) * 0.6;
    const sw = 0.26 + rnd() * 0.36;
    const sh = 0.15 + rnd() * 0.1;
    const p = facePoint(inner, a, yy, 0.026);
    m.add(chamferGeo(sw, sh, 0.06, 0.014, wallUV), rnd() > 0.45 ? stone : darkStone, { x: p.x, y: p.y, z: p.z, ry: p.ry });
  }

  m.finish(g, true, true);
  g.position.set(0, 0, 0);
  return g;
}

/** recessed window: dark interior, dressed stone reveal, sill, lintel, shutters */
function addWindowReveal(
  m: Merger,
  f: ReturnType<typeof faceOf>,
  along: number,
  y: number,
  w: number,
  h: number,
  shutters: number,
): THREE.Group {
  const stone = plaster();
  const trim = concrete();
  // reveal (proud frame) + recessed panel
  const back = facePoint(f, along, y, 0.02);
  m.add(boxGeo(w, h, 0.06, 1.4), new THREE.MeshStandardMaterial({ color: 0x191510, roughness: 0.95 }), {
    x: back.x, y: back.y, z: back.z, ry: back.ry,
  });
  for (const s of [-1, 1]) {
    const side = facePoint(f, along + s * (w / 2 + 0.09), y, 0.07);
    m.add(chamferGeo(0.18, h + 0.34, 0.16, 0.025, 1.2), stone, { x: side.x, y: side.y, z: side.z, ry: side.ry });
  }
  const head = facePoint(f, along, y + h / 2 + 0.2, 0.08);
  m.add(chamferGeo(w + 0.42, 0.22, 0.18, 0.03, 1.2), stone, { x: head.x, y: head.y, z: head.z, ry: head.ry });
  const sill = facePoint(f, along, y - h / 2 - 0.09, 0.13);
  m.add(chamferGeo(w + 0.5, 0.12, 0.3, 0.03, 1.2), trim, { x: sill.x, y: sill.y, z: sill.z, ry: sill.ry });
  // shutter leaves, folded open against the reveal
  const win = makeWindow(w * 0.92, h * 0.92, shutters);
  const wp = facePoint(f, along, y, 0.05);
  win.position.set(wp.x, wp.y, wp.z);
  win.rotation.y = wp.ry;
  return win;
}

/**
 * Brick compound building.
 *
 * Was a box with a door and two windows stuck on it. Now: battered plinth,
 * dressed quoins on every corner, string course, a corniced parapet with
 * merlons, recessed windows with reveals and shutters, an arched doorway with a
 * keystone and steps, a downpipe with brackets, an external stair to the roof,
 * and rooftop clutter (water tank, AC unit, dish, aerial).
 */
function buildBuilding(o: Box, rnd: () => number) {
  const g = new THREE.Group();
  const m = new Merger();
  const bodyH = o.h - 0.34;
  const faceName = innerFace(o);
  const inner = faceOf(o, faceName);
  const brickMat = brick();
  const trim = concrete();
  const trimDark = concreteDark();
  const stone = plaster();

  /* ---- mass ---- */
  m.addBox(o.w, bodyH, o.d, brickMat, { x: o.x, y: bodyH / 2, z: o.z }, brickUV);
  m.add(chamferGeo(o.w + 0.2, 0.42, o.d + 0.2, 0.05, concUV), trimDark, { x: o.x, y: 0.21, z: o.z });
  m.add(chamferGeo(o.w + 0.12, 0.2, o.d + 0.12, 0.04, concUV), trim, { x: o.x, y: 0.5, z: o.z });

  /* ---- corners: quoins on all four ---- */
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const rows = Math.floor((bodyH - 0.5) / 0.62);
      for (let i = 0; i < rows; i++) {
        const long = i % 2 === 0;
        const w = long ? 0.66 : 0.42;
        const d = long ? 0.42 : 0.66;
        m.add(chamferGeo(w, 0.56, d, 0.025, concUV), stone, {
          x: o.x + sx * (o.w / 2 - w / 2 + 0.03),
          y: 0.72 + i * 0.62,
          z: o.z + sz * (o.d / 2 - d / 2 + 0.03),
        });
      }
    }
  }

  /* ---- string course + cornice + parapet ---- */
  for (const nm of ["px", "nx", "pz", "nz"] as const) {
    const f = faceOf(o, nm);
    addCornice(m, stone, f, 1.62, 0.14, 0.08);
    addCornice(m, trim, f, o.h - 0.62, 0.24, 0.24);
  }
  const roof = new THREE.Mesh(chamferGeo(o.w + 0.2, 0.34, o.d + 0.2, 0.05, concUV), trim);
  roof.position.set(o.x, o.h - 0.17, o.z);
  g.add(roof);
  // parapet wall with coping and a few merlons
  for (const nm of ["px", "nx", "pz", "nz"] as const) {
    const f = faceOf(o, nm);
    const p = facePoint(f, 0, o.h + 0.12, -0.14);
    m.add(chamferGeo(f.len, 0.44, 0.24, 0.04, concUV), trim, { x: p.x, y: p.y, z: p.z, ry: p.ry });
    const c = facePoint(f, 0, o.h + 0.38, -0.14);
    m.add(chamferGeo(f.len + 0.1, 0.1, 0.32, 0.035, concUV), trimDark, { x: c.x, y: c.y, z: c.z, ry: c.ry });
    if (nm === faceName) {
      for (let i = -1; i <= 1; i++) addMerlon(m, brickMat, trimDark, f, i * (f.len / 3.2), o.h + 0.44, 0.72, 0.44);
    }
  }

  /* ---- openings on the arena-facing wall ---- */
  const span = inner.len;
  const winA = addWindowReveal(m, inner, -span * 0.3, 3.05, 1.05, 1.45, 0x47624f);
  winA.castShadow = true;
  g.add(winA);
  const winB = addWindowReveal(m, inner, span * 0.3, 3.05, 0.95, 1.3, 0x47624f);
  winB.castShadow = true;
  g.add(winB);
  // small recessed window on a side face, for depth from other angles
  const sideFace = faceName === "px" || faceName === "nx" ? "pz" : "px";
  const side = faceOf(o, sideFace);
  const winC = addWindowReveal(m, side, side.len * 0.14, 2.9, 0.85, 1.2, 0x47624f);
  g.add(winC);

  /* ---- arched doorway with keystone + steps ---- */
  const doorAlong = 0;
  const dw = 1.16, dh = 2.16;
  // jambs and arch head
  for (const s of [-1, 1]) {
    const j = facePoint(inner, doorAlong + s * (dw / 2 + 0.14), dh / 2 + 0.1, 0.09);
    m.add(chamferGeo(0.28, dh + 0.2, 0.22, 0.03, 1.2), stone, { x: j.x, y: j.y, z: j.z, ry: j.ry });
  }
  const ringP = facePoint(inner, doorAlong, dh + 0.1, 0.1);
  const ring = archRingGeo(dw / 2 + 0.14, 0.16, 0.2, 1.2);
  m.add(ring, stone, { x: ringP.x, y: ringP.y, z: ringP.z, ry: ringP.ry });
  const key = facePoint(inner, doorAlong, dh + dw / 2 + 0.3, 0.16);
  m.add(chamferGeo(0.24, 0.42, 0.2, 0.03, 1.2), stone, { x: key.x, y: key.y, z: key.z, ry: key.ry });
  // recessed dark doorway + timber door leaf, slightly ajar
  const dark = facePoint(inner, doorAlong, dh / 2 + 0.08, 0.03);
  m.add(boxGeo(dw, dh, 0.08, 1.2), new THREE.MeshStandardMaterial({ color: 0x17130e, roughness: 0.95 }), {
    x: dark.x, y: dark.y, z: dark.z, ry: dark.ry,
  });
  const leaf = facePoint(inner, doorAlong, dh / 2 + 0.05, 0.1);
  m.add(chamferGeo(dw * 0.94, dh * 0.96, 0.09, 0.02, 1.6), crateWoodDark(), {
    x: leaf.x, y: leaf.y, z: leaf.z, ry: leaf.ry + 0.16,
  });
  // stone steps
  for (let i = 0; i < 2; i++) {
    const st = facePoint(inner, doorAlong, 0.09 + i * 0.18, 0.42 + i * 0.16);
    m.add(chamferGeo(dw + 0.7 - i * 0.16, 0.18, 0.4, 0.03, 1.2), trimDark, { x: st.x, y: st.y, z: st.z, ry: st.ry });
  }
  const threshold = facePoint(inner, doorAlong, 0.03, 0.2);
  m.add(chamferGeo(dw + 0.5, 0.06, 0.5, 0.02, 1.2), trim, { x: threshold.x, y: threshold.y, z: threshold.z, ry: threshold.ry });

  const awn = makeAwning(2.2, 1.1, 0xb8a887);
  const awnT = facePoint(inner, doorAlong, 3.15, 0.12);
  awn.position.set(awnT.x, awnT.y, awnT.z);
  awn.rotation.y = awnT.ry;
  g.add(awn);

  const lamp = makeLantern();
  lamp.scale.setScalar(1.5);
  const lampT = facePoint(inner, doorAlong - 1.3, 3.0, 0.24);
  lamp.position.set(lampT.x, lampT.y, lampT.z);
  lamp.rotation.y = lampT.ry;
  g.add(lamp);

  /* ---- downpipe on a corner with brackets ---- */
  const pipeFace = faceOf(o, sideFace);
  const dpAlong = pipeFace.len / 2 - 0.3;
  const dpBottom = facePoint(pipeFace, dpAlong, 0.2, 0.16);
  const dpTop = facePoint(pipeFace, dpAlong, o.h - 0.2, 0.16);
  m.add(tubePathGeo([
    new THREE.Vector3(dpTop.x, dpTop.y, dpTop.z),
    new THREE.Vector3(dpBottom.x, dpBottom.y + 0.6, dpBottom.z),
    new THREE.Vector3(dpBottom.x, dpBottom.y, dpBottom.z),
  ], 0.06), rustedMetal(), {});
  for (let i = 0; i < 4; i++) {
    const b = facePoint(pipeFace, dpAlong, 0.7 + i * ((o.h - 1.4) / 3), 0.1);
    m.add(chamferGeo(0.14, 0.09, 0.14, 0.02, 2), paintedMetal(), { x: b.x, y: b.y, z: b.z, ry: b.ry });
  }

  /* ---- external stair climbing the side away from the arena ---- */
  {
    const stairFaceName = sideFace === "pz" ? "nx" : "pz";
    const sf = faceOf(o, stairFaceName);
    const steps = 14;
    const tread = 0.32;
    const rise = (o.h - 0.12) / steps;
    const run = tread * steps;
    // the flight sits against the wall, climbing along the face
    const start = facePoint(sf, -sf.len / 2 + 0.4, 0, 0.62);
    // local +X of the stair must point along the face tangent
    const tangentX = sf.nz, tangentZ = -sf.nx;
    const ry = Math.atan2(-tangentZ, tangentX);
    addStairs(m, trim, trimDark, steps, tread, rise, 1.05, { x: start.x, y: 0, z: start.z, ry });
    // parapet stringer beside the flight
    const stringerAt = facePoint(sf, -sf.len / 2 + 0.4 + run / 2, o.h * 0.25, 0.62 + 0.62);
    m.add(chamferGeo(run, o.h * 0.5, 0.22, 0.03, concUV), stone, {
      x: stringerAt.x, y: stringerAt.y, z: stringerAt.z, ry: Math.atan2(tangentX, tangentZ),
    });
  }

  /* ---- rooftop clutter ---- */
  const rp = { x: o.x, y: o.h, z: o.z };
  addTank(m, rustedMetal(), paintedMetal(), { x: rp.x + o.w * 0.22, y: rp.y, z: rp.z - o.d * 0.18 });
  addACUnit(m, paintedMetal(), rustedMetal(), { x: rp.x - o.w * 0.2, y: rp.y + 0.75, z: rp.z + o.d * 0.2, ry: 0 });
  m.add(chamferGeo(0.5, 0.5, 0.4, 0.03, 2), trim, { x: rp.x - o.w * 0.2, y: rp.y + 0.25, z: rp.z + o.d * 0.2 });
  addDish(m, paintedMetal(), rustedMetal(), { x: rp.x + o.w * 0.1, y: rp.y + 1.1, z: rp.z + o.d * 0.24, ry: 0.4 });
  // aerial mast
  m.add(cylGeo(0.03, 0.04, 3.1, 6, 2), rustedMetal(), { x: rp.x - o.w * 0.05, y: rp.y + 1.55, z: rp.z - o.d * 0.3 });
  for (let i = 0; i < 3; i++) {
    m.add(boxGeo(0.7 - i * 0.16, 0.03, 0.03, 2), rustedMetal(), { x: rp.x - o.w * 0.05, y: rp.y + 2.5 + i * 0.24, z: rp.z - o.d * 0.3 });
  }
  // a couple of sacks and a crate left on the roof
  const roofCrate = makeCrate(0.8, 0.7, 0.7, true);
  roofCrate.position.set(o.x + o.w * 0.32, o.h + 0.02, o.z + o.d * 0.05);
  roofCrate.rotation.y = 0.6;
  g.add(roofCrate);

  m.finish(g, true, true);
  g.position.set(0, 0, 0);
  // keep a little randomness so the two mirrored buildings are not clones
  g.rotation.y = 0;
  void rnd;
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

/* ================================================================== *
 * image-based surface detail
 *
 * Posters, spray tags, hazard plates, wayfinding, crate stencils, hanging
 * banners and climbing vines are RGBA PNG assets (src/assets/env) rather than
 * geometry: they are what makes a wall look inhabited, and they cost two
 * triangles each. All quads for one asset are merged into a single mesh.
 * ================================================================== */

const DECAL = {
  posterA: () => envDecalMaterial("poster-a", { opacity: 0.97, rough: 0.92 }),
  posterB: () => envDecalMaterial("poster-b", { opacity: 0.95, tint: 0xf2efe8, rough: 0.92 }),
  graffitiA: () => envDecalMaterial("graffiti-a", { opacity: 0.92 }),
  graffitiB: () => envDecalMaterial("graffiti-b", { opacity: 0.9 }),
  hazard: () => envDecalMaterial("sign-hazard", { opacity: 0.96 }),
  way: () => envDecalMaterial("sign-wayfinding", { opacity: 0.95 }),
  stencil: () => envDecalMaterial("stencil-crate", { opacity: 0.9 }),
  banner: () => envDecalMaterial("banner", { opacity: 0.98, rough: 1 }),
  vine: () => envDecalMaterial("vine", { opacity: 0.95, rough: 1 }),
  stripes: () => hazardStripeMaterial(2),
};

/** a quad on a face, `w` across the face and `h` up it */
function wallQuad(
  m: Merger,
  mat: THREE.Material,
  f: FaceFrame,
  along: number,
  y: number,
  w: number,
  h: number,
  proud = 0.03,
  tilt = 0,
) {
  const p = facePoint(f, along, y, proud);
  const geo = new THREE.PlaneGeometry(w, h);
  m.add(geo, mat, { x: p.x, y: p.y, z: p.z, ry: p.ry, rz: tilt });
}

function addEnvDecals(root: THREE.Group, rnd: () => number): void {
  const m = new Merger();
  const bayOf = (len: number) => ({ bays: Math.max(2, Math.round(len / 5.4)), bay: len / Math.max(2, Math.round(len / 5.4)) });

  for (const o of BOXES) {
    const boundary = o.kind === "wall" && o.h >= 6;
    const lowWall = o.kind === "wall" && o.h < 6;
    const faceName = innerFace(o);
    const f = faceOf(o, faceName);
    const { bays, bay } = bayOf(f.len);
    const centre = (i: number) => -f.len / 2 + (i + 0.5) * bay;

    if (boundary) {
      // arcade bays carry the dressing: plates low, tags between arches, vines
      wallQuad(m, DECAL.hazard(), f, centre(0), 1.62, 1.5, 0.75);
      wallQuad(m, DECAL.posterA(), f, centre(1), 1.72, 1.15, 1.54, 0.035);
      if (bays > 3) wallQuad(m, DECAL.posterB(), f, centre(bays - 2), 1.78, 1.06, 1.42, 0.035);
      wallQuad(m, DECAL.graffitiA(), f, centre(2), 1.25, 2.1, 1.05, 0.03);
      if (rnd() > 0.4) wallQuad(m, DECAL.graffitiB(), f, centre(bays - 1), 1.14, 1.8, 0.9, 0.03, -0.02);
      if (rnd() > 0.5) wallQuad(m, DECAL.way(), f, centre(3) + 1.2, 2.05, 1.25, 0.62, 0.035);
      // climbing vines at the foot of the wall
      for (let i = 0; i < 3; i++) {
        if (rnd() > 0.62) continue;
        const a = centre(Math.floor(rnd() * bays)) + (rnd() - 0.5) * bay * 0.7;
        wallQuad(m, DECAL.vine(), f, a, 1.5 + rnd() * 0.5, 1.15 + rnd() * 0.8, 2.6 + rnd() * 1.1, 0.045);
      }
    } else if (lowWall) {
      wallQuad(m, DECAL.posterA(), f, -f.len * 0.22, 1.55, 0.8, 1.06, 0.035);
      wallQuad(m, DECAL.graffitiA(), f, f.len * 0.2, 1.2, 1.9, 0.95, 0.03);
      if (rnd() > 0.5) wallQuad(m, DECAL.hazard(), f, f.len * 0.36, 1.35, 1.1, 0.55, 0.035);
    } else if (o.kind === "building") {
      const span = f.len;
      wallQuad(m, DECAL.posterA(), f, -span * 0.34, 2.1, 0.86, 1.15, 0.04);
      wallQuad(m, DECAL.way(), f, span * 0.34, 2.6, 1.3, 0.65, 0.04);
      wallQuad(m, DECAL.hazard(), f, span * 0.12, 2.62, 1.15, 0.58, 0.04);
      // hanging banner from a pole above the door
      const bp = facePoint(f, -span * 0.06, 3.05, 0.5);
      const banner = new THREE.PlaneGeometry(0.86, 1.75);
      m.add(banner, DECAL.banner(), { x: bp.x, y: bp.y, z: bp.z, ry: bp.ry + Math.PI / 2 });
      const rod = facePoint(f, -span * 0.06, 3.95, 0.5);
      m.add(boxGeo(0.05, 0.05, 1.2, 2), rustedMetal(), { x: rod.x, y: rod.y, z: rod.z, ry: rod.ry + Math.PI / 2 });
      // side face: tag at knee height + a vine up the corner
      const sideName = faceName === "px" || faceName === "nx" ? "pz" : "px";
      const fs = faceOf(o, sideName);
      wallQuad(m, DECAL.graffitiB(), fs, fs.len * 0.12, 1.15, 1.7, 0.85, 0.03);
      wallQuad(m, DECAL.vine(), fs, -fs.len * 0.36, 1.6, 1.3, 3.0, 0.045);
    } else if (o.kind === "crate" && o.w <= 3.2 && o.h < 1.4) {
      // stencilled supply crates: one mark per side, sitting on the timber
      const size = Math.min(0.62, Math.min(o.w, o.h) * 0.55);
      for (const nm of ["px", "nx", "pz", "nz"] as const) {
        const fc = faceOf(o, nm);
        wallQuad(m, DECAL.stencil(), fc, 0, o.h * 0.5, size, size, 0.03);
      }
      if (rnd() > 0.5) {
        const top = new THREE.PlaneGeometry(size, size);
        top.rotateX(-Math.PI / 2);
        m.add(top, DECAL.stencil(), { x: o.x + (rnd() - 0.5) * o.w * 0.3, y: o.h + 0.012, z: o.z + (rnd() - 0.5) * o.d * 0.3, ry: rnd() * 6 });
      }
    } else if (o.kind === "barrier") {
      // painted hazard band down the arena-facing side
      const band = faceOf(o, faceName);
      wallQuad(m, DECAL.stripes(), band, 0, o.h * 0.55, o.w * 0.92, 0.28, 0.035);
    }
  }

  m.finish(root, false, true);
}

/* ================================================================== *
 * ground detail: paving, kerbs, drifts, puddles, ruts
 * ================================================================== */

function addGroundDetail(root: THREE.Group, rnd: () => number): void {
  const m = new Merger();
  // warm, dust-blown stone rather than a grey car park
  const paving = tinted(concrete(), "pavingWarmA", 0xd9ccb2);
  const kerbMat = concreteDark();
  const sand = groundSand();

  // a worn paved apron around the centre of the arena, with slabs missing
  const step = 0.98;
  const pavingWorn = concreteDark();
  const pavingWarm = tinted(concrete(), "pavingWarm", 0xd9cdb4);
  for (let gx = -10; gx <= 10; gx++) {
    for (let gz = -10; gz <= 10; gz++) {
      const x = gx * step;
      const z = gz * step;
      const r = Math.hypot(x, z);
      if (r > 9.4) continue;
      if (blocked(x, z, -0.3)) continue;              // under a crate: skip
      if (rnd() < 0.11) continue;                     // missing slab, sand below
      const y = 0.032 + (rnd() - 0.5) * 0.014;
      const pick = rnd();
      const mat = pick > 0.78
        ? pavingWorn
        : pick > 0.62
          ? pavingWarm
          : paving;
      m.add(chamferGeo(step * 0.9, 0.07, step * 0.9, 0.016, 1.4), mat, {
        x: x + (rnd() - 0.5) * 0.04, y, z: z + (rnd() - 0.5) * 0.04,
        ry: (rnd() - 0.5) * 0.03,
      });
    }
  }
  // kerb ring bounding the apron
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2;
    const x = Math.cos(a) * 9.9;
    const z = Math.sin(a) * 9.9;
    if (blocked(x, z, -0.2)) continue;
    m.add(chamferGeo(1.34, 0.16, 0.34, 0.03, 1.1), kerbMat, { x, y: 0.08, z, ry: -a + Math.PI / 2 });
  }

  // wind-blown sand drifts banking up against the walls and buildings
  for (const o of BOXES) {
    if (o.kind === "crate") continue;
    const f = faceOf(o, innerFace(o));
    const n = Math.max(2, Math.round(f.len / 3.4));
    for (let i = 0; i < n; i++) {
      if (rnd() > 0.78) continue;
      const a = -f.len / 2 + (i + 0.5) * (f.len / n) + (rnd() - 0.5) * 0.9;
      const p = facePoint(f, a, 0, 0.45 + rnd() * 0.5);
      const rad = 0.9 + rnd() * 1.3;
      m.add(driftGeo(rad, 0.1 + rnd() * 0.16, i + Math.round(p.x * 7)), sand, { x: p.x, y: -0.02, z: p.z, ry: rnd() * 6 });
    }
  }
  // low drifts out in the open, where the wind funnels between cover
  for (let i = 0; i < 14; i++) {
    const x = (rnd() - 0.5) * HALF * 1.7;
    const z = (rnd() - 0.5) * HALF * 1.7;
    if (blocked(x, z, 0.6)) continue;
    const rad = 1.2 + rnd() * 1.8;
    m.add(driftGeo(rad, 0.05 + rnd() * 0.07, i + 40), sand, { x, y: -0.03, z, ry: rnd() * 6 });
  }

  m.finish(root, false, true);

  /* ---- puddles: dark, almost mirror-smooth discs in the hollows ---- */
  const water = new THREE.MeshStandardMaterial({
    color: 0x2d3128, roughness: 0.06, metalness: 0.35, transparent: true, opacity: 0.82,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const puddles = new Merger();
  const spots: [number, number][] = [[6.4, -4.2], [-7.8, 3.6], [-3.2, -8.4], [8.6, 7.1], [1.4, 11.2]];
  for (const [x, z] of spots) {
    const r = 0.7 + rnd() * 1.1;
    const geo = new THREE.CircleGeometry(r, 18);
    geo.rotateX(-Math.PI / 2);
    puddles.add(geo, water, { x, y: 0.026, z, sx: 1.35, sz: 0.8, ry: rnd() * 3 });
  }
  puddles.finish(root, false, false);
}

/* ================================================================== *
 * overhead services: cables strung between the buildings and the wall
 * ================================================================== */

function addCables(root: THREE.Group, rnd: () => number): void {
  const m = new Merger();
  const wire = rustedMetal();
  const anchors: THREE.Vector3[] = [];
  for (const o of BOXES) {
    if (o.kind === "building") {
      anchors.push(new THREE.Vector3(o.x, o.h + 0.9, o.z));
      anchors.push(new THREE.Vector3(o.x + o.w * 0.3, o.h + 0.4, o.z - o.d * 0.3));
    } else if (o.kind === "wall" && o.h >= 6) {
      anchors.push(new THREE.Vector3(o.x, o.h - 0.4, o.z));
    }
  }
  let made = 0;
  for (let i = 0; i < anchors.length && made < 10; i++) {
    for (let j = i + 1; j < anchors.length && made < 10; j++) {
      const a = anchors[i];
      const b = anchors[j];
      const d = a.distanceTo(b);
      if (d < 12 || d > 42) continue;
      if (rnd() > 0.5) continue;
      const sag = 0.5 + d * 0.045;
      m.add(cableSagGeo(a, b, sag, 0.022), wire, {});
      // a second, slack line alongside — cables are never run singly
      m.add(cableSagGeo(a.clone().add(new THREE.Vector3(0, -0.22, 0)), b.clone().add(new THREE.Vector3(0, -0.22, 0)), sag + 0.25, 0.016), wire, {});
      // insulation discs near the anchors
      for (const [p, q] of [[a, b], [b, a]] as [THREE.Vector3, THREE.Vector3][]) {
        const dir = q.clone().sub(p).normalize();
        for (let k = 1; k <= 2; k++) {
          const at = p.clone().addScaledVector(dir, k * 0.55);
          m.add(chamferGeo(0.06, 0.12, 0.06, 0.02, 2), paintedMetal(), { x: at.x, y: at.y - 0.06, z: at.z });
        }
      }
      made++;
    }
  }
  m.finish(root, true, false);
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
  scenery.add(distantTown(50));

  /* ---------------- collidable geometry ---------------- */
  for (const o of BOXES) {
    if (o.kind === "wall") statics.add(buildWall(o, statics, rnd));
    else if (o.kind === "building") statics.add(buildBuilding(o, rnd));
    else if (o.kind === "barrier") statics.add(buildBarrier(o));
    else statics.add(buildCrate(o, rnd));
  }
  addContactBatches(scene);

  /* ---------------- surface detail: paving, drifts, pooled water ------------- */
  addGroundDetail(statics, rnd);
  /* ---------------- image decals: posters, plates, tags, vines --------------- */
  addEnvDecals(statics, rnd);
  /* ---------------- overhead cables between structures ---------------------- */
  addCables(statics, rnd);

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
