/**
 * First-person preview + ADS framing test.
 *
 * Reproduces exactly what the game draws each frame:
 *   pass 1 — the world through the gameplay camera (FOV = the weapon's adsFov
 *            while aiming, otherwise 75),
 *   pass 2 — the view model through the dedicated 60° view-model camera with a
 *            cleared depth buffer (engine.ts does the same with clearDepth()).
 *
 * It then measures the ADS framing instead of eyeballing it:
 *   - where the rear sight lands in NDC (must be ~0,0),
 *   - how much of the screen the held weapon covers,
 *   - the closest point of the view model to the eye (must stay clear of the
 *     near plane — geometry that crosses it is what smears the gun across the
 *     screen when you aim).
 *
 * usage: node tools/fp-preview.mjs
 */
import { writeFile, mkdir } from "node:fs/promises";
import { createCanvas } from "@napi-rs/canvas";

const G = globalThis;
G.window = G;
G.self = G;
G.devicePixelRatio = 1;
const el = (tag) => ({ tagName: tag, style: {}, appendChild() {}, addEventListener() {} });
const mk = (w = 256, h = 256) => {
  const c = createCanvas(w, h);
  c.style = {};
  c.addEventListener = () => {};
  c.removeEventListener = () => {};
  c.setAttribute = () => {};
  return c;
};
G.document = {
  createElementNS: (_n, t) => (t === "canvas" ? mk() : el(t)),
  createElement: (t) => (t === "canvas" ? mk() : el(t)),
  body: { appendChild() {}, removeChild() {}, style: {} },
  addEventListener() {}, removeEventListener() {},
};
G.HTMLCanvasElement = function () {};

const THREE = await import("three");
const { buildMap } = await import("../src/game/map");
const { WEAPONS } = await import("../src/game/config");
const { viewPose } = await import("../src/game/anim");
const { buildViewModel, adsPoseFor } = await import("../src/game/viewmodel");
const { createSurface, drawPass, clearDepth, buildShadow, toPng } = await import("./raster.mjs");

/* ------------------------------------------------------------------ world */
const world = new THREE.Scene();
buildMap(world, "high");

const CAM_POS = new THREE.Vector3(0.4, 1.62, 8.6);
const CAM_TARGET = new THREE.Vector3(0.2, 1.35, 0);
const BASE_FOV = 75;

function worldCamera(aspect, fov) {
  const cam = new THREE.PerspectiveCamera(fov, aspect, 0.05, 400);
  cam.position.copy(CAM_POS);
  cam.lookAt(CAM_TARGET);
  cam.updateMatrixWorld();
  return { eye: CAM_POS, quaternion: cam.quaternion, fov };
}

/* ------------------------------------------------------- view model state */
const HIP = {
  t: 2.4, gait: 1.1, move: 0.35, run: 0, ads: 0, reload: 0, draw: 0,
  recoil: 0, swayX: 0, swayY: 0, land: 0, swing: 0, knife: false, crouch: 0, air: 0, sniper: false,
};

function poseViewModel(id, ads) {
  const vm = buildViewModel(id);
  const aim = adsPoseFor(id);
  const pose = viewPose({ ...HIP, ads, aim, knife: WEAPONS[id].cat === "knife" });
  const holder = new THREE.Group();
  holder.position.set(pose.px, pose.py, pose.pz);
  holder.rotation.set(pose.rx, pose.ry, pose.rz);
  holder.add(vm.group);
  holder.updateMatrixWorld(true);
  return { vm, holder, pose };
}

/** closest approach of any view-model vertex to the eye (camera space;
 *  -z is forward, so the *largest* z is the nearest point) */
function nearestZ(holder) {
  let max = -Infinity;
  holder.traverse((o) => {
    const mesh = o;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      if (v.z > max) max = v.z;
    }
  });
  return -max;
}

function frame(id, ads, aspect) {
  const surf = createSurface(Math.round(960 * aspect / (16 / 9)), 960 * 0 + 540);
  return surf;
}

/* ------------------------------------------------------------------ render */
const SCENES = [
  { file: "fp-hip", id: "ak47", ads: 0, label: "HIP \u00b7 AK-47" },
  { file: "fp-ads-rifle", id: "ak47", ads: 1, label: "ADS \u00b7 rifle" },
  { file: "fp-ads-smg", id: "mp5", ads: 1, label: "ADS \u00b7 SMG" },
  { file: "fp-ads-pistol", id: "glock", ads: 1, label: "ADS \u00b7 pistol" },
  { file: "fp-ads-sniper", id: "awp", ads: 1, label: "ADS \u00b7 sniper (scoped hides VM)" },
];

const ASPECTS = [
  { name: "16:9", w: 1280, h: 720 },
  { name: "4:3", w: 1024, h: 768 },
  { name: "21:9", w: 1440, h: 616 },
];

const report = [];
await mkdir(new URL("../docs/", import.meta.url), { recursive: true });

/* --- one big gameplay screenshot (hip) + a 2x2 ADS sheet ------------------ */
{
  const { w, h } = ASPECTS[0];
  const surf = createSurface(w, h);
  const sky = [[0.42, 0.55, 0.72], [0.30, 0.26, 0.20]];
  const labels = [];

  const cells = [
    { id: "ak47", ads: 0, tag: "hip \u00b7 AK-47" },
    { id: "ak47", ads: 1, tag: "ADS \u00b7 AK-47 (rifle)" },
    { id: "mp5", ads: 1, tag: "ADS \u00b7 MP5 (SMG)" },
    { id: "glock", ads: 1, tag: "ADS \u00b7 Glock (pistol)" },
  ];
  const gw = Math.floor(w / 2), gh = Math.floor(h / 2);
  cells.forEach((c, i) => {
    const cx = (i % 2) * gw, cy = Math.floor(i / 2) * gh;
    const aspect = gw / gh;
    const d = WEAPONS[c.id];
    const worldFov = c.ads === 1 ? d.adsFov : BASE_FOV;
    const cam = worldCamera(aspect, worldFov);
    surf.dep.fill(1e6);
    // one shadow map per cell, framed on what the player can actually see
    const dir = new THREE.Vector3(-0.42, 0.8, 0.35).normalize();
    const shadow = buildShadow([world], {
      center: CAM_POS.clone().add(CAM_TARGET.clone().sub(CAM_POS).normalize().multiplyScalar(7)),
      radius: 11,
      res: 900,
      dir,
      far: 44,
    });
    drawPass(surf, { x: cx, y: cy, w: gw, h: gh }, [world], cam, { clear: true, sky, shadow });

    const { vm, holder } = poseViewModel(c.id, c.ads);
    const scoped = d.cat === "sniper" && c.ads === 1;
    if (!scoped) {
      clearDepth(surf, cx, cy, gw, gh);
      drawPass(surf, { x: cx, y: cy, w: gw, h: gh }, [holder], { eye: new THREE.Vector3(), target: new THREE.Vector3(0, 0, -1), fov: 60 }, { coverage: true });
    }
    labels.push({ text: c.tag, x: cx + 12, y: cy + 24, font: "700 15px sans-serif" });

    // metrics
    const sight = vm.sight;
    const sightWorld = new THREE.Vector3(sight.x, sight.y, sight.z).applyMatrix4(vm.weapon.matrixWorld);
    const ndc = sightWorld.clone().project(new THREE.PerspectiveCamera(60, aspect, 0.01, 10));
    const near = nearestZ(holder);
    let covered = 0;
    for (let py = cy * 2; py < (cy + gh) * 2; py++) {
      for (let px = cx * 2; px < (cx + gw) * 2; px++) if (surf.mask[py * surf.CW + px]) covered++;
    }
    const total = gw * gh * 4;
    report.push({
      id: c.id, ads: c.ads, aspect: aspect.toFixed(2),
      sightNDC: `${ndc.x.toFixed(3)}, ${ndc.y.toFixed(3)}`,
      coverage: ((covered / total) * 100).toFixed(1) + "%",
      nearestZ: near.toFixed(3),
    });
  });
  const labelsWithFooter = labels.concat([{
    text: "first-person render of the shipped view model \u2014 solid pass over the real map geometry (offline rasteriser, no engine post/post-process)",
    x: 12, y: h - 10, font: "600 11px sans-serif", color: "rgba(230,236,242,0.85)",
  }]);
  await writeFile(new URL("../docs/fp-view.png", import.meta.url), toPng(surf, "", labelsWithFooter));
  console.log("wrote docs/fp-view.png");
}

/* --- aspect-ratio sweep: coverage per weapon class at HDLP/WXGA/ultrawide */
for (const a of ASPECTS) {
  for (const id of ["glock", "mp5", "ak47", "aug"]) {
    const surf = createSurface(320, 180);
    const d = WEAPONS[id];
    const cam = worldCamera(a.w / a.h, d.adsFov);
    const fshadow = buildShadow([world], { center: CAM_POS.clone().add(CAM_TARGET.clone().sub(CAM_POS).normalize().multiplyScalar(7)), radius: 11, res: 700, dir: new THREE.Vector3(-0.42, 0.8, 0.35).normalize(), far: 44 });
    drawPass(surf, { x: 0, y: 0, w: 320, h: 180 }, [world], cam, { clear: true, sky: [[0.4, 0.5, 0.7], [0.3, 0.26, 0.2]], shadow: fshadow });
    const { vm, holder } = poseViewModel(id, 1);
    clearDepth(surf, 0, 0, 320, 180);
    // the view-model camera keeps the *game's* aspect ratio
    drawPass(surf, { x: 0, y: 0, w: 320, h: 180 }, [holder], { eye: new THREE.Vector3(), target: new THREE.Vector3(0, 0, -1), fov: 60 }, { coverage: true });
    let covered = 0;
    for (let i = 0; i < surf.mask.length; i++) if (surf.mask[i]) covered++;
    const sight = new THREE.Vector3(vm.sight.x, vm.sight.y, vm.sight.z).applyMatrix4(vm.weapon.matrixWorld);
    const ndc = sight.clone().project(new THREE.PerspectiveCamera(60, a.w / a.h, 0.01, 10));
    report.push({
      id, ads: 1, aspect: a.name,
      sightNDC: `${ndc.x.toFixed(3)}, ${ndc.y.toFixed(3)}`,
      coverage: ((covered / (320 * 180 * 4)) * 100).toFixed(1) + "%",
      nearestZ: nearestZ(holder).toFixed(3),
    });
  }
}

console.log("\nid      ads  aspect  sight NDC (x, y)   weapon coverage  nearest z");
for (const r of report) {
  console.log(
    r.id.padEnd(7), String(r.ads).padEnd(4), String(r.aspect).padEnd(7),
    r.sightNDC.padEnd(19), r.coverage.padStart(6), "          ", r.nearestZ,
  );
}
