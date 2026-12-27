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
import { burlapTex, cloneTex } from "./textures";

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
  b.sight = { x: 0, y: 0.07, z: -0.02 };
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
  b.muzzle = -0.375;
  return b.finish();
}

function buildMp5() {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.075, z: 0.02 };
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
  b.muzzle = -0.5;
  return b.finish();
}

function buildP90() {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.06, z: 0.02 };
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
  b.muzzle = -0.32;
  return b.finish();
}

function buildAk47() {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.08, z: 0.0 };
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
  b.muzzle = -0.67;
  return b.finish();
}

function buildM4a1() {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.075, z: -0.09 };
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
  b.muzzle = -0.62;
  return b.finish();
}

function buildAug() {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.09, z: 0.04 };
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
  b.muzzle = -0.47;
  return b.finish();
}

function buildSniper(id: "scout" | "awp" | "g3sg1") {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.085, z: 0.0 };
  const big = id === "awp" ? 1.12 : 1;
  const shellColor = id === "awp" ? 0x2f5d3a : id === "scout" ? 0x6d7456 : 0x44403a;
  const shell = olivePoly(shellColor);
  const body = steelDark();

  // receiver + stock
  b.box(0.056, 0.075, 0.44 * big, body, 0, 0.015, 0.04, 0, 0, 0, 2);
  b.box(0.06, 0.09, 0.26 * big, shell, 0, -0.015, 0.3 * big, 0, 0, 0, 2.4);
  // cheek riser
  b.box(0.05, 0.03, 0.16, shell, 0, 0.055, 0.28 * big, 0, 0, 0, 3);
  // butt pad
  b.box(0.05, 0.11, 0.025, steelDark(), 0, -0.01, 0.44 * big, 0, 0, 0, 3);
  // long barrel
  b.cyl(0.015 * big, 0.55 * big, steel(), 0, 0.02, -0.4 * big);
  b.cyl(0.021 * big, 0.06, body, 0, 0.02, -0.68 * big);
  // muzzle device
  b.cyl(0.019, 0.05, steelDark(), 0, 0.02, -0.72 * big);
  // scope
  const scopeLen = 0.34;
  b.cyl(0.021, scopeLen, steelDark(), 0, 0.1, -0.03);
  b.cyl(0.03, 0.06, steelDark(), 0, 0.1, -0.2);
  b.cyl(0.028, 0.05, steelDark(), 0, 0.1, 0.14);
  b.cyl(0.022, 0.008, steel(), 0, 0.1, -0.232);
  b.cyl(0.024, 0.006, steel(), 0, 0.1, 0.168);
  // scope rings
  for (const z of [-0.13, 0.08]) {
    b.box(0.03, 0.05, 0.016, body, 0, 0.075, z);
  }
  // bolt handle
  b.cyl(0.008, 0.06, steel(), 0.04, 0.03, 0.06, 8, "x");
  b.sphere(0.014, steel(), 0.07, 0.03, 0.06);
  // mag
  b.box(0.03, 0.09, 0.06, body, 0, -0.075, -0.05, 0.06, 0, 0, 3);
  // grip + trigger
  b.box(0.038, 0.12, 0.05, shell, 0, -0.075, 0.1, -0.24, 0, 0, 2.8);
  b.box(0.008, 0.028, 0.012, steel(), 0, -0.02, 0.06, 0.2, 0, 0);
  b.box(0.028, 0.006, 0.05, body, 0, -0.035, 0.055);
  // bipod stubs / rail
  b.box(0.03, 0.014, 0.12, body, 0, -0.03, -0.24, 0, 0, 0, 3);
  b.muzzle = (-0.72 * big) - 0.02;
  return b.finish();
}

function buildKnife(id: "knife" | "karambit" | "katana") {
  const b = new GunBuilder();
  b.sight = { x: 0, y: 0.1, z: -0.03 };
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

const pantsMat = () =>
  once("pants", () => {
    const map = cloneTex(burlapTex().map, 2, 2);
    return new THREE.MeshPhysicalMaterial({
      map,
      normalMap: cloneTex(burlapTex().normalMap, 2, 2),
      color: 0x3a4034,
      roughness: 0.95,
      metalness: 0,
      sheen: 0.4,
      sheenRoughness: 0.9,
      sheenColor: new THREE.Color(0xdcd2c0),
      envMapIntensity: 0.8,
    });
  });

const gearMat = () =>
  once("gear", () => new THREE.MeshStandardMaterial({ color: 0x24261f, roughness: 0.82, metalness: 0.08 }));

/** organic surface: soft specular lobe + a warm sheen stand-in for subsurface */
const skinMat = () =>
  once("skin", () =>
    new THREE.MeshPhysicalMaterial({
      color: 0xc79b73, roughness: 0.62, metalness: 0,
      sheen: 0.3, sheenRoughness: 0.7, sheenColor: new THREE.Color(0xff9c78),
      specularIntensity: 0.7, ior: 1.4,
    }),
  );

/** smoked goggle lens: smooth dielectric over metal so it mirrors the sky */
const visorMat = () =>
  once("visor", () =>
    new THREE.MeshPhysicalMaterial({
      color: 0x121719, roughness: 0.07, metalness: 0.55, ior: 1.9,
      envMapIntensity: 2.1, clearcoat: 1, clearcoatRoughness: 0.03,
    }),
  );

export function makeSoldier(color: number, name?: string, scale = 1): SoldierParts {
  const g = new THREE.Group();
  const uniform = uniformMat(color);
  const pants = pantsMat();
  const gear = gearMat();
  const skin = skinMat();
  const visor = visorMat();

  /* ---- pelvis ---- */
  const hip = new THREE.Group();
  hip.position.set(0, HIP_Y, 0);
  g.add(hip);
  hip.add(
    part("pelvis", (m) => {
      m.addBox(0.38, 0.24, 0.27, pants, { y: -0.03 }, 3.4);
      m.addBox(0.36, 0.12, 0.25, pants, { y: -0.17 }, 3.4);
      m.addBox(0.42, 0.07, 0.29, gear, { y: 0.1 }, 3.4);
      m.addBox(0.08, 0.05, 0.03, gear, { y: 0.1, z: -0.155 }, 5);
      m.addBox(0.09, 0.15, 0.1, gear, { x: 0.2, y: -0.15, z: -0.02 }, 4);
    }),
  );

  /* ---- chest, carrier and both arms ---- */
  const spine = new THREE.Group();
  spine.position.set(0, 0.07, 0);
  hip.add(spine);
  const arm = (m: Merger, sx: number, reachX: number, reachZ: number) => {
    m.add(new THREE.SphereGeometry(0.075, 8, 6), uniform, { x: sx * 0.235, y: 0.47, sz: 1.2 });
    m.addBox(0.11, 0.24, 0.12, uniform, { x: sx * 0.245, y: 0.36, rz: sx * 0.06 }, 4);
    const ex = sx * 0.25;
    const dx = reachX - ex;
    const dz = reachZ - 0.02;
    const len = Math.max(0.12, Math.hypot(dx, dz));
    const ang = Math.atan2(dx, dz);
    m.addBox(0.095, 0.1, len, uniform, { x: ex + dx / 2, y: 0.295, z: 0.02 + dz / 2, ry: ang, rx: 0.12 }, 4);
    m.addBox(0.085, 0.09, 0.1, gear, { x: reachX, y: 0.285, z: reachZ, ry: ang }, 5);
  };
  spine.add(
    part("chest" + color, (m) => {
      m.addBox(0.38, 0.22, 0.24, uniform, { y: 0.17 }, 3);
      m.addBox(0.42, 0.34, 0.25, uniform, { y: 0.38 }, 3);
      m.addBox(0.44, 0.3, 0.3, gear, { y: 0.37 }, 3);
      m.addBox(0.3, 0.1, 0.32, gear, { y: 0.29 }, 3.4);
      for (const x of [-0.12, 0, 0.12]) m.addBox(0.1, 0.12, 0.06, gear, { x, y: 0.29, z: 0.17 }, 4);
      m.addBox(0.12, 0.1, 0.05, gear, { x: 0.16, y: 0.43, z: -0.17 }, 4);
      for (const x of [-0.14, 0.14]) m.addBox(0.1, 0.22, 0.34, gear, { x, y: 0.49 }, 3.4);
      m.addBox(0.11, 0.07, 0.02, uniform, { x: -0.13, y: 0.49, z: 0.16 }, 5);
      m.addBox(0.1, 0.14, 0.08, gear, { x: 0.19, y: 0.09, z: -0.02 }, 4);
      m.addBox(0.09, 0.16, 0.07, gear, { x: -0.2, y: 0.31, z: -0.06 }, 4);
      m.addCyl(0.006, 0.006, 0.34, 5, gunmetalDark(), { x: -0.22, y: 0.57, z: -0.06 });
      m.addBox(0.09, 0.09, 0.09, skin, { y: 0.56 }, 5);
      arm(m, 1, 0.19, -0.3);
      arm(m, -1, 0.05, -0.46);
    }),
  );

  /* ---- head ---- */
  const head = new THREE.Group();
  head.position.set(0, 0.6, 0);
  spine.add(head);
  head.add(
    part("head" + color, (m) => {
      m.addBox(0.19, 0.2, 0.19, skin, { y: 0.08 }, 4);
      m.add(new THREE.SphereGeometry(0.13, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), uniform, {
        y: 0.13, sy: 0.95, sz: 1.05,
      });
      m.addCyl(0.135, 0.14, 0.02, 14, gear, { y: 0.105 }, 4);
      m.addBox(0.2, 0.045, 0.03, visor, { y: 0.17, z: -0.115 }, 5);
      m.addBox(0.13, 0.03, 0.02, visor, { y: 0.1, z: -0.1 }, 6);
      m.addBox(0.07, 0.03, 0.02, skin, { y: 0.035, z: -0.1 }, 6);
    }),
  );

  /* ---- legs: hip + knee joints ---- */
  const leg = (sx: number) => {
    const thigh = new THREE.Group();
    thigh.position.set(sx * 0.11, LEG_Y, 0);
    g.add(thigh);
    thigh.add(
      part("thigh" + (sx < 0 ? "L" : "R"), (m) => {
        m.addBox(0.17, 0.4, 0.19, pants, { y: -0.2 }, 3.4);
        m.addBox(0.175, 0.06, 0.02, pants, { y: -0.13, z: -0.095 }, 6);
      }),
    );
    const knee = new THREE.Group();
    knee.position.set(0, -0.38, 0);
    thigh.add(knee);
    knee.add(
      part("shin" + (sx < 0 ? "L" : "R"), (m) => {
        m.addBox(0.15, 0.1, 0.16, gear, { y: -0.03, z: -0.01 }, 4);
        m.addBox(0.09, 0.13, 0.05, gear, { x: sx * 0.09, y: -0.26, z: 0.01 }, 4);
        m.addBox(0.15, 0.34, 0.17, pants, { y: -0.19 }, 3.4);
        m.addBox(0.16, 0.14, 0.25, gear, { y: -0.4, z: -0.04 }, 3.6);
        m.addBox(0.165, 0.04, 0.26, gear, { y: -0.34, z: -0.04 }, 4);
      }),
    );
    return { thigh, knee };
  };
  const L = leg(-1);
  const R = leg(1);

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
