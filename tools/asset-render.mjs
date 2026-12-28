/**
 * Offline asset previewer.
 *
 * No GPU / WebGL / headless browser exists in this sandbox, so this renders the
 * *real* meshes with the software rasteriser in `tools/raster.mjs`:
 * `makeSoldier()` posed through the real `soldierPose()` solver, `makeWeapon()`,
 * and the environment from `buildMap()`. Materials are shaded from their own
 * base-colour map, with a directional shadow map, key/fill/rim lighting and a
 * Reinhard tone curve.
 *
 *   node tools/asset-render.mjs
 *     -> docs/characters.png, docs/characters-detail.png,
 *        docs/characters-ingame.png, docs/assets-preview.png
 */
import { createCanvas } from "@napi-rs/canvas";
import { writeFile } from "node:fs/promises";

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
const { makeSoldier, makeWeapon, HIP_Y, LEG_Y } = await import("../src/game/models");
const { soldierPose } = await import("../src/game/anim");
const { buildMap, BOXES } = await import("../src/game/map");
const { WEAPONS } = await import("../src/game/config");
const { createSurface, drawPass, buildShadow, toPng } = await import("./raster.mjs");

const out = (p) => new URL("../docs/" + p, import.meta.url);

/* ------------------------------------------------------------------ actors */
const IDLE_WALK = {
  speed: 2.6, gait: 1.1, run: 0, crouch: 0, air: 0, t: 3.2,
  flinch: 0, recoil: 0, dead: 0, lookYaw: 0.1, lookPitch: 0, turn: 0.15,
};
const IDLE = {
  speed: 0, gait: 0.4, run: 0, crouch: 0, air: 0, t: 6.1,
  flinch: 0, recoil: 0, dead: 0, lookYaw: -0.1, lookPitch: 0.03, turn: 0,
};

function posedSoldier(color, weapon, state, variant) {
  const s = makeSoldier(color, undefined, 1, variant);
  if (state) {
    const pose = soldierPose(state);
    s.hip.position.y = HIP_Y + pose.hipY;
    s.legL.position.y = LEG_Y + pose.legY;
    s.legR.position.y = LEG_Y + pose.legY;
    s.hip.rotation.set(pose.hipPitch, pose.hipYaw, pose.hipRoll);
    s.spine.rotation.set(pose.spinePitch, pose.spineYaw, pose.spineRoll);
    s.head.rotation.set(pose.headPitch, pose.headYaw, pose.headRoll);
    s.legL.rotation.set(pose.thighL, 0, -pose.spreadL);
    s.legR.rotation.set(pose.thighR, 0, pose.spreadR);
    s.kneeL.rotation.x = pose.kneeL;
    s.kneeR.rotation.x = pose.kneeR;
    s.gunHolder.position.z = -0.45 + pose.gunZ;
    s.gunHolder.rotation.set(pose.gunPitch, pose.gunYaw, pose.gunRoll);
  }
  if (weapon) s.setWeapon(weapon);
  s.group.updateMatrixWorld(true);
  return s;
}

/** camera that frames a box from a direction, with a fit margin */
function cameraFor(box, dir, { fit = 1.05, fov = 22, aspect = 1 } = {}) {
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const half = Math.max(size.x, size.y, size.z) * 0.5;
  const vfov = (fov * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
  const d = Math.max(half / Math.tan(hfov / 2), half / Math.tan(vfov / 2)) * fit;
  return { eye: center.clone().add(dir.clone().normalize().multiplyScalar(d)), target: center, fov };
}

const SKY = [[0.34, 0.44, 0.60], [0.09, 0.09, 0.10]];

/* ================================================================= characters */
{
  const W = 1600, H = 1024;
  const surf = createSurface(W, H);
  const PAD = 12, cols = 4;
  const cw = Math.floor((W - PAD * (cols + 1)) / cols);
  const rowH = 470;
  const labels = [];
  const views = {
    front: new THREE.Vector3(-0.36, 0.1, -0.93),
    side: new THREE.Vector3(-0.97, 0.1, -0.12),
    back: new THREE.Vector3(0.3, 0.12, 0.95),
  };
  const rows = [
    { tag: "MULTIPLAYER \u00b7 standard soldier (shared by every player)", color: 0x2563eb, variant: "mp", weapon: "m4a1" },
    { tag: "INFINITE MODE \u00b7 raider variant", color: 0x7f1d1d, variant: "infinite", weapon: "ak47" },
  ];

  rows.forEach((row, ri) => {
    const y = PAD + 18 + ri * (rowH + PAD);
    labels.push({ text: row.tag, x: PAD + 6, y: PAD + 12 + ri * (rowH + PAD) });
    [["front", IDLE], ["side", IDLE_WALK], ["back", IDLE]].forEach(([name, state], ci) => {
      const root = posedSoldier(row.color, row.weapon, state, row.variant).group;
      const box = new THREE.Box3().setFromObject(root);
      const cam = cameraFor(box, views[name], { fit: 1.02, aspect: cw / rowH, fov: 20 });
      const center = box.getCenter(new THREE.Vector3());
      const shadow = buildShadow([root], { center, radius: 1.3, res: 768, dir: new THREE.Vector3(-0.45, 0.85, 0.3) });
      drawPass(surf, { x: PAD + ci * (cw + PAD), y, w: cw, h: rowH }, [root], cam, { clear: true, sky: SKY, shadow });
      labels.push({ text: name.toUpperCase(), x: PAD + ci * (cw + PAD) + 8, y: y + rowH - 10, font: "600 12px sans-serif" });
    });
    const parts = posedSoldier(row.color, row.weapon, IDLE, row.variant);
    const root = parts.group;
    // frame the head *and* the shoulders so the helmet, face and collar all read
    const headBox = new THREE.Box3().setFromObject(parts.head);
    const head = headBox.getCenter(new THREE.Vector3());
    head.y -= 0.16;
    const cam = {
      eye: head.clone().add(new THREE.Vector3(-0.32, 0.14, -0.95).normalize().multiplyScalar(1.32)),
      target: head,
      fov: 34,
    };
    const shadow = buildShadow([root], { center: head, radius: 0.75, res: 768, dir: new THREE.Vector3(-0.45, 0.85, 0.3) });
    drawPass(surf, { x: PAD + 3 * (cw + PAD), y, w: cw, h: rowH }, [root], cam, { clear: true, sky: SKY, shadow });
    labels.push({ text: "CLOSE-UP", x: PAD + 3 * (cw + PAD) + 8, y: y + rowH - 10, font: "600 12px sans-serif" });
  });
  labels.push({
    text: "software render of the shipped meshes \u2014 material albedo maps, directional shadows, no engine post",
    x: PAD + 4, y: H - 6, font: "600 11px sans-serif", color: "rgba(170,180,195,0.95)",
  });
  await writeFile(out("characters.png"), toPng(surf, "", labels));
  console.log("wrote docs/characters.png");
}

/* ================================================================= detail */
{
  const W = 1600, H = 460;
  const surf = createSurface(W, H);
  const PAD = 12, cols = 4;
  const cw = Math.floor((W - PAD * (cols + 1)) / cols);
  const chh = H - PAD * 2;
  const labels = [];
  const cells = [
    { tag: "MP \u00b7 head + netted helmet", v: "mp", w: "m4a1", color: 0x2563eb, t: [0, 1.63, -0.02], e: [-0.34, 1.68, -0.95] },
    { tag: "MP \u00b7 hands, grip, chest rig", v: "mp", w: "m4a1", color: 0x2563eb, t: [0.06, 1.24, -0.34], e: [0.66, 1.36, -0.98] },
    { tag: "INFINITE \u00b7 shemagh + headband", v: "infinite", w: "ak47", color: 0x7f1d1d, t: [0, 1.55, -0.02], e: [-0.34, 1.6, -0.95] },
    { tag: "INFINITE \u00b7 carrier, pack, bedroll", v: "infinite", w: "ak47", color: 0x7f1d1d, t: [0, 1.34, 0.05], e: [0.62, 1.5, 0.95] },
  ];
  cells.forEach((c, i) => {
    const x = PAD + i * (cw + PAD);
    const s = posedSoldier(c.color, c.w, IDLE, c.v);
    const eye = new THREE.Vector3(...c.e);
    const target = new THREE.Vector3(...c.t);
    const shadow = buildShadow([s.group], { center: target, radius: 0.7, res: 768, dir: new THREE.Vector3(-0.45, 0.85, 0.3) });
    drawPass(surf, { x, y: PAD, w: cw, h: chh }, [s.group], { eye, target, fov: 34 }, { clear: true, sky: SKY, shadow });
    labels.push({ text: c.tag, x: x + 8, y: PAD + 18, font: "600 13px sans-serif" });
  });
  labels.push({
    text: "close-ups of the shipped geometry \u2014 albedo maps + shadow map, no engine post",
    x: PAD + 4, y: H - 4, font: "600 11px sans-serif", color: "rgba(170,180,195,0.95)",
  });
  await writeFile(out("characters-detail.png"), toPng(surf, "", labels));
  console.log("wrote docs/characters-detail.png");
}

/* ================================================================= in-map */
{
  const W = 1600, H = 900;
  const surf = createSurface(W, H);
  // keep the map and the actors apart: rays cast at the map must not stop on
  // the actor being checked
  const scene = new THREE.Group();
  buildMap(scene, "high");
  const crew = new THREE.Group();

  // open courtyard between the deck and the camera, so nothing occludes them
  const actors = [
    { color: 0x2563eb, variant: "mp", weapon: "m4a1", x: -1.15, z: 3.9, yaw: 0.32, state: IDLE },
    { color: 0xea580c, variant: "mp", weapon: "ak47", x: 0.85, z: 3.35, yaw: -0.12, state: IDLE_WALK },
    { color: 0x7f1d1d, variant: "infinite", weapon: "ak47", x: 2.7, z: 4.1, yaw: 0.3, state: IDLE },
  ];
  for (const a of actors) {
    const g = posedSoldier(a.color, a.weapon, a.state, a.variant).group;
    g.position.set(a.x, 0, a.z);
    g.rotation.y = a.yaw;
    crew.add(g);
  }
  scene.updateMatrixWorld(true);
  crew.updateMatrixWorld(true);

  // fixed three-quarter vantage in the open courtyard; the camera sits high
  // enough to see the ground plane and all three soldiers from the knees up
  const target = new THREE.Vector3(0.7, 1.05, 3.85);
  const eyePick = new THREE.Vector3(0.55, 1.72, 9.9);

  const center = new THREE.Vector3(0.7, 0.9, 3.9);
  const shadow = buildShadow([scene, crew], { center, radius: 9, res: 1400, dir: new THREE.Vector3(-0.42, 0.8, 0.35), far: 40 });
  drawPass(surf, { x: 0, y: 0, w: W, h: H }, [scene, crew], { eye: eyePick, target, fov: 44 }, { clear: true, sky: [[0.42, 0.55, 0.72], [0.26, 0.22, 0.17]], shadow });

  await writeFile(out("characters-ingame.png"), toPng(surf, "", [
    { text: "three characters inside the real map geometry (buildMap) \u2014 offline render with a directional shadow map", x: 16, y: H - 16, font: "600 12px sans-serif", color: "rgba(255,255,255,0.85)" },
  ]));
  console.log("wrote docs/characters-ingame.png");
}

/* ================================================================= weapons */
{
  const W = 1600, H = 1024;
  const surf = createSurface(W, H);
  const ids = Object.keys(WEAPONS);
  const wPad = 10, wCols = 5;
  const wRows = Math.ceil(ids.length / wCols);
  const top = 16;
  const wW = Math.floor((W - wPad * (wCols + 1)) / wCols);
  const wH = Math.floor((H - top - wPad - 8) / wRows);
  const labels = [];
  ids.forEach((id, i) => {
    const c = i % wCols, r = Math.floor(i / wCols);
    const x = wPad + c * (wW + wPad);
    const y = top + r * (wH + wPad);
    const g = makeWeapon(id);
    const box = new THREE.Box3().setFromObject(g);
    const cam = cameraFor(box, new THREE.Vector3(0.93, 0.26, 0.26), { fit: 1.06, aspect: wW / wH, fov: 20 });
    const shadow = buildShadow([g], { center: box.getCenter(new THREE.Vector3()), radius: 0.55, res: 512, dir: new THREE.Vector3(-0.4, 0.86, 0.32) });
    drawPass(surf, { x, y, w: wW, h: wH }, [g], cam, { clear: true, sky: [[0.16, 0.18, 0.21], [0.06, 0.065, 0.075]], shadow });
    labels.push({ text: id, x: x + 8, y: y + 16, font: "600 13px sans-serif" });
  });
  labels.push({
    text: "software geometry render of the shipped meshes \u2014 albedo maps + shadow map, no engine post",
    x: 12, y: H - 6, font: "600 11px sans-serif", color: "rgba(170,180,195,0.95)",
  });
  await writeFile(out("assets-preview.png"), toPng(surf, "", labels));
  console.log("wrote docs/assets-preview.png");
}
