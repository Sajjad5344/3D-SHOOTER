/**
 * Architectural vocabulary for the arena.
 *
 * The first pass of the map was built from axis-aligned boxes because that is
 * what `boxGeo` gives you. Real(ish) architecture is mostly *profiles, arcs and
 * tapered masses*, so this module adds those as reusable builders that write
 * straight into a `Merger`:
 *
 *   mouldingGeo   extruded cornice / string-course profiles
 *   archRingGeo   semicircular arch band (blind arcades, door heads)
 *   archNicheGeo  the recessed panel behind an arch
 *   pierGeo       battered (tapered) buttress with a chamfered cap
 *   stairsGeo     treads + stringers
 *   railingGeo    rail, balusters and posts
 *   tubePathGeo   pipes / conduit with elbows
 *   cableSagGeo   catenary cables between two points
 *   dishGeo / tankGeo / acUnitGeo   rooftop clutter
 *   quoinCourse   alternating corner stones
 *
 * Everything is a merged BufferGeometry, so detail costs triangles and not
 * draw calls, and nothing here changes collision, layout or gameplay.
 */
import * as THREE from "three";
import { chamferGeo, cylGeo, metricUV, Merger, boxGeo, type Xf } from "./geo";

/** stacked-bevel moulding: profile is a list of [out, up] pairs, extruded along the face */
export function mouldingGeo(
  len: number,
  profile: [number, number][],
  uvScale = 1.2,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(profile[0][0], profile[0][1]);
  for (let i = 1; i < profile.length; i++) shape.lineTo(profile[i][0], profile[i][1]);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: len,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 1,
    curveSegments: 3,
    steps: 1,
  });
  // profile lives in XY, extrusion along +Z: centre it on the run
  geo.translate(0, 0, -len / 2);
  geo.rotateY(Math.PI / 2);
  geo.deleteAttribute("normal");
  return metricUV(geo, uvScale);
}

/** classic cavetto + ovolo cornice profile, ~0.2 m proud, 0.24 m tall */
export const CORNICE_PROFILE: [number, number][] = [
  [0, 0], [0.12, 0], [0.2, 0.05], [0.2, 0.09], [0.14, 0.13], [0.16, 0.17], [0.1, 0.22], [0, 0.24],
];

/** simple two-step string course */
export const BAND_PROFILE: [number, number][] = [
  [0, 0], [0.075, 0], [0.075, 0.05], [0.05, 0.075], [0.05, 0.11], [0, 0.11],
];

/** half-annulus arch band, extruded into a wall: radius r, band width b, depth d */
export function archRingGeo(r: number, b: number, d: number, uvScale = 1.2): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, r + b, 0, Math.PI, false);
  shape.lineTo(-r, 0);
  shape.absarc(0, 0, r, Math.PI, 0, true);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: d,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 1,
    curveSegments: 10,
    steps: 1,
  });
  geo.deleteAttribute("normal");
  return metricUV(geo, uvScale);
}

/** recessed arch panel (the dark opening under an `archRingGeo`) */
export function archNicheGeo(r: number, tall: number, uvScale = 1.2): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-r, 0);
  shape.lineTo(-r, tall);
  shape.absarc(0, tall, r, Math.PI, 0, true);
  shape.lineTo(r, 0);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape, 14);
  geo.deleteAttribute("normal");
  return metricUV(geo, uvScale);
}

/**
 * Battered buttress: a square pier that is widest at the ground and steps in
 * twice on the way up, finished with a chamfered cap and a plinth. Reads as
 * masonry rather than as another box because the silhouette tapers.
 */
export function addPier(
  m: Merger,
  mat: THREE.Material,
  capMat: THREE.Material,
  w: number,
  d: number,
  h: number,
  xf: Xf,
): void {
  const base = { ...xf };
  // plinth
  m.add(chamferGeo(w + 0.16, 0.34, d + 0.16, 0.03, 1.1), capMat, { ...base, y: (xf.y ?? 0) + 0.17 });
  // battered shaft in two stages
  const stage = h * 0.46;
  m.add(chamferGeo(w, stage, d, 0.028, 1.1), mat, { ...base, y: (xf.y ?? 0) + 0.34 + stage / 2 });
  m.add(chamferGeo(w * 0.84, stage, d * 0.84, 0.026, 1.1), mat, { ...base, y: (xf.y ?? 0) + 0.34 + stage * 1.5 });
  // cap + weathered shoulder
  m.add(chamferGeo(w * 0.94, 0.16, d * 0.94, 0.03, 1.1), capMat, { ...base, y: (xf.y ?? 0) + 0.34 + stage * 2 + 0.08 });
  m.add(boxGeo(w * 0.72, 0.06, d * 0.72, 1.1), capMat, { ...base, y: (xf.y ?? 0) + 0.34 + stage * 2 + 0.19 });
}

/** flight of stairs: treads, risers, stringers. Ascends along +X from the origin. */
export function addStairs(
  m: Merger,
  treadMat: THREE.Material,
  sideMat: THREE.Material,
  steps: number,
  tread: number,
  rise: number,
  width: number,
  xf: Xf,
): void {
  const ox = xf.x ?? 0;
  const oy = xf.y ?? 0;
  const oz = xf.z ?? 0;
  const ry = xf.ry ?? 0;
  const cos = Math.cos(ry), sin = Math.sin(ry);
  const place = (lx: number, ly: number, lz: number) => ({
    x: ox + lx * cos + lz * sin,
    y: oy + ly,
    z: oz - lx * sin + lz * cos,
    ry,
  });
  for (let i = 0; i < steps; i++) {
    const y = oy + rise * (i + 0.5);
    const p = place(tread * (i + 0.5), y - oy, 0);
    m.add(chamferGeo(tread * 1.04, rise, width, 0.012, 1.4), treadMat, { x: p.x, y, z: p.z, ry });
  }
  // stringers either side
  const run = tread * steps;
  const riseTotal = rise * steps;
  for (const s of [-1, 1]) {
    const p = place(run / 2, riseTotal / 2 - 0.1, s * (width / 2 + 0.07));
    m.add(boxGeo(run * 1.02, 0.22, 0.14, 1.2), sideMat, { x: p.x, y: p.y, z: p.z, ry, rz: -Math.atan2(riseTotal, run) });
  }
}

/** straight railing: top/bottom rails, posts and balusters. Runs along +X. */
export function addRailing(
  m: Merger,
  mat: THREE.Material,
  len: number,
  h: number,
  xf: Xf,
): void {
  const ry = xf.ry ?? 0;
  const cos = Math.cos(ry), sin = Math.sin(ry);
  const ox = xf.x ?? 0, oy = xf.y ?? 0, oz = xf.z ?? 0;
  const at = (lx: number, ly: number) => ({ x: ox + lx * cos, y: oy + ly, z: oz - lx * sin, ry });
  const top = at(0, h);
  m.add(chamferGeo(len, 0.07, 0.07, 0.02, 1.4), mat, { x: top.x, y: top.y, z: top.z, ry });
  const mid = at(0, h * 0.55);
  m.add(boxGeo(len, 0.035, 0.035, 1.4), mat, { x: mid.x, y: mid.y, z: mid.z, ry });
  const n = Math.max(2, Math.round(len / 0.42));
  for (let i = 0; i <= n; i++) {
    const lx = -len / 2 + (len / n) * i;
    const p = at(lx, h / 2);
    m.add(cylGeo(0.018, 0.018, h, 6, 1.4), mat, { x: p.x, y: p.y, z: p.z, ry });
  }
  for (const s of [-1, 1]) {
    const p = at((s * len) / 2, h / 2);
    m.add(chamferGeo(0.1, h + 0.08, 0.1, 0.02, 1.4), mat, { x: p.x, y: p.y, z: p.z, ry });
  }
}

/** pipe / conduit following a polyline, with a sphere elbow at every joint */
export function tubePathGeo(points: THREE.Vector3[], radius: number, radial = 5): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.02);
  const segs = Math.max(5, Math.round(curve.getLength() * 1.8));
  const geo = new THREE.TubeGeometry(curve, segs, radius, radial, false);
  return metricUV(geo, 2.5);
}

/** sagging cable between two points (catenary approximated by a quadratic) */
export function cableSagGeo(a: THREE.Vector3, b: THREE.Vector3, sag: number, radius = 0.018): THREE.BufferGeometry {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  mid.y -= sag;
  const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
  const segs = Math.max(4, Math.round(a.distanceTo(b) * 1.2));
  const geo = new THREE.TubeGeometry(curve, segs, radius, 4, false);
  return metricUV(geo, 3);
}

/** satellite dish on an L bracket (faces +Z by convention) */
export function addDish(m: Merger, dishMat: THREE.Material, armMat: THREE.Material, xf: Xf): void {
  const { x = 0, y = 0, z = 0, ry = 0 } = xf;
  const geo = new THREE.SphereGeometry(0.42, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.38);
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  m.add(metricUV(geo, 2), dishMat, { x, y, z, ry, rx: -0.5 });
  const rim = new THREE.TorusGeometry(0.42, 0.016, 5, 20);
  m.add(metricUV(rim, 3), armMat, { x, y, z, ry, rx: -0.5 + Math.PI / 2 });
  m.add(cylGeo(0.03, 0.03, 0.5, 6, 2), armMat, { x, y: y - 0.3, z: z + 0.12, ry, rx: 0.5 });
  m.add(chamferGeo(0.16, 0.16, 0.1, 0.02, 2), armMat, { x, y: y - 0.55, z });
}

/** rooftop water tank on legs */
export function addTank(m: Merger, tankMat: THREE.Material, bandMat: THREE.Material, xf: Xf): void {
  const { x = 0, y = 0, z = 0 } = xf;
  m.add(cylGeo(0.62, 0.62, 1.1, 14, 1.6), tankMat, { x, y: y + 0.95, z });
  m.add(cylGeo(0.64, 0.64, 0.06, 14, 2), bandMat, { x, y: y + 1.5, z });
  for (const yy of [0.62, 1.12]) {
    m.add(cylGeo(0.645, 0.645, 0.05, 14, 2), bandMat, { x, y: y + yy, z });
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    m.add(cylGeo(0.05, 0.05, 0.45, 6, 2), bandMat, {
      x: x + Math.cos(a) * 0.45, y: y + 0.22, z: z + Math.sin(a) * 0.45, rx: Math.sin(a) * 0.16, rz: -Math.cos(a) * 0.16,
    });
  }
  m.add(cylGeo(0.05, 0.05, 0.25, 6, 2), bandMat, { x: x + 0.5, y: y + 0.4, z, rz: Math.PI / 2 });
}

/** wall-mounted condensing unit with a fan and a drip hose */
export function addACUnit(m: Merger, shellMat: THREE.Material, metalMat: THREE.Material, xf: Xf): void {
  const { x = 0, y = 0, z = 0, ry = 0 } = xf;
  m.add(chamferGeo(0.72, 0.5, 0.34, 0.03, 1.6), shellMat, { x, y, z, ry });
  m.add(cylGeo(0.2, 0.2, 0.03, 14, 2), metalMat, { x, y, z: z + 0.18, ry, rx: Math.PI / 2 });
  m.add(cylGeo(0.03, 0.03, 0.36, 6, 2), metalMat, { x: x + 0.3, y: y - 0.4, z: z + 0.1, ry });
  m.add(boxGeo(0.08, 0.06, 0.14, 2), metalMat, { x, y: y - 0.26, z: z + 0.08, ry });
}

/** alternating stone quoins down a building corner */
export function addQuoins(
  m: Merger,
  mat: THREE.Material,
  x: number,
  z: number,
  h: number,
  dirX: number,
  dirZ: number,
  ry: number,
): void {
  const rows = Math.floor(h / 0.56);
  for (let i = 0; i < rows; i++) {
    const long = i % 2 === 0;
    const y = 0.28 + i * 0.56;
    const w = long ? 0.62 : 0.4;
    const d = long ? 0.36 : 0.58;
    m.add(chamferGeo(w, 0.5, d, 0.022, 1.2), mat, {
      x: x + (dirX * (w - 0.36)) / 2,
      y,
      z: z + (dirZ * (d - 0.36)) / 2,
      ry,
    });
  }
}

/* ================================================================== *
 * face-frame helpers
 *
 * Every wall face is described by its centre, its outward axis-aligned normal
 * and its length. Detail builders then place geometry in "face space": `along`
 * runs left-to-right across the face, `offset` pushes out of the wall. This
 * keeps the sign conventions of rotated geometry in one place instead of
 * scattered through the map code.
 * ================================================================== */

export interface FaceFrame {
  /** centre of the face in world space */
  cx: number;
  cz: number;
  /** outward unit normal (axis aligned) */
  nx: number;
  nz: number;
  /** face length across the wall */
  len: number;
}

export const faceOf = (o: { x: number; z: number; w: number; d: number }, face: "px" | "nx" | "pz" | "nz"): FaceFrame => {
  switch (face) {
    case "px": return { cx: o.x + o.w / 2, cz: o.z, nx: 1, nz: 0, len: o.d };
    case "nx": return { cx: o.x - o.w / 2, cz: o.z, nx: -1, nz: 0, len: o.d };
    case "pz": return { cx: o.x, cz: o.z + o.d / 2, nx: 0, nz: 1, len: o.w };
    default: return { cx: o.x, cz: o.z - o.d / 2, nx: 0, nz: -1, len: o.w };
  }
};

/** world transform for a point on a face */
export function facePoint(f: FaceFrame, along: number, y: number, offset = 0) {
  const tx = f.nz;
  const tz = -f.nx;
  return {
    x: f.cx + tx * along + f.nx * offset,
    y,
    z: f.cz + tz * along + f.nz * offset,
    ry: Math.atan2(f.nx, f.nz),
  };
}

/**
 * Cornice / string course as three stepped slabs. Cheap, orientates for free and
 * gives the same stepped silhouette as an extruded profile from any angle.
 */
export function addCornice(
  m: Merger,
  mat: THREE.Material,
  f: FaceFrame,
  y: number,
  height = 0.22,
  proud = 0.2,
): void {
  const steps: [number, number, number][] = [
    [proud * 0.45, height * 0.38, 0],
    [proud * 0.75, height * 0.3, height * 0.34],
    [proud, height * 0.32, height * 0.66],
  ];
  for (const [out, h, dy] of steps) {
    const p = facePoint(f, 0, y + dy + h / 2, out / 2);
    m.add(chamferGeo(f.len, h, out, Math.min(0.03, h * 0.3), 1.2), mat, { x: p.x, y: p.y, z: p.z, ry: p.ry });
  }
  // shadow line under the course
  const p = facePoint(f, 0, y + height, proud / 2 - 0.02);
  m.add(boxGeo(f.len, 0.03, 0.04, 1.2), mat, { x: p.x, y: p.y, z: p.z, ry: p.ry });
}

/** recessed blind arch: niche panel set back into the wall, stone ring proud */
export function addBlindArch(
  m: Merger,
  ring: THREE.Material,
  recess: THREE.Material,
  f: FaceFrame,
  along: number,
  baseY: number,
  r: number,
  tall: number,
): void {
  // the recess sits just proud of the wall so it reads as an opening, with a
  // dark inner panel behind the arch head
  const nip = facePoint(f, along, baseY, 0.035);
  m.add(archNicheGeo(r, tall, 1.1), recess, { x: nip.x, y: nip.y, z: nip.z, ry: nip.ry });
  const ringP = facePoint(f, along, baseY, 0.08);
  m.add(archRingGeo(r, 0.16, 0.14, 1.1), ring, { x: ringP.x, y: ringP.y, z: ringP.z, ry: ringP.ry });
  // jambs
  for (const s of [-1, 1]) {
    const j = facePoint(f, along + s * (r + 0.08), baseY + tall / 2 - 0.02, 0.075);
    m.add(chamferGeo(0.17, tall, 0.14, 0.02, 1.1), ring, { x: j.x, y: j.y, z: j.z, ry: j.ry });
  }
  // sill
  const sill = facePoint(f, along, baseY - 0.05, 0.09);
  m.add(chamferGeo(r * 2 + 0.42, 0.11, 0.2, 0.03, 1.1), ring, { x: sill.x, y: sill.y, z: sill.z, ry: sill.ry });
}

/** arrow loop: dark slit with a dressed stone surround */
export function addLoophole(
  m: Merger,
  ring: THREE.Material,
  dark: THREE.Material,
  f: FaceFrame,
  along: number,
  y: number,
  w = 0.16,
  h = 0.62,
): void {
  const surround = facePoint(f, along, y, 0.045);
  m.add(chamferGeo(w + 0.26, h + 0.26, 0.1, 0.03, 1.4), ring, { x: surround.x, y: surround.y, z: surround.z, ry: surround.ry });
  const slit = facePoint(f, along, y, 0.055);
  m.add(boxGeo(w, h, 0.12, 1.4), dark, { x: slit.x, y: slit.y, z: slit.z, ry: slit.ry });
  // splayed foot
  const foot = facePoint(f, along, y - h / 2 + 0.06, 0.05);
  m.add(chamferGeo(w + 0.34, 0.1, 0.12, 0.02, 1.4), ring, { x: foot.x, y: foot.y, z: foot.z, ry: foot.ry });
}

/** buttress standing against a face, pointing along the face normal */
export function addButtress(
  m: Merger,
  mat: THREE.Material,
  capMat: THREE.Material,
  f: FaceFrame,
  along: number,
  w: number,
  depth: number,
  h: number,
): void {
  const p = facePoint(f, along, 0, depth / 2 - 0.06);
  addPier(m, mat, capMat, w, depth, h, { x: p.x, y: 0, z: p.z, ry: p.ry });
}

/** merlon with a weathered chamfered cap, sitting on the coping */
export function addMerlon(
  m: Merger,
  mat: THREE.Material,
  capMat: THREE.Material,
  f: FaceFrame,
  along: number,
  y: number,
  w = 1.06,
  h = 0.66,
): void {
  const p = facePoint(f, along, y + h / 2, 0);
  m.add(chamferGeo(w, h, 0.52, 0.045, 1.2), mat, { x: p.x, y: p.y, z: p.z, ry: p.ry });
  const c = facePoint(f, along, y + h + 0.045, 0);
  m.add(chamferGeo(w + 0.1, 0.09, 0.62, 0.03, 1.2), capMat, { x: c.x, y: c.y, z: c.z, ry: c.ry });
  // embrasure floor between merlons
  const e = facePoint(f, along + w / 2 + 0.22, y + 0.12, 0.02);
  m.add(chamferGeo(0.26, 0.16, 0.56, 0.03, 1.2), capMat, { x: e.x, y: e.y, z: e.z, ry: e.ry });
}
