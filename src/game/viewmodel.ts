/**
 * First-person view model: the held weapon plus the player's own arms.
 *
 * This lives outside `engine.ts` so the exact same assembly can be built and
 * measured head-lessly (see `tools/fp-preview.mjs`) — the ADS framing, the hand
 * placement and the sleeve length are all verifiable without a GPU.
 *
 * Frame of reference: the view model sits in camera space, -z forward. An arm
 * group is anchored at the *hand*; the sleeve runs back along +z towards the
 * shoulder and is deliberately short enough that it can never reach the near
 * plane when the weapon is pulled in for ADS.
 */
import * as THREE from "three";
import { WEAPONS } from "./config";
import { Merger } from "./geo";
import { makeWeapon } from "./models";
import { burlapTex, cloneTex, compositeTex, corduraTex, leatherTex, skinTex } from "./textures";

/* ------------------------------------------------------------------ *
 * materials — matched to the multiplayer soldier in models.ts
 * ------------------------------------------------------------------ */

const cache = new Map<string, THREE.Material>();
const once = <T extends THREE.Material>(key: string, make: () => T): T => {
  let m = cache.get(key) as T | undefined;
  if (!m) {
    m = make();
    cache.set(key, m);
  }
  return m;
};

/** olive field-shirt sleeve: the same cordura/burlap family as the body model */
export const sleeveMat = () =>
  once("vmSleeve", () => {
    const b = burlapTex();
    return new THREE.MeshPhysicalMaterial({
      map: cloneTex(b.map, 3, 3),
      normalMap: cloneTex(b.normalMap, 3, 3),
      color: 0x5d6b45,
      roughness: 0.95,
      metalness: 0,
      sheen: 0.45,
      sheenRoughness: 0.85,
      sheenColor: new THREE.Color(0xfff0d8),
      envMapIntensity: 0.9,
    });
  });

/** rolled cuff / hem band, a shade darker so the sleeve reads as fabric */
export const cuffMat = () =>
  once("vmCuff", () => {
    const c = corduraTex();
    return new THREE.MeshPhysicalMaterial({
      map: cloneTex(c.map, 6, 6),
      normalMap: cloneTex(c.normalMap, 6, 6),
      roughnessMap: cloneTex(c.rm, 6, 6),
      metalnessMap: cloneTex(c.rm, 6, 6),
      color: 0x49533a,
      roughness: 1,
      metalness: 0.02,
      envMapIntensity: 0.9,
    });
  });

/** pebbled leather glove palm and fingers */
export const gloveMat = () =>
  once("vmGlove", () => {
    const l = leatherTex();
    return new THREE.MeshPhysicalMaterial({
      map: cloneTex(l.map, 3, 3),
      normalMap: cloneTex(l.normalMap, 3, 3),
      roughnessMap: cloneTex(l.rm, 3, 3),
      metalnessMap: cloneTex(l.rm, 3, 3),
      color: 0x4a3a2c,
      roughness: 1,
      metalness: 0.1,
      sheen: 0.18,
      sheenRoughness: 0.5,
      sheenColor: new THREE.Color(0xa98f6f),
      envMapIntensity: 1.0,
    });
  });

/** hard composite knuckle guard */
export const knuckleMat = () =>
  once("vmKnuckle", () => {
    const c = compositeTex();
    return new THREE.MeshPhysicalMaterial({
      map: cloneTex(c.map, 4, 4),
      normalMap: cloneTex(c.normalMap, 4, 4),
      roughnessMap: cloneTex(c.rm, 4, 4),
      metalnessMap: cloneTex(c.rm, 4, 4),
      color: 0x2f332c,
      roughness: 1,
      metalness: 0.2,
      clearcoat: 0.4,
      clearcoatRoughness: 0.5,
    });
  });

/** the strip of skin between cuff and glove */
export const skinStripMat = () =>
  once("vmSkin", () => {
    const s = skinTex();
    return new THREE.MeshPhysicalMaterial({
      map: cloneTex(s.map, 2, 2),
      normalMap: cloneTex(s.normalMap, 2, 2),
      color: 0xd8ab86,
      roughness: 0.72,
      metalness: 0,
      sheen: 0.3,
      sheenColor: new THREE.Color(0xff9c78),
      envMapIntensity: 0.85,
    });
  });

/* ------------------------------------------------------------------ *
 * one arm
 * ------------------------------------------------------------------ */

export interface ArmOptions {
  /** curl of the fingers around the grip, 0 = open, 1 = closed */
  curl?: number;
  /** adds the hard knuckle guard (trigger hand) */
  guard?: boolean;
  /** length of the visible sleeve behind the hand */
  sleeve?: number;
  /** how far the forearm drops away from the hand, radians (keeps the sleeve
   *  heading for the bottom of the screen instead of pointing at the camera) */
  drop?: number;
  /** forearm swing left/right, radians */
  swing?: number;
}

/**
 * Builds one forearm+glove. The hand is at the group's origin, palm facing -z,
 * so the caller only has to place and rotate it on the weapon.
 */
export function buildArm(o: ArmOptions = {}): THREE.Group {
  const { curl = 1, guard = true, sleeve = 0.17, drop = 0.95, swing = 0.3 } = o;
  const glove = gloveMat();
  const cuff = cuffMat();
  const plate = knuckleMat();
  const fabric = sleeveMat();
  const skin = skinStripMat();
  const g = new THREE.Group();
  const m = new Merger();

  /* ---- hand ---- */
  m.addChamfer(0.074, 0.088, 0.098, 0.018, glove, { z: 0.006 }, 7);            // palm + back
  m.addChamfer(0.07, 0.03, 0.05, 0.012, glove, { y: 0.038, z: -0.022 }, 9);    // knuckle mass
  for (let i = 0; i < 4; i++) {
    const t = (i - 1.5) * 0.0184;
    const len = i === 0 ? 0.94 : i === 3 ? 0.86 : 1;
    m.addChamfer(0.0165, 0.028 * len, 0.046, 0.006, glove, { x: t, y: 0.006, z: -0.062, rx: 0.3 * curl }, 9);
    m.addChamfer(0.0155, 0.024 * len, 0.038, 0.005, glove, { x: t, y: 0.02, z: -0.084, rx: 0.95 * curl }, 10);
    m.addChamfer(0.0135, 0.02 * len, 0.026, 0.004, glove, { x: t, y: 0.041, z: -0.097, rx: 1.45 * curl }, 10);
    if (guard) m.addChamfer(0.0175, 0.011, 0.022, 0.004, plate, { x: t, y: 0.048, z: -0.036, rx: 0.18 }, 11);
  }
  // opposed thumb wrapping the far side of the grip
  m.addChamfer(0.023, 0.027, 0.056, 0.009, glove, { x: -0.037, y: 0.016, z: -0.03, rz: 0.55, rx: -0.25 * curl }, 9);
  m.addChamfer(0.02, 0.024, 0.03, 0.007, glove, { x: -0.03, y: 0.03, z: -0.062, rz: 0.35, rx: 0.6 * curl }, 10);
  // padded cuff on the glove itself
  m.addChamfer(0.082, 0.094, 0.032, 0.014, cuff, { z: 0.062 }, 8);
  m.addBox(0.086, 0.014, 0.02, cuff, { y: 0.03, z: 0.062 }, 12);

  const hand = new THREE.Group();
  m.finish(hand, false, false);
  g.add(hand);

  /* ---- forearm: its own group, rotated so the sleeve runs down and out of
     frame. Pointing it straight back at the camera is what makes a view model
     fill the screen when you aim. ---- */
  const fore = new THREE.Group();
  fore.position.set(0, 0.004, 0.05);
  fore.rotation.set(drop, swing, 0);
  const fm = new Merger();
  fm.addCyl(0.037, 0.04, 0.03, 10, skin, { z: 0.014, rx: Math.PI / 2 }, 6);     // bare wrist
  fm.addCyl(0.045, 0.052, sleeve, 12, fabric, { z: 0.03 + sleeve * 0.5, rx: Math.PI / 2 }, 4);
  fm.addCyl(0.053, 0.055, 0.024, 12, fabric, { z: 0.042 }, 5);                  // rolled hem
  fm.addBox(0.075, 0.012, 0.048, fabric, { y: -0.026, z: 0.1 }, 9);             // fold crease
  fm.addBox(0.02, 0.03, 0.026, cuff, { x: 0.03, y: 0.036, z: 0.06 }, 12);       // sleeve tab
  fm.addCyl(0.047, 0.047, 0.013, 12, cuff, { z: 0.052, rx: Math.PI / 2 }, 8);   // wrist strap
  fm.finish(fore, false, false);
  g.add(fore);

  return g;
}

/* ------------------------------------------------------------------ *
 * geometry trim
 * ------------------------------------------------------------------ */

/**
 * Cuts the weapon at `cutZ` (model space, +z towards the shooter) and returns
 * trimmed copies of every mesh.
 *
 * The first-person model is held ~35 cm from the eye, so a full-length rifle
 * butt would sit *behind the camera*: the near plane slices it open and the
 * stock ends up smeared across the screen. Retail shooters ship a shortened
 * view-model stock for exactly this reason — so does this one. Triangles are
 * clipped against the plane (not just dropped) so the cut edge is clean, and
 * the trimmed buffers are private copies, leaving the shared gun geometry that
 * the world actors use untouched.
 */
function trimWeapon(weapon: THREE.Group, cutZ: number) {
  weapon.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.userData.keepFull) return;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const nor = geo.attributes.normal as THREE.BufferAttribute | undefined;
    const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
    if (!pos) return;
    const idx = geo.index;
    const count = idx ? idx.count : pos.count;
    const P: number[][] = [];
    const N: number[][] = [];
    const T: number[][] = [];
    const get = (i: number, k: number) => (idx ? idx.getX(i + k) : i + k);

    const push = (p: number[], n: number[] | null, t: number[] | null) => {
      P.push(p);
      if (n) N.push(n);
      if (t) T.push(t);
    };

    for (let i = 0; i < count; i += 3) {
      const ia = get(i, 0), ib = get(i, 1), ic = get(i, 2);
      const v = [
        [pos.getX(ia), pos.getY(ia), pos.getZ(ia)],
        [pos.getX(ib), pos.getY(ib), pos.getZ(ib)],
        [pos.getX(ic), pos.getY(ic), pos.getZ(ic)],
      ];
      const n = nor ? [
        [nor.getX(ia), nor.getY(ia), nor.getZ(ia)],
        [nor.getX(ib), nor.getY(ib), nor.getZ(ib)],
        [nor.getX(ic), nor.getY(ic), nor.getZ(ic)],
      ] : null;
      const t = uv ? [
        [uv.getX(ia), uv.getY(ia)],
        [uv.getX(ib), uv.getY(ib)],
        [uv.getX(ic), uv.getY(ic)],
      ] : null;

      // Sutherland–Hodgman against z <= cutZ
      const outV: number[][] = [], outN: number[][] = [], outT: number[][] = [];
      for (let k = 0; k < 3; k++) {
        const a = k, b = (k + 1) % 3;
        const da = v[a][2] - cutZ, db = v[b][2] - cutZ;
        if (da <= 0) { outV.push(v[a]); if (n) outN.push(n[a]); if (t) outT.push(t[a]); }
        if ((da <= 0) !== (db <= 0)) {
          const f = da / (da - db);
          outV.push([
            v[a][0] + (v[b][0] - v[a][0]) * f,
            v[a][1] + (v[b][1] - v[a][1]) * f,
            cutZ,
          ]);
          if (n) outN.push([
            n[a][0] + (n[b][0] - n[a][0]) * f,
            n[a][1] + (n[b][1] - n[a][1]) * f,
            n[a][2] + (n[b][2] - n[a][2]) * f,
          ]);
          if (t) outT.push([t[a][0] + (t[b][0] - t[a][0]) * f, t[a][1] + (t[b][1] - t[a][1]) * f]);
        }
      }
      for (let k = 1; k + 1 < outV.length; k++) {
        push(outV[0], n ? outN[0] : null, t ? outT[0] : null);
        push(outV[k], n ? outN[k] : null, t ? outT[k] : null);
        push(outV[k + 1], n ? outN[k + 1] : null, t ? outT[k + 1] : null);
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P.flat(), 3));
    if (N.length === P.length) g.setAttribute("normal", new THREE.Float32BufferAttribute(N.flat(), 3));
    if (T.length === P.length) g.setAttribute("uv", new THREE.Float32BufferAttribute(T.flat(), 2));
    g.computeBoundingSphere();
    mesh.geometry = g;
  });
}

/* ------------------------------------------------------------------ *
 * full view model
 * ------------------------------------------------------------------ */

/** How far the sight sits from the eye when aiming. Bigger = weapon reads
 *  smaller and leaves the view clear; this is the classic view-model FOV cheat,
 *  done with distance instead of a second projection. */
const STANDOFF: Record<string, number> = {
  pistol: 0.34,
  smg: 0.41,
  rifle: 0.44,
  sniper: 0.46,
  knife: 0.4,
};

/** The aim point stays a hair above the sight so the gun body sits low in the
 *  frame instead of covering the reticle. */
const AIM_LIFT = 0.006;

export interface ViewModel {
  /** weapon + arms, ready to hang under the camera-space holder */
  group: THREE.Group;
  /** weapon group on its own (mag/flash anchors read from its userData) */
  weapon: THREE.Group;
  muzzle: number;
  sight: { x: number; y: number; z: number };
  /** arm group that follows the reload beat */
  support: THREE.Group | null;
  supportBase: THREE.Vector3;
  /** detachable magazine prop, hidden until a reload */
  mag: THREE.Mesh | null;
  /** ADS standoff solved so the stock never crosses the near plane */
  standoff: number;
}

const magMat = () => once("vmMag", () => new THREE.MeshStandardMaterial({ color: 0x26282a, roughness: 0.52, metalness: 0.45 }));

export function buildViewModel(id: string): ViewModel {
  const cat = WEAPONS[id].cat;
  const weapon = makeWeapon(id);
  const sight = (weapon.userData.sight as { x?: number; y: number; z: number } | undefined) ?? { y: 0.07, z: -0.02 };
  const muzzle = (weapon.userData.muzzle as number) ?? -0.4;
  const group = new THREE.Group();
  group.add(weapon);

  /* hands: the support hand sits on the handguard, the trigger hand on the
     grip — both derived from the weapon's own length, not a magic number */
  const trigZ = cat === "pistol" ? 0.0 : cat === "sniper" ? 0.05 : 0.055;
  const trigger = buildArm({ curl: 1, guard: true, drop: 1.0, swing: 0.38 });
  trigger.position.set(0.03, -0.062, trigZ);
  trigger.rotation.set(0.32, 0.2, 0.05);
  group.add(trigger);

  let support: THREE.Group | null = null;
  const base = new THREE.Vector3();
  if (cat !== "knife") {
    const z = cat === "pistol" ? -0.05 : muzzle * (cat === "sniper" ? 0.5 : 0.42);
    const sy = cat === "pistol" ? -0.052 : -0.045;
    base.set(cat === "pistol" ? -0.014 : -0.026, sy, z);
    support = buildArm({ curl: cat === "pistol" ? 1.2 : 1, guard: false, sleeve: 0.17, drop: 0.9, swing: -0.42 });
    support.position.copy(base);
    support.rotation.set(0.3, -0.5, 0.2);
    group.add(support);
  }

  /* detachable magazine prop, only visible while reloading */
  let mag: THREE.Mesh | null = null;
  if (cat !== "knife") {
    mag = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.15, 0.08), magMat());
    mag.visible = false;
    weapon.add(mag);
  }

  /* shorten the view-model weapon behind the rear sight (see trimWeapon) */
  const sightOut = { x: sight.x ?? 0, y: sight.y, z: sight.z };
  trimWeapon(weapon, sightOut.z + 0.105);
  const standoff = standoffFor(cat);
  return { group, weapon, muzzle, sight: sightOut, support, supportBase: base, mag, standoff };
}

export const standoffFor = (cat: string) => STANDOFF[cat] ?? 0.44;

/** how far the weapon body reaches behind its own rear sight */
export function rearExtent(weapon: THREE.Object3D, sightZ: number) {
  const box = new THREE.Box3().setFromObject(weapon);
  return Math.max(0, box.max.z - sightZ);
}

/**
 * Standoff that keeps the stock clear of the near plane. A long rifle held at
 * the class default would otherwise have its butt crossing the camera, which is
 * what smears the gun across the screen the moment you aim.
 */
export function standoffForModel(cat: string, rear: number) {
  return Math.max(standoffFor(cat), rear + 0.06);
}

/**
 * The ADS pose: puts the model's own rear sight on the view axis at a
 * class-dependent standoff, with the gun body biased a hair below the reticle.
 */
export function adsPoseFromSight(cat: string, sight: { x?: number; y: number; z: number }, standoff?: number) {
  const d = standoff ?? standoffFor(cat);
  return {
    x: -(sight.x ?? 0),
    y: -sight.y + AIM_LIFT,
    z: -d - sight.z,
    rx: 0,
    ry: 0,
    rz: 0,
  };
}

/** convenience for headless tools: builds the model just to read its markers */
export function adsPoseFor(id: string) {
  const vm = buildViewModel(id);
  return adsPoseFromSight(WEAPONS[id].cat, vm.sight, vm.standoff);
}
