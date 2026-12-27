/**
 * Weapon and character models.
 *
 * Each model is assembled from primitives with realistic proportions, split by
 * material (blued steel, polymer, walnut, brass, fabric...) and merged down to
 * one mesh per material. That keeps the draw-call cost of a fully detailed gun
 * or soldier roughly the same as the old blocky version while the silhouette,
 * bevels and material breakup are in a completely different league.
 */
import * as THREE from "three";
import { WEAPONS } from "./config";
import { Merger } from "./geo";
import { brass, gunmetal, gunmetalDark, gunWood, polymer, tinted } from "./materials";
import { burlapTex, camoTex, cloneTex, corduraTex, leatherTex, skinTex } from "./textures";

/* ------------------------------------------------------------------ *
 * small material helpers (cached, shared between every instance)
 * ------------------------------------------------------------------ */

const matCache = new Map<string, THREE.Material>();
function once<T extends THREE.Material>(key: string, make: () => T): T {
  let m = matCache.get(key) as T | undefined;
  if (!m) {
    m = make();
    matCache.set(key, m);
  }
  return m;
}

const poly = () => polymer();
const steel = () => gunmetal();
const steelDark = () => gunmetalDark();
const wood = () => gunWood();
const brassMat = () => brass();

/** polymer tinted to a weapon-specific colour */
const olivePoly = (color: number) => tinted(polymer(), "polyTint" + color, color);
/** metal tinted to a weapon-specific colour */
const tintedSteel = (color: number) => tinted(gunmetal(), "steelTint" + color, color);

/* ------------------------------------------------------------------ *
 * geometry builder
 * ------------------------------------------------------------------ */

class GunBuilder {
  private m = new Merger();
  muzzle = -0.4;
  /**
   * Rear sight / optic centre in model space. The ADS pose centres this point
   * on the camera axis, so every weapon's sights line up exactly.
   */
  sight = { x: 0, y: 0.07, z: -0.05 };

  /** box helper; uv scales with size so textures never stretch */
  box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, uv = 1.6) {
    this.m.addBox(w, h, d, mat, { x, y, z, rx, ry, rz }, uv);
    return this;
  }

  /** box with rounded edges (receivers, grips, stocks, optic bodies) */
  chamfer(w: number, h: number, d: number, r: number, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, uv = 1.6) {
    this.m.addChamfer(w, h, d, r, mat, { x, y, z, rx, ry, rz }, uv);
    return this;
  }

  /** cylinder along z by default */
  cyl(r: number, len: number, mat: THREE.Material, x = 0, y = 0, z = 0, seg = 12, axis: "z" | "y" | "x" = "z", r2 = r) {
    const g = new THREE.CylinderGeometry(r2, r, len, seg, 1);
    if (axis === "z") g.rotateX(Math.PI / 2);
    else if (axis === "x") g.rotateZ(Math.PI / 2);
    g.translate(x, y, z);
    this.m.add(g, mat);
    return this;
  }

  sphere(r: number, mat: THREE.Material, x = 0, y = 0, z = 0, seg = 10) {
    const g = new THREE.SphereGeometry(r, seg, Math.max(6, seg - 2));
    g.translate(x, y, z);
    this.m.add(g, mat);
    return this;
  }

  /** rounded-ish rail: a base plus a few ridges */
  rail(len: number, y: number, z: number, mat: THREE.Material, w = 0.032) {
    this.box(w, 0.014, len, mat, 0, y, z, 0, 0, 0, 4);
    const n = Math.max(3, Math.round(len / 0.022));
    for (let i = 0; i < n; i++) {
      const t = -len / 2 + (i + 0.5) * (len / n);
      this.box(w * 0.92, 0.008, len / n * 0.45, mat, 0, y + 0.01, z + t, 0, 0, 0, 4);
    }
    return this;
  }

  /**
   * Socket-head screw / rivet: a tiny cylinder that sits proud of the surface.
   * A handful of these per weapon is what makes a receiver read as machined and
   * bolted rather than moulded in one piece.
   */
  screw(r: number, x: number, y: number, z: number, axis: "x" | "y" | "z" = "y", mat: THREE.Material = steel()) {
    this.cyl(r, r * 1.1, mat, x, y, z, 6, axis);
    return this;
  }

  /** line of fasteners along the side of a receiver */
  screws(n: number, r: number, x: number, y: number, z: number, step: number) {
    for (let i = 0; i < n; i++) this.screw(r, x, y, z + i * step, "x");
    return this;
  }

  /** a loaded round sitting at the top of a magazine */
  topRound(x: number, y: number, z: number, r = 0.0055, len = 0.032) {
    this.cyl(r, len, brassMat(), x, y, z, 8);
    this.cyl(r * 0.86, 0.012, brassMat(), x, y, z - len / 2 - 0.004, 8, "z", r * 0.4);
    return this;
  }

  finish(): THREE.Group {
    const g = this.m.finish(new THREE.Group(), true, false);
    g.userData.muzzle = this.muzzle;
    g.userData.sight = { ...this.sight };
    return g;
  }
}

/* ------------------------------------------------------------------ *
 * weapons
 * ------------------------------------------------------------------ */

function buildPistol(id: "glock" | "usp" | "deagle") {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.07, z: 0.02 };
  const big = id === "deagle" ? 1.3 : 1;
  const bodyMat = id === "deagle" ? steelDark() : poly();
  const slideMat = id === "deagle" ? steel() : steelDark();

  // frame
  b.box(0.028, 0.036, 0.15 * big, bodyMat, 0, 0.012, -0.045 * big, 0, 0, 0, 2.6);
  // accessory rail
  b.box(0.022, 0.012, 0.05, bodyMat, 0, -0.008, -0.105 * big, 0, 0, 0, 3);
  // slide
  b.box(0.03, 0.034, 0.185 * big, slideMat, 0, 0.048, -0.055 * big, 0, 0, 0, 2.4);
  // slide serrations
  for (let i = 0; i < 5; i++) {
    b.box(0.031, 0.03, 0.006, slideMat, 0, 0.048, 0.01 * big + i * 0.009, 0, 0, 0, 4);
  }
  // ejection port
  b.box(0.032, 0.016, 0.05, poly(), 0.001, 0.052, -0.03 * big, 0, 0, 0, 3);
  // barrel + crown
  b.cyl(0.0105, 0.035, steel(), 0, 0.048, -0.16 * big, 12);
  b.cyl(0.012, 0.008, steelDark(), 0, 0.048, -0.18 * big, 12);
  // sights
  if (id !== "deagle") {
    b.box(0.006, 0.008, 0.006, steel(), 0, 0.07, -0.135 * big);
    b.box(0.02, 0.007, 0.005, steel(), 0, 0.07, 0.028 * big);
  } else {
    b.box(0.02, 0.008, 0.05, steel(), 0, 0.07, -0.05 * big);
  }
  // trigger guard
  b.box(0.006, 0.006, 0.052, bodyMat, 0, -0.012, -0.03 * big);
  b.box(0.006, 0.03, 0.006, bodyMat, 0, 0.002, -0.056 * big);
  // trigger
  b.box(0.006, 0.018, 0.008, steel(), 0, 0.004, -0.012, 0.25, 0, 0);
  // grip
  b.box(0.028, 0.108 * big, 0.05, bodyMat, 0, -0.062, 0.02, -0.24, 0, 0, 2.4);
  // grip panels / texture
  b.box(0.03, 0.07, 0.036, steelDark(), 0, -0.062, 0.023, -0.24, 0, 0, 3);
  // mag base
  b.box(0.026, 0.012, 0.048, steelDark(), 0, -0.115 * big, 0.035, -0.24, 0, 0, 3);
  // hammer / back plate
  b.box(0.02, 0.018, 0.012, steel(), 0, 0.05, 0.045, 0.2, 0, 0);

  // ---- manufacturing detail: controls, fasteners, grip texture
  b.screws(2, 0.0032, -0.016, 0.008, -0.03 * big, 0.045);
  b.box(0.007, 0.009, 0.028, steel(), 0.0155, 0.004, 0.022 * big, 0, 0, 0, 9);      // slide stop
  b.box(0.006, 0.011, 0.011, steelDark(), 0.0155, 0.02, 0.048 * big, 0, 0, 0, 9);   // takedown lever
  b.cyl(0.0048, 0.007, steelDark(), 0.0155, 0.01, 0.024, 8, "x");                    // mag release
  b.box(0.004, 0.006, 0.026, steelDark(), 0.0155, 0.052, -0.055 * big, 0, 0, 0, 9);  // extractor
  b.box(0.003, 0.005, 0.005, steel(), 0.012, 0.062, -0.128 * big);                    // front sight dot
  for (const sx of [-1, 1]) b.box(0.003, 0.004, 0.004, steel(), sx * 0.006, 0.071, 0.028 * big); // rear dots
  for (let i = 0; i < 6; i++) b.box(0.0305, 0.005, 0.005, poly(), 0, -0.028 - i * 0.015, 0.048, -0.24, 0, 0, 12);
  b.box(0.027, 0.007, 0.052, steelDark(), 0, -0.119 * big, 0.036, -0.24, 0, 0, 9);   // mag floorplate
  let muzzle = -0.19 * big;
  if (id === "usp") {
    // suppressor
    b.cyl(0.021, 0.17, steelDark(), 0, 0.048, -0.26);
    b.cyl(0.023, 0.012, steel(), 0, 0.048, -0.345);
    b.cyl(0.023, 0.012, steel(), 0, 0.048, -0.185);
    muzzle = -0.36;
  }
  if (id === "deagle") {
    // slide vents + heavier muzzle
    for (let i = 0; i < 3; i++) b.box(0.032, 0.01, 0.016, poly(), 0, 0.056, -0.1 * big - i * 0.02, 0, 0, 0, 4);
    muzzle = -0.21 * big;
  }
  b.muzzle = muzzle;
  return b.finish();
}

function buildUzi() {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.075, z: 0.02 };
  const body = tintedSteel(0x3a3d42);
  // receiver
  b.box(0.07, 0.085, 0.3, body, 0, 0.01, -0.06, 0, 0, 0, 2);
  // top cover with ribs
  b.box(0.062, 0.02, 0.22, steelDark(), 0, 0.06, -0.06, 0, 0, 0, 3);
  for (let i = 0; i < 4; i++) b.box(0.058, 0.008, 0.014, steelDark(), 0, 0.072, -0.12 + i * 0.05, 0, 0, 0, 4);
  // barrel + shroud
  b.cyl(0.018, 0.16, steel(), 0, 0.015, -0.28);
  b.box(0.05, 0.026, 0.06, body, 0, 0.015, -0.21, 0, 0, 0, 3);
  b.cyl(0.024, 0.02, steelDark(), 0, 0.015, -0.36);
  // front sight
  b.box(0.008, 0.022, 0.008, steel(), 0, 0.042, -0.31);
  // rear sight
  b.box(0.03, 0.014, 0.012, steel(), 0, 0.075, 0.02);
  // grip + magazine housing
  b.box(0.048, 0.19, 0.062, body, 0, -0.11, 0.03, 0, 0, 0, 2.2);
  b.box(0.04, 0.16, 0.05, poly(), 0, -0.14, 0.03, 0, 0, 0, 2.6);
  // trigger
  b.box(0.008, 0.03, 0.01, steel(), 0, -0.02, 0.005, 0.2, 0, 0);
  b.box(0.03, 0.02, 0.02, steelDark(), 0, -0.012, 0.005);
  // folding stock (rods)
  for (const s of [-1, 1]) b.box(0.008, 0.008, 0.16, steelDark(), s * 0.024, 0.03, 0.16);
  b.box(0.06, 0.05, 0.014, steelDark(), 0, 0.02, 0.245, 0, 0, 0, 3);
  // sling loop
  b.box(0.006, 0.03, 0.006, steel(), -0.036, -0.02, 0.05);
  // ---- stamped receiver detail: ribs, latches, fasteners
  for (const sx of [-1, 1]) {
    b.box(0.004, 0.012, 0.2, steelDark(), sx * 0.026, 0.02, -0.05, 0, 0, 0, 8);
    b.box(0.004, 0.008, 0.18, steelDark(), sx * 0.026, -0.012, -0.04, 0, 0, 0, 8);
  }
  b.box(0.03, 0.008, 0.026, steel(), 0, 0.05, 0.055, 0, 0, 0, 9);               // top cover latch
  b.box(0.012, 0.014, 0.03, steelDark(), 0, 0.056, -0.02, 0, 0, 0, 9);          // charging handle
  b.screws(2, 0.0032, 0.026, 0.024, 0.06, 0.05);
  b.box(0.032, 0.008, 0.048, steelDark(), 0, -0.245, -0.02, 0, 0, 0, 9);        // mag baseplate
  b.box(0.02, 0.008, 0.02, steel(), 0.018, 0.03, 0.055, 0, 0, 0, 10);           // selector
  for (let i = 0; i < 4; i++) b.box(0.0385, 0.005, 0.006, poly(), 0, -0.07 - i * 0.02, 0.05, -0.14, 0, 0, 12);
  b.muzzle = -0.375;
  return b.finish();
}

function buildMp5() {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.06, z: 0.02 };
  const body = tintedSteel(0x25282c);
  // receiver
  b.box(0.062, 0.08, 0.36, body, 0, 0.01, -0.02, 0, 0, 0, 2);
  // cocking tube
  b.cyl(0.017, 0.2, steelDark(), 0, 0.048, -0.13);
  // handguard
  b.box(0.062, 0.062, 0.15, poly(), 0, -0.005, -0.26, 0, 0, 0, 2.6);
  for (let i = 0; i < 4; i++) b.box(0.066, 0.05, 0.012, poly(), 0, -0.005, -0.32 + i * 0.035, 0, 0, 0, 3);
  // barrel + hooded sight
  b.cyl(0.012, 0.12, steel(), 0, 0.012, -0.4);
  b.cyl(0.026, 0.03, steelDark(), 0, 0.012, -0.47);
  b.box(0.022, 0.032, 0.03, steelDark(), 0, 0.038, -0.44);
  // rear drum sight
  b.cyl(0.019, 0.02, steelDark(), 0, 0.05, 0.02, 14, "x");
  // curved magazine
  b.box(0.028, 0.13, 0.05, steelDark(), 0, -0.09, -0.16, 0.32, 0, 0, 3);
  b.box(0.026, 0.08, 0.046, steelDark(), 0, -0.2, -0.19, 0.62, 0, 0, 3);
  // pistol grip
  b.box(0.04, 0.15, 0.05, poly(), 0, -0.1, 0.03, -0.22, 0, 0, 2.6);
  // trigger + guard
  b.box(0.008, 0.026, 0.01, steel(), 0, -0.015, 0.0, 0.2, 0, 0);
  b.box(0.03, 0.006, 0.05, body, 0, -0.03, 0.0);
  // buttstock
  b.box(0.04, 0.07, 0.14, body, 0, 0.03, 0.2);
  b.box(0.045, 0.1, 0.02, steelDark(), 0, 0.02, 0.28, 0, 0, 0, 3);
  // sling loops
  b.box(0.006, 0.026, 0.006, steel(), -0.034, -0.03, 0.06);
  // ---- trigger group, selector, fasteners and magazine detail
  b.box(0.052, 0.03, 0.045, poly(), 0, -0.045, 0.03, 0, 0, 0, 3);               // trigger housing
  b.cyl(0.008, 0.012, steelDark(), 0.03, -0.04, 0.035, 8, "x");                 // selector switch
  b.box(0.014, 0.008, 0.024, steelDark(), 0.032, -0.038, 0.02, 0, 0, 0, 10);    // selector lever
  b.box(0.03, 0.01, 0.028, steelDark(), 0, -0.13, -0.16, 0, 0, 0, 9);           // magwell lip
  for (let i = 0; i < 3; i++) b.box(0.032, 0.005, 0.012, steelDark(), 0, -0.1 - i * 0.04, -0.172, 0.32, 0, 0, 10);
  b.box(0.03, 0.008, 0.046, steelDark(), 0, -0.245, -0.19, 0.62, 0, 0, 9);      // mag floorplate
  b.screws(2, 0.0032, 0.033, 0.006, -0.22, 0.05);
  b.box(0.05, 0.008, 0.03, steelDark(), 0, 0.045, -0.335, 0, 0, 0, 10);         // handguard rail stub
  b.muzzle = -0.5;
  return b.finish();
}

function buildP90() {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.09, z: 0.0 };
  const shell = olivePoly(0x5b6b4a);
  // main shell: bullpup profile
  b.box(0.075, 0.11, 0.42, shell, 0, 0.005, -0.02, 0, 0, 0, 2);
  b.box(0.06, 0.03, 0.36, shell, 0, 0.062, -0.02, 0, 0, 0, 2.4);
  // integrated optic sits above the top mounted magazine
  b.box(0.04, 0.03, 0.14, steelDark(), 0, 0.148, -0.07, 0, 0, 0, 3);
  b.cyl(0.013, 0.12, steel(), 0, 0.152, -0.07);
  b.cyl(0.017, 0.016, steelDark(), 0, 0.152, -0.132);
  b.box(0.026, 0.03, 0.028, steelDark(), 0, 0.128, -0.07);
  b.box(0.026, 0.03, 0.028, steelDark(), 0, 0.128, 0.01);
  // muzzle
  b.cyl(0.014, 0.1, steel(), 0, 0.02, -0.26);
  b.box(0.045, 0.05, 0.06, shell, 0, 0.02, -0.25, 0, 0, 0, 2.6);
  b.cyl(0.019, 0.012, steelDark(), 0, 0.02, -0.315);
  // thumbhole + grip
  b.box(0.05, 0.1, 0.06, poly(), 0, -0.075, 0.09, 0, 0, 0, 2.6);
  b.box(0.055, 0.03, 0.14, poly(), 0, -0.03, 0.02, 0, 0, 0, 2.6);
  // magazine on top (transparent P90 style)
  b.box(0.032, 0.036, 0.24, steelDark(), 0, 0.1, -0.02, 0, 0, 0, 2.4);
  for (let i = 0; i < 3; i++) b.box(0.037, 0.008, 0.24, poly(), 0, 0.093, -0.02, 0, 0, 0, 3);
  // trigger
  b.box(0.008, 0.024, 0.012, steel(), 0, -0.03, 0.035, 0.2, 0, 0);
  // sling
  b.box(0.008, 0.03, 0.008, steel(), 0.036, 0.04, 0.06);
  // ---- P90: translucent magazine on top, finger grooves, fasteners
  b.box(0.05, 0.018, 0.34, olivePoly(0x6f7f5c), 0, 0.088, 0.02, 0, 0, 0, 2.2);
  for (let i = 0; i < 7; i++) b.box(0.012, 0.02, 0.008, olivePoly(0x8a9a74), -0.016, 0.088, 0.14 - i * 0.05, 0, 0, 0, 8);
  b.box(0.02, 0.006, 0.05, steelDark(), 0, 0.012, 0.2, 0, 0, 0, 10);            // butt plate
  for (let i = 0; i < 3; i++) b.box(0.042, 0.006, 0.006, shell, 0, -0.045 - i * 0.016, 0.12, 0, 0, 0, 12);
  b.screws(2, 0.003, 0.036, 0.02, -0.05, 0.07);
  b.box(0.006, 0.03, 0.02, steelDark(), 0.038, 0.01, -0.12, 0, 0, 0, 10);       // charging handle
  b.cyl(0.004, 0.012, steel(), 0, 0.13, -0.02, 8, "y");                          // optic turret
  b.muzzle = -0.32;
  return b.finish();
}

function buildAk47() {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.075, z: -0.09 };
  const body = steelDark();
  // receiver
  b.box(0.06, 0.08, 0.3, body, 0, 0.01, 0.02, 0, 0, 0, 2);
  // dust cover
  b.cyl(0.03, 0.26, body, 0, 0.05, 0.02, 10);
  // wooden handguard (upper + lower)
  b.box(0.055, 0.048, 0.2, wood(), 0, 0.05, -0.24, 0, 0, 0, 3.2);
  b.box(0.058, 0.05, 0.22, wood(), 0, 0.0, -0.24, 0, 0, 0, 3.2);
  b.box(0.05, 0.016, 0.06, body, 0, 0.078, -0.16, 0, 0, 0, 3);
  // gas tube
  b.cyl(0.011, 0.18, body, 0, 0.062, -0.3);
  // barrel
  b.cyl(0.014, 0.32, steel(), 0, 0.012, -0.45);
  // front sight block
  b.box(0.028, 0.07, 0.03, body, 0, 0.03, -0.55, 0, 0, 0, 3);
  b.box(0.008, 0.03, 0.008, steel(), 0, 0.08, -0.55);
  for (const s of [-1, 1]) b.box(0.008, 0.04, 0.02, body, s * 0.014, 0.055, -0.55);
  // muzzle brake
  b.cyl(0.02, 0.055, body, 0, 0.012, -0.63);
  b.cyl(0.017, 0.01, steelDark(), 0, 0.012, -0.66);
  // rear sight
  b.box(0.03, 0.014, 0.05, body, 0, 0.075, -0.09);
  // curved magazine (3 segments)
  b.box(0.03, 0.1, 0.075, body, 0, -0.075, -0.055, 0.22, 0, 0, 3);
  b.box(0.029, 0.1, 0.07, body, 0, -0.165, -0.085, 0.5, 0, 0, 3);
  b.box(0.028, 0.08, 0.062, body, 0, -0.24, -0.13, 0.78, 0, 0, 3);
  // ridged magazine ribs
  for (let i = 0; i < 3; i++) b.box(0.033, 0.008, 0.07, steelDark(), 0, -0.06 - i * 0.06, -0.045 - i * 0.03, 0.25 + i * 0.22, 0, 0, 4);
  // pistol grip
  b.box(0.04, 0.12, 0.05, wood(), 0, -0.075, 0.09, -0.28, 0, 0, 2.8);
  // stock
  b.box(0.05, 0.09, 0.24, wood(), 0, -0.02, 0.27, 0.06, 0, 0, 3);
  b.box(0.052, 0.11, 0.02, steelDark(), 0, -0.03, 0.385, 0.06, 0, 0, 3);
  // trigger group
  b.box(0.008, 0.026, 0.012, steel(), 0, -0.015, 0.055, 0.2, 0, 0);
  b.box(0.03, 0.008, 0.06, body, 0, -0.03, 0.05);
  // sling mount
  b.box(0.006, 0.028, 0.006, steel(), -0.03, -0.02, 0.15);
  // ---- AK detail: receiver rivets, selector, magazine base, cleaning rod
  b.screws(3, 0.0035, 0.032, 0.008, -0.06, 0.045);
  b.screws(2, 0.003, -0.032, 0.012, -0.02, 0.05);
  b.box(0.008, 0.012, 0.13, steelDark(), 0.032, 0.03, 0.0, 0, 0, 0, 9);         // safety selector
  b.box(0.014, 0.01, 0.02, steelDark(), 0.033, 0.006, -0.02, 0, 0, 0, 10);      // charging handle
  b.box(0.034, 0.01, 0.08, steelDark(), 0, -0.29, -0.16, 0.78, 0, 0, 9);        // mag floorplate
  b.topRound(0, -0.05, -0.075, 0.0058, 0.03);
  b.cyl(0.004, 0.3, steel(), 0, -0.012, -0.42, 6);                               // cleaning rod
  b.box(0.014, 0.016, 0.03, steel(), 0, 0.02, -0.5, 0, 0, 0, 10);               // gas block front
  for (const sy of [0.055, 0.075]) b.box(0.056, 0.005, 0.19, steelDark(), 0, sy, -0.24, 0, 0, 0, 8);
  b.box(0.01, 0.02, 0.01, steel(), 0.03, -0.02, 0.34);                           // sling loop
  b.box(0.008, 0.024, 0.008, steel(), -0.028, 0.06, -0.5);                       // front sling loop
  b.muzzle = -0.67;
  return b.finish();
}

function buildM4a1() {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.09, z: 0.04 };
  const body = steelDark();
  const polyMat = poly();
  // upper + lower receiver
  b.box(0.05, 0.06, 0.3, body, 0, 0.035, 0.0, 0, 0, 0, 2);
  b.box(0.052, 0.055, 0.16, polyMat, 0, -0.015, 0.02, 0, 0, 0, 2.6);
  // top rail
  b.rail(0.26, 0.072, -0.03, body);
  // handguard with vent holes
  b.box(0.062, 0.062, 0.24, polyMat, 0, 0.02, -0.26, 0, 0, 0, 2.4);
  for (let i = 0; i < 5; i++) {
    for (const s of [-1, 1]) {
      b.box(0.004, 0.018, 0.014, body, s * 0.033, 0.02, -0.3 + i * 0.045, 0, 0, 0, 4);
    }
    b.box(0.05, 0.004, 0.014, body, 0, 0.05, -0.3 + i * 0.045, 0, 0, 0, 4);
  }
  // barrel + flash hider
  b.cyl(0.012, 0.24, steel(), 0, 0.022, -0.45);
  b.cyl(0.018, 0.07, body, 0, 0.022, -0.585);
  b.box(0.028, 0.014, 0.05, steelDark(), 0, 0.04, -0.44);
  // front sight tower
  b.box(0.03, 0.06, 0.024, body, 0, 0.06, -0.4, 0, 0, 0, 3);
  b.box(0.008, 0.03, 0.008, steel(), 0, 0.1, -0.4);
  // rear back-up sight
  b.box(0.03, 0.026, 0.016, body, 0, 0.09, 0.06);
  // magazine (curved)
  b.box(0.032, 0.1, 0.06, body, 0, -0.075, -0.075, 0.18, 0, 0, 3);
  b.box(0.03, 0.09, 0.056, body, 0, -0.155, -0.085, 0.36, 0, 0, 3);
  // pistol grip
  b.box(0.038, 0.12, 0.05, polyMat, 0, -0.065, 0.075, -0.3, 0, 0, 2.8);
  // trigger guard + trigger
  b.box(0.008, 0.028, 0.012, steel(), 0, -0.012, 0.05, 0.2, 0, 0);
  b.box(0.028, 0.006, 0.05, body, 0, -0.028, 0.045);
  // buffer tube + collapsible stock
  b.cyl(0.026, 0.14, body, 0, 0.035, 0.2);
  b.box(0.05, 0.075, 0.16, polyMat, 0, 0.03, 0.31, 0, 0, 0, 2.6);
  b.box(0.054, 0.11, 0.02, body, 0, 0.025, 0.395, 0, 0, 0, 3);
  // charging handle / forward assist details
  b.box(0.012, 0.014, 0.05, body, 0.026, 0.06, 0.06);
  b.cyl(0.008, 0.03, body, 0.03, 0.04, 0.02, 8, "x");
  // sling
  b.box(0.006, 0.028, 0.006, steel(), -0.03, -0.01, 0.1);
  // ---- AR detail: forward assist, deflector, dust cover, charging handle,
  //      buffer tube and collapsible stock, magazine floorplate, fasteners
  b.cyl(0.009, 0.02, steelDark(), 0.026, 0.045, 0.06, 8, "x");                  // forward assist
  b.box(0.012, 0.016, 0.02, steelDark(), 0.03, 0.05, 0.03, 0, 0.3, 0, 9);      // brass deflector
  b.box(0.006, 0.016, 0.05, steel(), 0.027, 0.03, -0.02, 0, 0, 0, 10);         // dust cover
  b.box(0.03, 0.014, 0.05, steelDark(), 0, 0.058, 0.115, 0, 0, 0, 9);          // charging handle
  b.cyl(0.016, 0.13, steelDark(), 0, 0.03, 0.19, 10);                           // buffer tube
  b.box(0.05, 0.075, 0.14, poly(), 0, 0.02, 0.24, 0, 0, 0, 3);                  // stock
  for (let i = 0; i < 4; i++) b.box(0.052, 0.008, 0.012, polyMat, 0, 0.05 - i * 0.016, 0.29, 0, 0, 0, 12);
  b.box(0.054, 0.08, 0.02, poly(), 0, 0.018, 0.312, 0, 0, 0, 4);                // buttpad
  b.box(0.052, 0.012, 0.01, steelDark(), 0, 0.0, 0.05, 0, 0, 0, 10);            // mag release
  b.box(0.022, 0.012, 0.014, steelDark(), -0.028, 0.012, 0.02, 0, 0, 0, 10);    // bolt catch
  b.screws(2, 0.003, -0.026, 0.012, -0.16, 0.055);
  for (let i = 0; i < 3; i++) b.box(0.05, 0.005, 0.02, polyMat, 0, -0.06 - i * 0.03, 0.02 - i * 0.012, 0.2 + i * 0.1, 0, 0, 12);
  b.topRound(0, 0.03, -0.02, 0.0055, 0.03);
  b.box(0.012, 0.02, 0.012, steel(), -0.03, 0.01, -0.3);                        // QD sling mount
  b.muzzle = -0.62;
  return b.finish();
}

function buildAug() {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.085, z: 0.0 };
  const shell = olivePoly(0x4d5d3a);
  // bullpup body
  b.box(0.07, 0.1, 0.52, shell, 0, 0.0, 0.08, 0, 0, 0, 2);
  b.box(0.062, 0.045, 0.4, shell, 0, 0.055, 0.02, 0, 0, 0, 2.4);
  // integrated scope
  b.cyl(0.028, 0.3, steelDark(), 0, 0.085, 0.0);
  b.cyl(0.034, 0.05, steelDark(), 0, 0.085, -0.16);
  b.cyl(0.032, 0.04, steelDark(), 0, 0.085, 0.15);
  b.cyl(0.026, 0.01, steel(), 0, 0.085, -0.19);
  // barrel + muzzle
  b.cyl(0.014, 0.34, steel(), 0, 0.02, -0.3);
  b.cyl(0.019, 0.09, steelDark(), 0, 0.02, -0.42);
  b.box(0.03, 0.05, 0.09, shell, 0, 0.02, -0.3, 0, 0, 0, 2.6);
  // foregrip
  b.box(0.04, 0.12, 0.05, shell, 0, -0.1, -0.12, 0.15, 0, 0, 2.6);
  // pistol grip / trigger
  b.box(0.04, 0.13, 0.055, shell, 0, -0.09, 0.12, -0.2, 0, 0, 2.6);
  b.box(0.008, 0.03, 0.012, steel(), 0, -0.02, 0.1, 0.2, 0, 0);
  b.box(0.03, 0.008, 0.05, shell, 0, -0.035, 0.095);
  // magazine behind grip
  b.box(0.032, 0.16, 0.06, steelDark(), 0, -0.11, 0.2, -0.06, 0, 0, 2.6);
  // butt pad
  b.box(0.05, 0.11, 0.03, steelDark(), 0, -0.005, 0.35, 0, 0, 0, 3);
  // sling
  b.box(0.008, 0.028, 0.008, steel(), 0.035, 0.02, 0.12);
  // ---- AUG detail: optic turrets, trigger safety, magazine, foregrip, bolts
  b.cyl(0.012, 0.02, steelDark(), 0.0, 0.115, 0.0, 8, "y");                      // elevation turret
  b.cyl(0.012, 0.02, steelDark(), 0.028, 0.085, 0.0, 8, "x");                    // windage turret
  b.box(0.05, 0.012, 0.05, shell, 0, -0.03, 0.06, 0, 0, 0, 6);                  // trigger housing
  b.box(0.012, 0.02, 0.03, steel(), 0, -0.045, 0.05, 0.2, 0, 0, 10);             // trigger
  b.box(0.006, 0.026, 0.012, steel(), 0, -0.04, 0.055, 0.2, 0, 0, 10);           // trigger safety blade
  b.box(0.045, 0.09, 0.05, shell, 0, -0.1, 0.17, 0, 0, 0, 4);                   // magazine
  for (let i = 0; i < 3; i++) b.box(0.046, 0.005, 0.052, shell, 0, -0.07 - i * 0.03, 0.17, 0, 0, 0, 12);
  b.box(0.03, 0.05, 0.024, shell, 0, -0.06, -0.19, 0, 0, 0, 6);                 // folding foregrip
  b.box(0.008, 0.03, 0.03, steelDark(), -0.036, 0.02, -0.05, 0, 0, 0, 10);       // charging handle
  b.screws(2, 0.003, 0.036, 0.03, -0.02, 0.06);
  b.box(0.01, 0.02, 0.01, steel(), 0.038, 0.0, 0.2);                             // sling point
  b.muzzle = -0.47;
  return b.finish();
}

function buildSniper(id: "scout" | "awp" | "g3sg1") {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.1, z: -0.03 };
  const awp = id === "awp", scout = id === "scout", dmr = id === "g3sg1";
  const big = awp ? 1.12 : 1;
  const shellColor = awp ? 0x2f5d3a : scout ? 0x6d7456 : 0x44403a;
  const shell = olivePoly(shellColor);
  const body = steelDark();

  /* --- proportions: a long bull-barrelled magnum, a slim forward-scout
         carbine and a squad DMR all read differently at a glance --- */
  const recLen = dmr ? 0.54 : 0.44 * big;
  const barrelLen = scout ? 0.46 : dmr ? 0.54 : 0.55 * big;
  const barrelZ = -(0.14 + barrelLen / 2);
  const muzzleZ = barrelZ - barrelLen / 2;
  const barrelR = scout ? 0.011 : dmr ? 0.0135 : 0.016 * big;

  // receiver + stock
  b.box(0.056, 0.075, recLen, body, 0, 0.015, 0.04, 0, 0, 0, 2);
  b.box(dmr ? 0.058 : 0.06, 0.09, dmr ? 0.3 : 0.26 * big, shell, 0, -0.015, dmr ? 0.34 : 0.3 * big, 0, 0, 0, 2.4);
  if (dmr) {
    // straight-line DMR stock: wrist + raised comb + adjustable rear plate
    b.box(0.05, 0.055, 0.14, shell, 0, 0.012, 0.16, 0, 0, 0, 2.4);
    b.box(0.05, 0.022, 0.15, body, 0, 0.062, 0.28, 0, 0, 0, 3);       // comb rail
    b.box(0.052, 0.03, 0.02, steelDark(), 0, 0.005, 0.49, 0, 0, 0, 3); // spacer plate
  } else if (scout) {
    // slim straight comb, open pistol grip
    b.box(0.048, 0.02, 0.13, shell, 0, 0.055, 0.26, 0, 0, 0, 3);
  } else {
    // AWP thumbhole: material bridge behind the grip
    b.box(0.044, 0.03, 0.1, shell, 0, -0.005, 0.2, 0.18, 0, 0, 2.6);
  }
  // butt pad
  b.box(0.05, scout ? 0.095 : 0.11, 0.025, steelDark(), 0, -0.01, (dmr ? 0.5 : 0.44 * big), 0, 0, 0, 3);

  // barrel: chamber step, main tube, muzzle device
  b.cyl(barrelR * 1.55, 0.13, body, 0, 0.02, -0.15);                  // chamber
  b.cyl(barrelR, barrelLen, steel(), 0, 0.02, barrelZ);
  if (awp) {
    for (let i = 0; i < 3; i++)                                        // flutes
      b.box(0.008, 0.004, barrelLen * 0.8, steelDark(), 0, 0.008 + (i - 1) * 0.011, barrelZ, 0, 0, 0, 10);
    b.cyl(0.021 * big, 0.06, body, 0, 0.02, muzzleZ + 0.02);           // brake body
    for (let i = 0; i < 2; i++) b.box(0.036, 0.007, 0.012, steelDark(), 0, 0.02, muzzleZ + 0.005 + i * 0.018);
  } else if (scout) {
    b.cyl(0.013, 0.014, steel(), 0, 0.02, muzzleZ + 0.004);            // target crown
  } else {
    b.cyl(0.017, 0.06, steelDark(), 0, 0.02, muzzleZ + 0.02);          // flash hider
    for (let i = 0; i < 3; i++) b.box(0.028, 0.005, 0.008, steel(), 0, 0.02, muzzleZ + 0.008 + i * 0.016);
    // vented handguard over the barrel
    b.box(0.05, 0.045, 0.22, body, 0, 0.0, -0.24, 0, 0, 0, 3);
    for (let i = 0; i < 4; i++) b.box(0.052, 0.008, 0.016, steelDark(), 0, 0.0, -0.16 - i * 0.05);
  }

  // optic: long forward scout scope vs. conventional receiver scope
  const scZ = scout ? -0.16 : -0.03;
  const scopeLen = scout ? 0.3 : 0.34;
  b.cyl(0.021, scopeLen, steelDark(), 0, 0.1, scZ);
  b.cyl(0.03, 0.06, steelDark(), 0, 0.1, scZ - scopeLen / 2 + 0.02);
  b.cyl(0.028, 0.05, steelDark(), 0, 0.1, scZ + scopeLen / 2 - 0.02);
  b.cyl(0.022, 0.008, steel(), 0, 0.1, scZ - scopeLen / 2 + 0.002);
  b.cyl(0.024, 0.006, steel(), 0, 0.1, scZ + scopeLen / 2 - 0.004);
  b.cyl(0.014, 0.022, steelDark(), 0, 0.1 + 0.028, scZ, 8, "y");        // elevation turret
  b.cyl(0.014, 0.022, steelDark(), 0.03, 0.1, scZ, 8, "x");             // windage turret
  for (const z of [scZ - 0.1, scZ + 0.08]) b.box(0.03, 0.05, 0.016, body, 0, 0.075, z);
  if (dmr) b.box(0.012, 0.03, 0.24, body, 0.033, 0.05, 0.02);            // side rail

  // bolt / charging handle
  if (dmr) {
    b.cyl(0.007, 0.05, steel(), -0.036, 0.03, 0.055, 8, "x");            // left-side handle
    b.box(0.012, 0.012, 0.03, steelDark(), -0.062, 0.03, 0.07);
  } else {
    b.cyl(0.008, scout ? 0.05 : 0.06, steel(), 0.04, 0.03, 0.06, 8, "x");
    b.sphere(0.014, steel(), scout ? 0.066 : 0.07, 0.03, 0.06);
  }

  // magazine: internal box (scout), 5-round stub (AWP), 20-round curved (DMR)
  if (scout) {
    b.box(0.03, 0.06, 0.05, body, 0, -0.055, -0.02, 0, 0, 0, 3);
  } else if (dmr) {
    b.box(0.034, 0.14, 0.07, body, 0, -0.09, -0.06, 0.12, 0, 0, 3);
    for (let i = 0; i < 3; i++) b.box(0.036, 0.006, 0.07, steelDark(), 0, -0.05 - i * 0.04, -0.06 + i * 0.005, 0.12);
  } else {
    b.box(0.032, 0.09, 0.062, body, 0, -0.075, -0.03, 0.06, 0, 0, 3);
    b.box(0.034, 0.008, 0.058, steelDark(), 0, -0.121, -0.028);
  }

  // grip, trigger group, bipod, sling
  b.box(0.038, 0.12, 0.05, shell, 0, -0.075, 0.1, -0.24, 0, 0, 2.8);
  b.box(0.03, 0.01, 0.06, steel(), 0, -0.045, 0.02, 0, 0, 0, 9);       // trigger guard
  b.box(0.008, 0.024, 0.012, steel(), 0, -0.032, 0.012, 0.2, 0, 0, 10); // trigger
  if (scout) {
    // folded bipod under the fore-end + mag in the stock
    for (const sx of [-1, 1]) b.box(0.01, 0.05, 0.014, steelDark(), sx * 0.02, -0.04, -0.3, 0, 0, sx * 0.35);
    b.box(0.036, 0.008, 0.03, steel(), 0, -0.05, -0.28);
    b.box(0.026, 0.008, 0.05, steelDark(), 0, -0.06, 0.28);             // spare mag slot
  } else {
    b.box(0.016, 0.016, 0.016, steel(), 0, -0.03, -0.42);               // bipod stud
  }
  b.box(0.012, 0.024, 0.012, steel(), 0, -0.02, 0.26);                  // sling swivel
  b.screws(2, 0.0032, 0.028, 0.01, 0.03, 0.06);
  b.topRound(0, 0.045, -0.11, 0.0055, 0.03);
  b.muzzle = muzzleZ - 0.02;
  return b.finish();
}

function buildKnife(id: "knife" | "karambit" | "katana") {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.06, z: 0.02 };
  if (id === "katana") {
    const bladeMat = steel();
    // blade with a subtle spine bevel
    b.box(0.012, 0.05, 0.78, bladeMat, 0, 0.01, -0.46, 0, 0, 0, 3);
    b.box(0.004, 0.014, 0.78, steelDark(), 0.007, 0.028, -0.46, 0, 0, 0, 4);
    b.box(0.008, 0.032, 0.03, bladeMat, 0, 0.005, -0.86, 0, 0, 0, 4);
    // habaki collar
    b.box(0.018, 0.06, 0.03, brassMat(), 0, 0.01, -0.06, 0, 0, 0, 4);
    // tsuba
    b.cyl(0.058, 0.01, steelDark(), 0, 0.005, -0.03, 16);
    // tsuka with diamond wrap
    b.box(0.03, 0.05, 0.26, tintedSteel(0x2a1c18), 0, 0.0, 0.1, 0, 0, 0, 3);
    for (let i = 0; i < 5; i++) {
      b.box(0.032, 0.012, 0.02, tintedSteel(0xd4a017), 0, 0.024, 0.0 + i * 0.05, 0, 0.7, 0, 4);
    }
    // pommel
    b.box(0.034, 0.05, 0.02, steelDark(), 0, 0.0, 0.235, 0, 0, 0, 4);
    b.muzzle = -0.9;
    return b.finish();
  }
  if (id === "karambit") {
    const bladeMat = tintedSteel(0xb14cff);
    // curved talon blade from stacked segments
    for (let i = 0; i < 6; i++) {
      b.box(0.012 - i * 0.001, 0.042 - i * 0.004, 0.072, bladeMat, 0, -0.01 - i * i * 0.0032, -0.08 - i * 0.05, -i * 0.26, 0, 0, 4);
    }
    b.box(0.008, 0.012, 0.028, bladeMat, 0, -0.072, -0.37, -1.1, 0, 0, 4);
    // handle
    b.box(0.028, 0.04, 0.13, poly(), 0, -0.005, 0.04, 0, 0, 0, 3);
    for (let i = 0; i < 3; i++) b.box(0.03, 0.044, 0.008, steelDark(), 0, -0.005, -0.01 + i * 0.045, 0, 0, 0, 4);
    // finger ring
    const ring = new THREE.TorusGeometry(0.038, 0.009, 8, 16);
    ring.rotateY(Math.PI / 2);
    ring.translate(0, -0.005, 0.14);
    b["m"].add(ring, tintedSteel(0x2a2a2e));
    b.muzzle = -0.44;
    return b.finish();
  }
  // combat knife
  const bladeMat = steel();
  b.box(0.011, 0.038, 0.2, bladeMat, 0, 0.012, -0.13, 0, 0, 0, 4);
  b.box(0.005, 0.014, 0.2, steelDark(), 0.005, 0.03, -0.13, 0, 0, 0, 5);
  for (let i = 0; i < 3; i++) {
    b.box(0.008, 0.004, 0.07, steel(), -0.004, 0.012 - i * 0.008, -0.24 - i * 0.001, 0, 0, -0.05, 5);
  }
  // serrations on the spine
  for (let i = 0; i < 6; i++) b.box(0.012, 0.006, 0.008, steelDark(), 0, 0.032, -0.06 - i * 0.014, 0, 0, 0, 5);
  // guard
  b.box(0.045, 0.012, 0.016, steelDark(), 0, 0.004, -0.02, 0, 0, 0, 4);
  // handle with wrap
  b.box(0.026, 0.034, 0.12, poly(), 0, 0.0, 0.06, 0, 0, 0, 3);
  for (let i = 0; i < 4; i++) b.box(0.028, 0.038, 0.006, steelDark(), 0, 0.0, 0.02 + i * 0.026, 0, 0, 0, 5);
  // pommel
  b.box(0.03, 0.04, 0.016, steelDark(), 0, 0.0, 0.125, 0, 0, 0, 4);
  b.muzzle = -0.25;
  return b.finish();
}

/** weapon mesh, muzzle points to -z. userData.muzzle = muzzle z */
/**
 * Weapon models are built once and cloned afterwards. `clone()` shares the
 * geometry and material instances (they are immutable here), so a bot drawing
 * a rifle or the player re-arming costs a handful of Object3D allocations
 * instead of re-hulling, re-merging and re-uploading the mesh.
 */
const gunCache = new Map<string, THREE.Group>();

export function makeWeapon(id: string): THREE.Group {
  const hit = gunCache.get(id);
  if (hit) return hit.clone(true);
  const built = buildWeapon(id);
  gunCache.set(id, built);
  return built.clone(true);
}

function buildWeapon(id: string): THREE.Group {
  const known = WEAPONS[id];
  if (!known) return buildPistol("glock");
  switch (id) {
    case "knife":
    case "karambit":
    case "katana":
      return buildKnife(id as "knife" | "karambit" | "katana");
    case "glock":
    case "usp":
    case "deagle":
      return buildPistol(id as "glock" | "usp" | "deagle");
    case "uzi":
      return buildUzi();
    case "mp5":
      return buildMp5();
    case "p90":
      return buildP90();
    case "ak47":
      return buildAk47();
    case "m4a1":
      return buildM4a1();
    case "aug":
      return buildAug();
    case "scout":
    case "awp":
    case "g3sg1":
      return buildSniper(id as "scout" | "awp" | "g3sg1");
    default:
      return buildPistol("glock");
  }
}

/**
 * One continuous skull, sculpted analytically from a sphere: brow ridge, eye
 * sockets, nose bridge and tip, cheekbones, mouth, tapering jaw and chin. Glued
 * primitives always read as a mannequin from three metres, so the features are
 * displaced into the surface itself and the normals are recomputed.
 * ~1.1k triangles with a metric UV, one material.
 */
function sculptHeadGeo(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(0.1, 26, 20);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const gauss = (d: number, s: number) => Math.exp(-(d * d) / s);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    let x = v.x, y = v.y, z = v.z;
    const nx = x / 0.1, ny = y / 0.1, nz = z / 0.1;

    // cranium longer front-to-back, jaw narrower and shorter
    z *= 1.07;
    if (ny < 0.15) {
      const t = Math.min(1, (0.15 - ny) / 1.05);
      x *= 1 - 0.2 * t * t;
      z *= 1 - 0.08 * t * t;
      y += 0.004 * t * t;
    }
    // flatten the face plane, keep the back of the skull round
    if (nz < 0) z *= 1 - 0.2 * Math.pow(-nz, 1.6);
    // a slight overall vertical stretch reads more human than a ball
    y *= 1.06;

    const front = nz < -0.15 ? 1 : 0;
    // nose: bridge tapering into a tip, plus nostril flare
    const bridge = gauss(nx, 0.018) * (ny > -0.05 && ny < 0.3 ? 1 : 0) * gauss(ny - 0.12, 0.05);
    const tip = gauss(nx, 0.03) * gauss(ny + 0.08, 0.012) * front;
    z -= 0.019 * bridge + 0.012 * tip;
    // brow ridge above the sockets
    z -= 0.008 * gauss(ny - 0.3, 0.004) * front;
    // eye sockets sit under the brow and are recessed
    for (const sx of [-1, 1]) {
      const sock = gauss(nx - sx * 0.32, 0.012) * gauss(ny - 0.14, 0.008);
      z += 0.011 * sock;
      // cheekbone under the outer eye corner
      z -= 0.009 * gauss(nx - sx * 0.5, 0.02) * gauss(ny + 0.02, 0.012) * front;
    }
    // mouth line and the chin beneath it
    z += 0.005 * gauss(nx, 0.03) * gauss(ny + 0.26, 0.004) * front;
    z -= 0.007 * gauss(nx, 0.02) * gauss(ny + 0.52, 0.02) * front;
    // temple flattening
    x *= 1 - 0.06 * gauss(Math.abs(ny) - 0.35, 0.06);

    pos.setXYZ(i, x, y, z);
  }
  // a touch larger overall: a soldier's head is ~1/7.5 of body height
  g.scale(1.06, 1.06, 1.06);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/* ------------------------------------------------------------------ *
 * soldiers
 * ------------------------------------------------------------------ */

/** rest height of the pelvis pivot above the actor's feet */
export const HIP_Y = 0.86;
/** rest height of the hip joints (leg roots) */
export const LEG_Y = 0.85;

export interface SoldierParts {
  group: THREE.Group;
  /** pelvis pivot — carries the weight shift and the hip bob */
  hip: THREE.Group;
  /** chest pivot — lean, counter-rotation and breathing */
  spine: THREE.Group;
  /** neck pivot — bots actually look at what they are shooting */
  head: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  kneeL: THREE.Group;
  kneeR: THREE.Group;
  gunHolder: THREE.Group;
  setWeapon: (id: string) => void;
}

/**
 * Merged geometry per body part is built once and shared by every soldier of
 * the same team, so spawning a wave costs no vertex work and all instances
 * point at the same buffers.
 */
const partCache = new Map<string, { geo: THREE.BufferGeometry; mat: THREE.Material }[]>();

function partSet(key: string, build: (m: Merger) => void) {
  const hit = partCache.get(key);
  if (hit) return hit;
  const m = new Merger();
  build(m);
  const holder = m.finish(new THREE.Group(), true, true);
  const out: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
  for (const child of holder.children) {
    const me = child as THREE.Mesh;
    if (!me.isMesh) continue;
    out.push({ geo: me.geometry, mat: me.material as THREE.Material });
  }
  partCache.set(key, out);
  return out;
}

function part(key: string, build: (m: Merger) => void) {
  const g = new THREE.Group();
  for (const p of partSet(key, build)) {
    const me = new THREE.Mesh(p.geo, p.mat);
    me.castShadow = true;
    me.receiveShadow = true;
    g.add(me);
  }
  return g;
}

/** camo fabric tinted per team / per enemy type — sheen keeps the cloth soft */
function uniformMat(color: number) {
  return once("uniform" + color, () => {
    const map = cloneTex(burlapTex().map, 3, 3);
    return new THREE.MeshPhysicalMaterial({
      map,
      normalMap: cloneTex(burlapTex().normalMap, 3, 3),
      color,
      roughness: 0.94,
      metalness: 0,
      sheen: 0.45,
      sheenRoughness: 0.88,
      sheenColor: new THREE.Color(0xfff0d8),
      envMapIntensity: 0.85,
    });
  });
}

/* ------------------------------------------------------------------ *
 * character material library (parameterised, all cached)
 * ------------------------------------------------------------------ */

/** trousers: heavy cotton twill over the coarse burlap weave */
const pantsMat = (color = 0x4c573c) =>
  once("pants" + color, () => {
    const map = cloneTex(burlapTex().map, 2, 2);
    return new THREE.MeshPhysicalMaterial({
      map,
      normalMap: cloneTex(burlapTex().normalMap, 2, 2),
      color,
      roughness: 0.95,
      metalness: 0,
      sheen: 0.4,
      sheenRoughness: 0.9,
      sheenColor: new THREE.Color(0xdcd2c0),
      envMapIntensity: 0.8,
    });
  });

/** nylon webbing / pouches / carriers — real ripstop weave with a normal map */
const gearMat = (color = 0x555f42) =>
  once("gear" + color, () => {
    const m = corduraTex();
    return new THREE.MeshPhysicalMaterial({
      map: cloneTex(m.map, 2, 2),
      normalMap: cloneTex(m.normalMap, 2, 2),
      roughnessMap: cloneTex(m.rm, 2, 2),
      metalnessMap: cloneTex(m.rm, 2, 2),
      color,
      roughness: 1,
      metalness: 0.02,
      sheen: 0.35,
      sheenRoughness: 0.8,
      sheenColor: new THREE.Color(0xbfc4c2),
      envMapIntensity: 0.9,
    });
  });

/** tight ballistic-nylon weave: helmet covers, packs, straps */
const netMat = (color = 0x46503a) =>
  once("net" + color, () => {
    const m = corduraTex();
    return new THREE.MeshPhysicalMaterial({
      map: cloneTex(m.map, 6, 6),
      normalMap: cloneTex(m.normalMap, 6, 6),
      roughnessMap: cloneTex(m.rm, 6, 6),
      metalnessMap: cloneTex(m.rm, 6, 6),
      color,
      roughness: 1,
      metalness: 0.02,
      sheen: 0.28,
      sheenRoughness: 0.7,
      envMapIntensity: 0.9,
    });
  });

/** pebbled leather: gloves, boots, holsters */
const leatherMat = (color = 0x574439) =>
  once("leather" + color, () => {
    const m = leatherTex();
    return new THREE.MeshPhysicalMaterial({
      map: cloneTex(m.map, 2, 2),
      normalMap: cloneTex(m.normalMap, 2, 2),
      roughnessMap: cloneTex(m.rm, 2, 2),
      metalnessMap: cloneTex(m.rm, 2, 2),
      color,
      roughness: 1,
      metalness: 0.04,
      sheen: 0.2,
      sheenRoughness: 0.55,
      sheenColor: new THREE.Color(0xd9c3a4),
      envMapIntensity: 1.0,
    });
  });

/** camouflage shell: helmet covers and body armour */
const camoMat = (color = 0x8a8f78) =>
  once("camo" + color, () => {
    const c = camoTex();
    return new THREE.MeshPhysicalMaterial({
      map: cloneTex(c.map, 1.6, 1.6),
      normalMap: cloneTex(c.normalMap, 1.6, 1.6),
      roughnessMap: cloneTex(c.rm, 1.6, 1.6),
      color,
      roughness: 1,
      metalness: 0.02,
      sheen: 0.3,
      sheenRoughness: 0.8,
      envMapIntensity: 0.9,
    });
  });

/** organic surface: pore normal map + a warm sheen stand-in for subsurface */
const skinMat = () =>
  once("skin", () => {
    const m = skinTex();
    return new THREE.MeshPhysicalMaterial({
      map: cloneTex(m.map, 1.6, 1.6),
      normalMap: cloneTex(m.normalMap, 1.6, 1.6),
      roughnessMap: cloneTex(m.rm, 1.6, 1.6),
      color: 0xd8ab86,
      roughness: 1,
      metalness: 0,
      sheen: 0.32,
      sheenRoughness: 0.68,
      sheenColor: new THREE.Color(0xff9c78),
      specularIntensity: 0.65,
      ior: 1.4,
      envMapIntensity: 0.85,
    });
  });

/** short cropped hair / stubble: matte, with a stranded normal */
const hairMat = (color = 0x2a1f18) =>
  once("hair" + color, () => {
    const m = corduraTex();
    return new THREE.MeshStandardMaterial({
      map: cloneTex(m.map, 10, 10),
      normalMap: cloneTex(m.normalMap, 10, 10),
      color,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.6,
    });
  });

/** woven scarf / shemagh: loose cotton with a soft sheen */
const scarfMat = (color = 0xc0a878) =>
  once("scarf" + color, () => {
    const map = cloneTex(burlapTex().map, 4, 4);
    return new THREE.MeshPhysicalMaterial({
      map,
      normalMap: cloneTex(burlapTex().normalMap, 4, 4),
      color,
      roughness: 0.92,
      metalness: 0,
      sheen: 0.7,
      sheenRoughness: 0.7,
      sheenColor: new THREE.Color(0xfff4d8),
      envMapIntensity: 0.9,
    });
  });

/** flat accent material for team armbands and unit patches */
const accentMat = (color: number) =>
  once("accent" + color, () =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.04 }),
  );

/* ------------------------------------------------------------------ *
 * soldiers
 * ------------------------------------------------------------------ */

export type SoldierVariant = "mp" | "infinite";

/**
 * Two characters, one rig.
 *
 * - `mp` — the standard multiplayer soldier: olive field shirt and trousers, a
 *   netted steel helmet, webbing vest with magazine and radio pouches, compact
 *   assault pack, cream leather boots. Every player uses this model; teams are
 *   told apart by a coloured armband and their name plate, never by a
 *   different body.
 * - `infinite` — the same world, different operator: sand field jacket with the
 *   sleeves rolled to the elbow, shemagh pulled over the chin, black plate
 *   carrier over it, thigh holster and a rolled bedroll on the pack. Bare
 *   forearms and no helmet make it read as a different silhouette at a glance.
 *
 * Both keep the exact rig the animation solver drives (hip → spine → head, two
 * leg chains, gun holder), the same joint positions and the same part keys, so
 * `soldierPose()`, the hit boxes and the shared-geometry cache are untouched.
 * Geometry is cached per variant only — the team colour lives in the material,
 * so all players share the same buffers.
 */
export function makeSoldier(color = 0x888888, name?: string, scale = 1, variant: SoldierVariant = "mp"): SoldierParts {
  const mp = variant === "mp";
  const V = variant;
  const g = new THREE.Group();

  /* ---- palette ---- */
  const skin = skinMat();
  const shirt = uniformMat(mp ? 0x5d6b45 : 0xac9d80);
  const pants = pantsMat(mp ? 0x4c573c : 0x8d7d5f);
  const gear = gearMat(mp ? 0x555f42 : 0x2c2f2b);
  const boot = leatherMat(mp ? 0xd3c8ad : 0x53412f);
  const hair = hairMat(mp ? 0x2a1f18 : 0x1e1712);
  const scarf = scarfMat(mp ? 0x8a8a6a : 0x6f6a48);
  const net = mp ? camoMat(0x9aa08a) : netMat(0x2c2f2b);
  const accent = accentMat(color);

  /** webbing loop / strap: tiny boxes that read as MOLLE rows up close */
  const molle = (m: Merger, cols: number, rows: number, w: number, h: number, y0: number, z: number, mat = gear) => {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = (c - (cols - 1) / 2) * w;
        m.addBox(w * 0.62, h, 0.012, mat, { x, y: y0 + r * (h * 2.1), z }, 14);
      }
    }
  };

  /* ---- pelvis: hips, belt, buckle, pouches, holster, knife ---- */
  const hip = new THREE.Group();
  hip.position.set(0, HIP_Y, 0);
  g.add(hip);
  hip.add(
    part("pelvis:" + V, (m) => {
      // trousers over the hip and glutes, slightly tapered
      m.addChamfer(0.335, 0.2, 0.255, 0.05, pants, { y: -0.02 }, 3.4);
      m.addChamfer(0.31, 0.12, 0.235, 0.04, pants, { y: -0.145 }, 3.4);
      // waistband + belt with a proper buckle and keepers
      m.addBox(0.34, 0.04, 0.26, pants, { y: 0.115 }, 6);
      m.addBox(0.355, 0.05, 0.27, gear, { y: 0.082 }, 6);
      m.addBox(0.05, 0.042, 0.016, gear, { y: 0.082, z: -0.14 }, 10);
      m.addBox(0.056, 0.014, 0.02, gear, { y: 0.082, z: -0.146 }, 12);
      for (const x of [-0.11, 0.11]) m.addBox(0.022, 0.062, 0.29, gear, { x, y: 0.082 }, 8);
      // side pouches + a dump pouch at the back
      for (const sx of [-1, 1]) {
        m.addChamfer(0.075, 0.11, 0.062, 0.014, gear, { x: sx * 0.175, y: 0.0, z: -0.03 }, 6);
        m.addBox(0.08, 0.02, 0.066, gear, { x: sx * 0.175, y: 0.058, z: -0.03 }, 8);
        m.addBox(0.03, 0.024, 0.014, gear, { x: sx * 0.175, y: 0.03, z: -0.064 }, 14);
      }
      m.addChamfer(0.13, 0.1, 0.06, 0.014, gear, { y: 0.02, z: 0.15 }, 6);
      m.addBox(0.1, 0.016, 0.05, gear, { y: 0.068, z: 0.152 }, 10);
      // drop-leg holster on the right, knife on the left
      m.addChamfer(0.075, 0.17, 0.05, 0.012, gear, { x: 0.2, y: -0.16, z: -0.015 }, 5);
      m.addBox(0.08, 0.02, 0.055, gear, { x: 0.2, y: -0.075, z: -0.015 }, 8);
      m.addBox(0.03, 0.09, 0.03, gear, { x: 0.2, y: -0.16, z: -0.042 }, 12);
      m.addChamfer(0.045, 0.19, 0.032, 0.008, gear, { x: -0.185, y: -0.1, z: 0.02, rz: 0.12 }, 6);
      // tourniquet + grenade on the belt line
      m.addCyl(0.017, 0.017, 0.062, 8, gear, { x: -0.09, y: 0.025, z: -0.135, rz: Math.PI / 2 }, 10);
      m.addBox(0.04, 0.022, 0.03, gear, { x: 0.06, y: 0.075, z: -0.145 }, 10);
      if (!mp) {
        // sand-era kit: thigh magazine pouch and a canteen that hangs lower
        m.addChamfer(0.085, 0.13, 0.055, 0.014, gear, { x: -0.2, y: -0.19, z: -0.02 }, 6);
        m.addChamfer(0.06, 0.12, 0.08, 0.02, gear, { x: 0.21, y: 0.0, z: 0.05 }, 6);
      }
    }),
  );

  /* ---- chest: torso, shirt, webbing, pouches, pack, arms ---- */
  const spine = new THREE.Group();
  spine.position.set(0, 0.07, 0);
  hip.add(spine);

  /** a hand with four fingers and a thumb, wrapped around a grip line */
  const hand = (m: Merger, x: number, y: number, z: number, ry: number, rx: number, mat: THREE.Material) => {
    const cos = Math.cos(ry), sin = Math.sin(ry);
    m.addChamfer(0.06, 0.078, 0.086, 0.016, mat, { x, y, z, ry, rx }, 7);
    // knuckle ridge across the back of the hand
    m.addChamfer(0.058, 0.018, 0.032, 0.008, mat, { x, y: y + 0.028, z: z - 0.028, ry, rx }, 12);
    // fingers curl around the front of the grip
    for (let i = 0; i < 4; i++) {
      const t = (i - 1.5) * 0.017;
      const ox = x + cos * t, oz = z - sin * t;
      m.addChamfer(0.016, 0.05, 0.024, 0.005, mat, { x: ox, y: y + 0.012, z: oz - 0.036, ry, rx: rx + 0.5 }, 12);
      m.addChamfer(0.015, 0.026, 0.02, 0.004, mat, { x: ox, y: y + 0.042, z: oz - 0.05, ry, rx: rx + 1.15 }, 12);
    }
    // thumb: opposed, over the top of the grip
    m.addChamfer(0.022, 0.026, 0.05, 0.008, mat, { x: x - sin * 0.03, y: y + 0.03, z: z + cos * 0.03, ry, rx: rx - 0.35, rz: 0.3 }, 12);
    return { cos, sin };
  };

  /** sleeve + forearm reaching for the weapon, then the hand on the grip */
  const arm = (m: Merger, sx: number, reachX: number, reachZ: number, aim: number) => {
    const sleeve = mp ? shirt : shirt;
    const fore = mp ? shirt : skin;                 // infinite variant: sleeves rolled up
    // deltoid + shoulder pad
    m.add(new THREE.SphereGeometry(0.072, 9, 7), sleeve, { x: sx * 0.225, y: 0.455, sz: 1.15, sy: 1.05 });
    m.addChamfer(0.1, 0.075, 0.13, 0.028, gear, { x: sx * 0.235, y: 0.5 }, 5);
    // upper arm, slight taper
    m.addChamfer(0.088, 0.235, 0.096, 0.03, sleeve, { x: sx * 0.248, y: 0.33, rz: sx * 0.05 }, 5);
    m.addChamfer(0.08, 0.09, 0.088, 0.026, sleeve, { x: sx * 0.256, y: 0.215, rz: sx * 0.06 }, 5);
    if (!mp) {
      // rolled cuff bunched above the elbow
      m.addChamfer(0.092, 0.05, 0.1, 0.022, shirt, { x: sx * 0.256, y: 0.178, rz: sx * 0.06 }, 7);
      m.addBox(0.086, 0.012, 0.094, shirt, { x: sx * 0.256, y: 0.2, rz: sx * 0.06 }, 12);
    }
    // elbow pad
    m.addChamfer(0.07, 0.06, 0.075, 0.022, gear, { x: sx * 0.26, y: 0.185, z: 0.012 }, 7);
    // forearm reaches for the weapon
    const ex = sx * 0.26;
    const dx = reachX - ex;
    const dz = reachZ - 0.02;
    const len = Math.max(0.16, Math.hypot(dx, dz));
    const ang = Math.atan2(dx, dz);
    m.addChamfer(0.078, 0.086, len, 0.028, fore, { x: ex + dx / 2, y: 0.14, z: 0.02 + dz / 2, ry: ang, rx: 0.14 }, 5);
    if (!mp) {
      // leather wrist wrap on the bare forearm
      m.addChamfer(0.074, 0.045, 0.046, 0.012, boot, { x: reachX, y: 0.138, z: reachZ + 0.06, ry: ang }, 10);
    }
    // glove cuff then the hand itself
    m.addChamfer(0.072, 0.058, 0.04, 0.014, mp ? gear : boot, { x: reachX, y: 0.135, z: reachZ + 0.035, ry: ang }, 10);
    hand(m, reachX, 0.12, reachZ, ang, 0.2 + aim * 0.1, mp ? skin : skin);
    if (mp) {
      // wristwatch: reads as a soldier's kit at close range
      m.addChamfer(0.036, 0.03, 0.036, 0.008, gear, { x: reachX + 0.03, y: 0.145, z: reachZ + 0.085, ry: ang }, 14);
    }
  };

  spine.add(
    part("chest:" + V, (m) => {
      /* ---------------- torso ---------------- */
      m.addChamfer(0.3, 0.14, 0.2, 0.045, shirt, { y: 0.05 }, 3.2);
      m.addChamfer(0.34, 0.16, 0.225, 0.05, shirt, { y: 0.16 }, 3.2);
      m.addChamfer(0.375, 0.16, 0.235, 0.055, shirt, { y: 0.31 }, 3.2);
      // neck base + collar
      m.addCyl(0.052, 0.058, 0.1, 10, skin, { y: 0.5 }, 6);
      m.addChamfer(0.22, 0.07, 0.19, 0.03, shirt, { y: 0.47 }, 4);
      if (mp) {
        // shirt: open collar with lapels, buttoned placket, chest pockets
        for (const sx of [-1, 1]) {
          m.addChamfer(0.075, 0.07, 0.02, 0.01, shirt, { x: sx * 0.05, y: 0.435, z: -0.098, rz: sx * 0.5 }, 8);
        }
        m.addBox(0.03, 0.3, 0.014, shirt, { y: 0.3, z: -0.118 }, 10);
        for (let i = 0; i < 4; i++) m.addCyl(0.008, 0.008, 0.008, 7, gear, { y: 0.4 - i * 0.075, z: -0.128, rx: Math.PI / 2 }, 14);
        for (const sx of [-1, 1]) {
          m.addChamfer(0.115, 0.085, 0.018, 0.008, shirt, { x: sx * 0.088, y: 0.4, z: -0.112 }, 8);
          m.addBox(0.118, 0.022, 0.02, shirt, { x: sx * 0.088, y: 0.447, z: -0.114 }, 10);
          m.addCyl(0.007, 0.007, 0.008, 6, gear, { x: sx * 0.088, y: 0.428, z: -0.126, rx: Math.PI / 2 }, 14);
        }
        /* ---------------- webbing vest ---------------- */
        m.addChamfer(0.33, 0.3, 0.075, 0.022, gear, { y: 0.29, z: -0.1 }, 3.4);
        m.addChamfer(0.26, 0.24, 0.03, 0.014, gear, { y: 0.29, z: -0.142 }, 4);
        m.addChamfer(0.3, 0.27, 0.055, 0.02, gear, { y: 0.29, z: 0.115 }, 3.4);
        for (const sx of [-1, 1]) {
          m.addChamfer(0.055, 0.15, 0.2, 0.018, gear, { x: sx * 0.185, y: 0.24 }, 5);
          m.addChamfer(0.075, 0.2, 0.05, 0.018, gear, { x: sx * 0.125, y: 0.44, z: -0.075, rx: -0.12 }, 5);
          m.addBox(0.05, 0.03, 0.02, gear, { x: sx * 0.125, y: 0.35, z: -0.125 }, 10);
        }
        molle(m, 5, 3, 0.055, 0.009, 0.2, -0.138);
        // magazine pouches with flaps and pull tabs
        for (let i = 0; i < 3; i++) {
          m.addChamfer(0.082, 0.115, 0.05, 0.014, gear, { x: (i - 1) * 0.095, y: 0.2, z: -0.165 }, 6);
          m.addBox(0.086, 0.022, 0.054, gear, { x: (i - 1) * 0.095, y: 0.262, z: -0.163 }, 9);
          m.addBox(0.014, 0.03, 0.012, gear, { x: (i - 1) * 0.095, y: 0.24, z: -0.19 }, 12);
        }
        // admin pouch, radio + antenna, hydration tube
        m.addChamfer(0.09, 0.07, 0.04, 0.012, gear, { x: -0.1, y: 0.36, z: -0.15 }, 6);
        m.addChamfer(0.07, 0.13, 0.05, 0.014, gear, { x: 0.16, y: 0.34, z: 0.09, ry: 0.2 }, 6);
        m.addCyl(0.005, 0.005, 0.24, 6, gear, { x: 0.18, y: 0.5, z: 0.09, rz: -0.08 });
        m.addCyl(0.006, 0.006, 0.16, 6, gear, { x: -0.14, y: 0.42, z: -0.12, rx: 0.5, rz: 0.3 });
        // compact assault pack: body, top flap, side pockets, compression straps
        m.addChamfer(0.27, 0.32, 0.13, 0.03, net, { y: 0.3, z: 0.19 }, 3.2);
        m.addChamfer(0.25, 0.09, 0.115, 0.026, net, { y: 0.45, z: 0.195 }, 4);
        for (const sx of [-1, 1]) {
          m.addChamfer(0.06, 0.16, 0.1, 0.022, net, { x: sx * 0.145, y: 0.26, z: 0.185 }, 6);
          m.addBox(0.03, 0.055, 0.15, gear, { x: sx * 0.1, y: 0.29, z: 0.2 }, 10);
          m.addBox(0.04, 0.03, 0.03, gear, { x: sx * 0.1, y: 0.265, z: 0.24 }, 12);
        }
        m.addBox(0.24, 0.026, 0.02, gear, { y: 0.4, z: 0.255 }, 10);
        m.addBox(0.06, 0.05, 0.024, gear, { y: 0.36, z: 0.258 }, 12);
        m.addCyl(0.05, 0.05, 0.26, 10, scarf, { y: 0.49, z: 0.17, rz: Math.PI / 2 }, 6);   // bedroll
        m.addChamfer(0.1, 0.085, 0.05, 0.014, gear, { x: 0.1, y: 0.17, z: 0.155 }, 6);      // IFAK
        m.addBox(0.32, 0.05, 0.02, gear, { y: 0.45, z: 0.11 }, 6);
      } else {
        /* ---------------- sand field jacket + black carrier ---------------- */
        m.addBox(0.028, 0.26, 0.014, gear, { y: 0.3, z: -0.12 }, 10);         // zip
        for (const sx of [-1, 1]) {
          m.addChamfer(0.09, 0.075, 0.018, 0.008, shirt, { x: sx * 0.075, y: 0.44, z: -0.1, rz: sx * 0.42 }, 8);
          m.addChamfer(0.11, 0.08, 0.016, 0.008, shirt, { x: sx * 0.085, y: 0.395, z: -0.113 }, 8);  // chest pocket
        }
        // black plate carrier: front and back plates over the jacket
        m.addChamfer(0.315, 0.29, 0.07, 0.02, gear, { y: 0.3, z: -0.105 }, 3.4);
        m.addChamfer(0.245, 0.22, 0.028, 0.012, gear, { y: 0.3, z: -0.145 }, 4);
        m.addChamfer(0.29, 0.26, 0.05, 0.018, gear, { y: 0.3, z: 0.12 }, 3.4);
        for (const sx of [-1, 1]) {
          m.addChamfer(0.05, 0.16, 0.21, 0.016, gear, { x: sx * 0.18, y: 0.25 }, 5);
          m.addChamfer(0.07, 0.21, 0.045, 0.016, gear, { x: sx * 0.12, y: 0.45, z: -0.08, rx: -0.1 }, 5);
          m.addBox(0.045, 0.028, 0.018, gear, { x: sx * 0.12, y: 0.35, z: -0.13 }, 10);
        }
        molle(m, 4, 3, 0.058, 0.008, 0.21, -0.142);
        // triple shingle pouch, radio, knife on the front
        for (let i = 0; i < 3; i++) {
          m.addChamfer(0.078, 0.1, 0.045, 0.012, gear, { x: (i - 1) * 0.088, y: 0.21, z: -0.17 }, 6);
          m.addBox(0.082, 0.018, 0.05, gear, { x: (i - 1) * 0.088, y: 0.263, z: -0.168 }, 9);
          m.addBox(0.012, 0.026, 0.01, gear, { x: (i - 1) * 0.088, y: 0.24, z: -0.193 }, 12);
        }
        m.addChamfer(0.075, 0.13, 0.05, 0.014, gear, { x: 0.155, y: 0.36, z: -0.12, ry: -0.15 }, 6);
        m.addCyl(0.004, 0.004, 0.2, 6, gear, { x: 0.175, y: 0.5, z: -0.1, rx: 0.3, rz: -0.1 });
        m.addChamfer(0.06, 0.11, 0.03, 0.01, boot, { x: -0.13, y: 0.3, z: -0.155, rz: 0.3 }, 8);   // knife sheath
        m.addChamfer(0.03, 0.05, 0.026, 0.008, gear, { x: -0.1, y: 0.42, z: -0.15 }, 12);
        // small pack with a bedroll strapped across the top
        m.addChamfer(0.235, 0.25, 0.11, 0.026, net, { y: 0.29, z: 0.2 }, 3.2);
        m.addCyl(0.052, 0.052, 0.28, 10, scarf, { y: 0.45, z: 0.19, rz: Math.PI / 2 }, 6);
        for (const sx of [-1, 1]) {
          m.addBox(0.026, 0.05, 0.13, gear, { x: sx * 0.09, y: 0.45, z: 0.19 }, 10);
          m.addBox(0.03, 0.06, 0.135, gear, { x: sx * 0.085, y: 0.27, z: 0.21 }, 10);
        }
        m.addBox(0.22, 0.024, 0.02, gear, { y: 0.36, z: 0.262 }, 10);
        m.addChamfer(0.09, 0.075, 0.044, 0.012, scarf, { x: 0.085, y: 0.16, z: 0.16 }, 6);   // sand pouch
      }
      // arms, reaching for the weapon
      arm(m, 1, 0.19, -0.3, 1);
      arm(m, -1, 0.05, -0.46, 1);
    }),
  );

  /* ---- head ---- */
  const head = new THREE.Group();
  head.position.set(0, 0.6, 0);
  spine.add(head);
  head.add(
    part("head:" + V, (m) => {
      // one sculpted skull (sculptHeadGeo) with real brow, sockets, nose,
      // cheekbones, mouth, jaw and chin — instead of primitives glued together
      m.add(sculptHeadGeo(), skin, { y: 0.088 });
      for (const sx of [-1, 1]) {
        // eyes seated inside the sculpted sockets
        m.add(new THREE.SphereGeometry(0.0122, 10, 8), hair, { x: sx * 0.033, y: 0.101, z: -0.082, sz: 0.75 });
        m.addChamfer(0.026, 0.006, 0.009, 0.0025, hair, { x: sx * 0.034, y: 0.121, z: -0.0935, rz: -sx * 0.16 }, 14);
        m.addChamfer(0.024, 0.011, 0.012, 0.005, skin, { x: sx * 0.033, y: 0.0875, z: -0.083 }, 16);
        m.addChamfer(0.018, 0.044, 0.028, 0.008, skin, { x: sx * 0.088, y: 0.078, z: 0.006 }, 10);   // ear
      }
      m.addBox(0.026, 0.005, 0.007, hair, { y: 0.058, z: -0.0815 }, 14);            // mouth
      m.addChamfer(0.019, 0.007, 0.009, 0.003, skin, { y: 0.049, z: -0.079 }, 14);   // lower lip


      if (mp) {
        // cropped hair: nape and sideburns only, the helmet covers the crown
        m.addChamfer(0.115, 0.045, 0.055, 0.014, hair, { y: 0.045, z: 0.078 }, 8);
        for (const sx of [-1, 1]) {
          m.addChamfer(0.014, 0.05, 0.05, 0.006, hair, { x: sx * 0.088, y: 0.075, z: -0.012 }, 12);
        }
        /* --- netted steel helmet --- */
        m.add(new THREE.SphereGeometry(0.128, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), net, { y: 0.142, sy: 1.0, sz: 1.06 });
        m.addCyl(0.131, 0.135, 0.024, 20, net, { y: 0.158 }, 7);                      // rolled rim
        // camouflage band around the shell, plus a couple of netting straps
        m.addCyl(0.1295, 0.1315, 0.03, 20, gear, { y: 0.134 }, 9);
        m.addBox(0.07, 0.01, 0.014, net, { y: 0.204, z: -0.095, rx: 0.35 }, 16);   // cover seam tab
        m.addChamfer(0.19, 0.016, 0.062, 0.008, net, { y: 0.126, z: -0.086, rx: 0.16 }, 10);   // front brim
        for (const sx of [-1, 1]) {
          // chin strap and buckle
          m.addBox(0.012, 0.115, 0.012, net, { x: sx * 0.1, y: 0.03, z: 0.012, rz: -sx * 0.1 }, 10);
          m.addCyl(0.03, 0.034, 0.032, 10, net, { x: sx * 0.108, y: 0.075, rz: Math.PI / 2 }, 8);  // ear cup
        }
        m.addBox(0.03, 0.024, 0.02, net, { x: -0.045, y: -0.045, z: -0.07 }, 14);      // strap buckle
        m.addChamfer(0.05, 0.04, 0.03, 0.01, net, { y: 0.185, z: -0.108 }, 8);         // cover seam tab
      } else {
        // shemagh: wrapped over the jaw and mouth, knotted at the throat, tail
        // hanging down the chest — the strongest silhouette cue of the variant
        m.addChamfer(0.126, 0.09, 0.128, 0.032, scarf, { y: -0.014, z: 0.002 }, 6);
        m.addChamfer(0.112, 0.05, 0.045, 0.016, scarf, { y: 0.018, z: -0.078, rx: 0.1 }, 8);   // fold over the mouth
        m.addCyl(0.06, 0.07, 0.09, 10, scarf, { y: -0.066 }, 8);                              // neck wrap
        m.addChamfer(0.05, 0.04, 0.04, 0.014, scarf, { x: -0.045, y: -0.05, z: -0.055 }, 9);  // knot
        m.addChamfer(0.08, 0.16, 0.03, 0.012, scarf, { x: -0.045, y: -0.14, z: -0.062, rz: 0.16, rx: -0.12 }, 7);
        m.addChamfer(0.06, 0.1, 0.026, 0.01, scarf, { x: 0.02, y: -0.12, z: 0.06, rz: -0.2 }, 8);
        // short hair: a shell proud of the skull, hairline just above the brow
        m.add(new THREE.SphereGeometry(0.1145, 16, 11, 0, Math.PI * 2, 0, Math.PI * 0.44), hair, { y: 0.094, sy: 1.05, sz: 1.02 });
        m.addChamfer(0.13, 0.05, 0.055, 0.014, hair, { y: 0.05, z: 0.084 }, 8);
        // black headband over the forehead
        m.addCyl(0.1115, 0.114, 0.022, 18, hair, { y: 0.156, sz: 1.02 }, 8);
        m.addBox(0.026, 0.02, 0.018, hair, { x: -0.082, y: 0.156, z: 0.055, ry: 0.4 }, 14);
      }
      // neck (over the scarf)
      m.addCyl(0.05, 0.056, 0.06, 10, mp ? skin : scarf, { y: -0.055 }, 8);
    }),
  );

  /* ---- legs ---- */
  const leg = (sx: number) => {
    const thigh = new THREE.Group();
    thigh.position.set(sx * 0.105, LEG_Y, 0);
    g.add(thigh);
    thigh.add(
      part("thigh" + (sx < 0 ? "L" : "R") + ":" + V, (m) => {
        m.addChamfer(0.155, 0.34, 0.17, 0.05, pants, { y: -0.18 }, 3.4);
        m.addChamfer(0.14, 0.12, 0.155, 0.04, pants, { y: -0.36 }, 3.4);
        // cargo pocket with a flap and a strap
        m.addChamfer(0.09, 0.115, 0.028, 0.01, pants, { x: sx * 0.055, y: -0.16, z: -0.075 }, 7);
        m.addBox(0.092, 0.022, 0.032, pants, { x: sx * 0.055, y: -0.098, z: -0.076 }, 9);
        m.addBox(0.088, 0.026, 0.02, gear, { x: sx * 0.055, y: -0.24, z: -0.08 }, 9);
        // knee pad strap top edge
        m.addBox(0.15, 0.022, 0.024, gear, { y: -0.3, z: -0.082 }, 9);
        if (mp) {
          // trouser seam + a small pocket flap above the knee
          m.addBox(0.012, 0.3, 0.012, pants, { x: sx * 0.078, y: -0.18, z: -0.06 }, 14);
        } else if (sx > 0) {
          // drop-leg holster strapped down over the sand trousers
          m.addChamfer(0.085, 0.16, 0.055, 0.014, boot, { x: sx * 0.095, y: -0.17, z: -0.02 }, 5);
          m.addBox(0.09, 0.02, 0.06, gear, { x: sx * 0.095, y: -0.09, z: -0.02 }, 10);
          m.addBox(0.02, 0.16, 0.02, gear, { x: sx * 0.075, y: -0.16, z: -0.078 }, 12);
        }
      }),
    );
    const knee = new THREE.Group();
    knee.position.set(0, -0.38, 0);
    thigh.add(knee);
    knee.add(
      part("shin" + (sx < 0 ? "L" : "R") + ":" + V, (m) => {
        // knee pad: hard cup over the kneecap
        m.addChamfer(0.125, 0.1, 0.055, 0.02, gear, { y: -0.01, z: -0.075 }, 6);
        m.addChamfer(0.1, 0.075, 0.03, 0.014, gear, { y: -0.005, z: -0.1 }, 8);
        m.addBox(0.13, 0.018, 0.02, gear, { y: 0.035, z: -0.06 }, 10);      // pad strap
        // shin
        m.addChamfer(0.135, 0.16, 0.15, 0.045, pants, { y: -0.135 }, 3.4);
        m.addChamfer(0.12, 0.14, 0.135, 0.04, pants, { y: -0.27 }, 3.4);
        // bloused trouser cuff gathered over the boot
        m.addChamfer(0.132, 0.055, 0.145, 0.03, pants, { y: -0.315, z: 0.004 }, 6);
        m.addBox(0.126, 0.012, 0.14, pants, { y: -0.343, z: 0.004 }, 12);
        // boot: ankle collar, upper, heel, sole with a toe cap
        m.addChamfer(0.125, 0.075, 0.135, 0.03, boot, { y: -0.365, z: 0.005 }, 6);
        m.addChamfer(0.13, 0.11, 0.2, 0.03, boot, { y: -0.425, z: -0.035 }, 5);
        m.addChamfer(0.115, 0.06, 0.075, 0.022, boot, { y: -0.435, z: -0.135 }, 8);
        m.addBox(0.128, 0.03, 0.06, gear, { y: -0.4, z: 0.03 }, 10);        // heel counter
        for (let i = 0; i < 3; i++) m.addBox(0.1, 0.008, 0.012, gear, { y: -0.375 - i * 0.028, z: -0.085 }, 14);
        m.addChamfer(0.14, 0.03, 0.235, 0.012, gear, { y: -0.478, z: -0.045 }, 6);   // sole
        m.addBox(0.145, 0.022, 0.075, boot, { y: -0.458, z: 0.045 }, 8);
        m.addBox(0.15, 0.02, 0.24, gear, { y: -0.49, z: -0.045 }, 8);       // outsole
        if (!mp) {
          // gaiter wrap over the boot top
          m.addChamfer(0.138, 0.06, 0.15, 0.026, boot, { y: -0.36, z: 0.004 }, 7);
        }
      }),
    );
    return { thigh, knee };
  };
  const L = leg(-1);
  const R = leg(1);

  /* ---- accent: team armband / unit patch (tiny, colour-keyed) ---- */
  spine.add(
    part("accent:" + V + ":" + color, (m) => {
      if (mp) {
        m.addCyl(0.062, 0.062, 0.045, 12, accent, { x: -0.245, y: 0.3, rz: 0.06 }, 10);      // armband, left arm
        m.addBox(0.05, 0.05, 0.012, accent, { x: -0.15, y: 0.4, z: -0.108 }, 12);            // chest tab
      } else {
        m.addBox(0.06, 0.045, 0.014, accent, { x: 0.14, y: 0.42, z: 0.15, ry: 0.2 }, 12);    // shoulder patch
        m.addBox(0.05, 0.03, 0.014, accent, { x: 0.12, y: 0.24, z: -0.194 }, 12);            // mag pouch tab
      }
    }),
  );

  /* ---- weapon holder ---- */
  const gunHolder = new THREE.Group();
  gunHolder.position.set(0.18, 0.31, -0.45);
  spine.add(gunHolder);

  g.scale.setScalar(scale);
  if (name) {
    const s = nameSprite(name, color);
    s.position.y = 2.16;
    g.add(s);
  }
  let current = "";
  return {
    group: g,
    hip,
    spine,
    head,
    legL: L.thigh,
    legR: R.thigh,
    kneeL: L.knee,
    kneeR: R.knee,
    gunHolder,
    setWeapon(id: string) {
      if (id === current) return;
      current = id;
      gunHolder.clear();
      const w = makeWeapon(id);
      w.position.set(0, -0.02, 0.18);
      w.rotation.set(0, 0, 0.06);
      gunHolder.add(w);
    },
  };
}

function nameSprite(text: string, color: number) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const x = c.getContext("2d")!;
  x.font = "bold 34px Vazirmatn, sans-serif";
  x.textAlign = "center";
  x.lineWidth = 6;
  x.strokeStyle = "rgba(0,0,0,0.7)";
  x.strokeText(text, 128, 44);
  x.fillStyle = "#" + new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.5).getHexString();
  x.fillText(text, 128, 44);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false }));
  s.scale.set(1.6, 0.4, 1);
  return s;
}
