/**
 * Offline asset previewer.
 *
 * No GPU / WebGL / headless browser exists in this sandbox, so this is a small
 * software rasteriser (perspective projection, z-buffer, head-light + rim
 * shading) that walks the *real* meshes produced by the game: `makeSoldier()`
 * posed through the real `soldierPose()` solver, `makeWeapon()`, and
 * `buildMap()`. Albedo is approximated per material from its base-colour map.
 *
 * It is not an engine screenshot — no procedural normal maps, no PMREM, no
 * shadows, no post — but every triangle, part and material assignment is the
 * one that ships.
 *
 *   node tools/asset-render.mjs           # writes docs/assets-preview.png,
 *                                         #        docs/characters.png,
 *                                         #        docs/characters-ingame.png
 */
import { createCanvas } from "@napi-rs/canvas";
import { mkdir, writeFile } from "node:fs/promises";

/* ------------------------------------------------------------------ DOM shim */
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

/* ------------------------------------------------------------------ raster */
const SS = 2;

function makeSurface(w, h) {
  const CW = w * SS, CH = h * SS;
  return {
    w, h, CW, CH,
    col: new Float32Array(CW * CH * 3),
    dep: new Float32Array(CW * CH),
  };
}

const baseCache = new Map();
/** approximate a material's albedo: bright maps carry colour, dark ones are detail */
const srgbTmp = { r: 0, g: 0, b: 0 };
function baseOf(mat) {
  if (baseCache.has(mat.uuid)) return baseCache.get(mat.uuid);
  // three stores material colours in linear space; bring them back to sRGB so
  // the albedo we shade is the colour the artist actually picked
  if (mat.color && mat.color.isColor) mat.color.getRGB(srgbTmp, THREE.SRGBColorSpace);
  const c = mat.color && mat.color.isColor ? srgbTmp : { r: 0.7, g: 0.7, b: 0.7 };
  let r = c.r, g = c.g, b = c.b;
  const img = mat.map && mat.map.image;
  if (img && img.width) {
    try {
      const d = img.getContext("2d").getImageData(0, 0, img.width, img.height).data;
      let sr = 0, sg = 0, sb = 0, n = 0;
      const step = Math.max(1, Math.floor((img.width * img.height) / 4096)) * 4;
      for (let i = 0; i < d.length; i += step) { sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; n++; }
      const ar = sr / n / 255, ag = sg / n / 255, ab = sb / n / 255;
      const lum = 0.2126 * ar + 0.7152 * ag + 0.0722 * ab;
      if (lum > 0.35) { r *= ar; g *= ag; b *= ab; }
    } catch { /* ignore */ }
  }
  const metal = mat.metalness ?? 0;
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  if (metal > 0.5) {
    if (chroma < 0.05 && Math.max(r, g, b) > 0.5) {
      const t = Math.min(1, (metal - 0.5) * 1.6);
      r = r * (1 - t) + 0.46 * t; g = g * (1 - t) + 0.49 * t; b = b * (1 - t) + 0.55 * t;
    } else { r *= 0.82; g *= 0.82; b *= 0.82; }
  }
  const out = { r, g, b, metal };
  baseCache.set(mat.uuid, out);
  return out;
}

const LIGHT_DIR = new THREE.Vector3(-0.45, 0.82, 0.35).normalize();
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();
const nrm = new THREE.Vector3(), view = new THREE.Vector3(), light = new THREE.Vector3();
const vp = new THREE.Matrix4();
const eyeV = new THREE.Vector3();

function clearCell(surf, x, y, w, h, top, bot) {
  for (let py = y; py < y + h; py++) {
    const t = (py - y) / Math.max(1, h - 1);
    const r = top[0] + (bot[0] - top[0]) * t;
    const g = top[1] + (bot[1] - top[1]) * t;
    const b = top[2] + (bot[2] - top[2]) * t;
    for (let px = x; px < x + w; px++) {
      const i = (py * surf.CW + px) * 3;
      surf.col[i] = r; surf.col[i + 1] = g; surf.col[i + 2] = b;
      surf.dep[py * surf.CW + px] = 1e6;
    }
  }
}

/** draw `roots` into a cell with an explicit camera */
function draw(surf, lx, ly, lw, lh, roots, cam, opts = {}) {
  const { sky = [[0.105, 0.118, 0.135], [0.038, 0.042, 0.052]] } = opts;
  const cx = lx * SS, cy = ly * SS, cw = lw * SS, chh = lh * SS;
  clearCell(surf, cx, cy, cw, chh, sky[0], sky[1]);

  const camObj = new THREE.PerspectiveCamera(cam.fov, cw / chh, 0.01, 400);
  camObj.position.copy(cam.eye);
  camObj.up.set(0, 1, 0);
  camObj.lookAt(cam.target);
  camObj.updateMatrixWorld();
  camObj.updateProjectionMatrix();
  vp.multiplyMatrices(camObj.projectionMatrix, camObj.matrixWorldInverse);
  eyeV.copy(cam.eye);

  for (const root of roots) {
    root.updateMatrixWorld(true);
    root.traverse((node) => {
      const mesh = node;
      if (!mesh.isMesh || !mesh.visible) return;
      const geo = mesh.geometry;
      const pos = geo.attributes.position;
      if (!pos) return;
      const idx = geo.index;
      const m = mesh.matrixWorld;
      const c = baseOf(mesh.material);
      const inst = mesh.isInstancedMesh ? mesh.count : 1;
      const n = idx ? idx.count : pos.count;
      for (let k = 0; k < inst; k++) {
        if (mesh.isInstancedMesh) {
          mesh.getMatrixAt(k, vp2);
          vp2.premultiply(m);
        } else vp2.copy(m);
        for (let i = 0; i < n; i += 3) {
          const ia = idx ? idx.getX(i) : i;
          const ib = idx ? idx.getX(i + 1) : i + 1;
          const ic = idx ? idx.getX(i + 2) : i + 2;
          tmpA.fromBufferAttribute(pos, ia).applyMatrix4(vp2);
          tmpB.fromBufferAttribute(pos, ib).applyMatrix4(vp2);
          tmpC.fromBufferAttribute(pos, ic).applyMatrix4(vp2);
          tri(surf, cx, cy, cw, chh, tmpA, tmpB, tmpC, c);
        }
      }
    });
  }
}

const vp2 = new THREE.Matrix4();

function tri(surf, cx, cy, cw, chh, A, B, C, mat) {
  const p = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const v = new THREE.Vector3();
  const pts = [A, B, C];
  for (let k = 0; k < 3; k++) {
    v.copy(pts[k]).applyMatrix4(vp);
    if (v.z > 1 || v.z < -1) return;
    p[k * 3] = cx + (v.x * 0.5 + 0.5) * cw;
    p[k * 3 + 1] = cy + (0.5 - v.y * 0.5) * chh;
    p[k * 3 + 2] = v.z;
  }
  nrm.copy(B).sub(A).cross(new THREE.Vector3().copy(C).sub(A)).normalize();
  const centroid = new THREE.Vector3().addVectors(A, B).add(C).multiplyScalar(1 / 3);
  view.copy(eyeV).sub(centroid).normalize();
  if (nrm.dot(view) < 0) nrm.negate();
  const key = Math.max(0, nrm.dot(light.copy(view).multiplyScalar(0.62).add(LIGHT_DIR.clone().multiplyScalar(0.38)).normalize()));
  const rim = Math.pow(1 - Math.min(1, Math.max(0, nrm.dot(view))), 4);
  let shade = 0.2 + 0.72 * key;
  shade += mat.metal * 0.3 * Math.pow(Math.max(0, nrm.dot(light)), 6);
  const rr = Math.min(1, mat.r * shade + rim * 0.2);
  const gg = Math.min(1, mat.g * shade + rim * 0.22);
  const bb = Math.min(1, mat.b * shade + rim * 0.26);

  const x0 = p[0], y0 = p[1], z0 = p[2];
  const x1 = p[3], y1 = p[4], z1 = p[5];
  const x2 = p[6], y2 = p[7], z2 = p[8];
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(area) < 1e-9) return;
  const minX = Math.max(cx, Math.floor(Math.min(x0, x1, x2)));
  const maxX = Math.min(cx + cw - 1, Math.ceil(Math.max(x0, x1, x2)));
  const minY = Math.max(cy, Math.floor(Math.min(y0, y1, y2)));
  const maxY = Math.min(cy + chh - 1, Math.ceil(Math.max(y0, y1, y2)));
  if (minX > maxX || minY > maxY) return;
  const inv = 1 / area;
  for (let py = minY; py <= maxY; py++) {
    const sy = py + 0.5;
    for (let px = minX; px <= maxX; px++) {
      const sx = px + 0.5;
      const w0 = ((x1 - sx) * (y2 - sy) - (x2 - sx) * (y1 - sy)) * inv;
      if (w0 < 0) continue;
      const w1 = ((x2 - sx) * (y0 - sy) - (x0 - sx) * (y2 - sy)) * inv;
      if (w1 < 0) continue;
      const w2 = 1 - w0 - w1;
      if (w2 < 0) continue;
      const z = w0 * z0 + w1 * z1 + w2 * z2;
      const di = py * surf.CW + px;
      if (z >= surf.dep[di]) continue;
      surf.dep[di] = z;
      const ci = di * 3;
      surf.col[ci] = rr; surf.col[ci + 1] = gg; surf.col[ci + 2] = bb;
    }
  }
}

function cameraFor(box, dir, opts = {}) {
  const { fit = 1.05, fov = 22, aspect = 1, targetOffset = null } = opts;
  const center = box.getCenter(new THREE.Vector3());
  if (targetOffset) center.add(targetOffset);
  const size = box.getSize(new THREE.Vector3());
  const half = Math.max(size.x, size.y, size.z) * 0.5;
  const vfov = (fov * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
  const d = Math.max(half / Math.tan(hfov / 2), half / Math.tan(vfov / 2)) * fit;
  return { eye: center.clone().add(dir.clone().normalize().multiplyScalar(d)), target: center, fov };
}

function toPng(surf, path, labels) {
  const raw = createCanvas(surf.CW, surf.CH);
  const ctx = raw.getContext("2d");
  const image = ctx.createImageData(surf.CW, surf.CH);
  const tm = (x) => Math.round(Math.pow(Math.min(1, x / (1 + x)), 1 / 2.2) * 255);
  for (let i = 0, n = surf.CW * surf.CH; i < n; i++) {
    image.data[i * 4] = tm(surf.col[i * 3] * 1.15);
    image.data[i * 4 + 1] = tm(surf.col[i * 3 + 1] * 1.15);
    image.data[i * 4 + 2] = tm(surf.col[i * 3 + 2] * 1.15);
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);

  const out = createCanvas(surf.w, surf.h);
  const octx = out.getContext("2d");
  octx.imageSmoothingEnabled = true;
  octx.drawImage(raw, 0, 0, surf.w, surf.h);
  for (const l of labels) {
    octx.font = l.font ?? "600 13px sans-serif";
    octx.fillStyle = l.color ?? "rgba(235,240,245,0.92)";
    octx.fillText(l.text, l.x, l.y);
  }
  return writeFile(path, out.toBuffer("image/png")).then(() => console.log("wrote", path));
}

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

/* ================================================================= characters */
{
  const W = 1600, H = 1024;
  const surf = makeSurface(W, H);
  const PAD = 12;
  const cols = 4;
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
    [
      ["front", IDLE],
      ["side", IDLE_WALK],
      ["back", IDLE],
    ].forEach(([name, state], ci) => {
      const root = posedSoldier(row.color, row.weapon, state, row.variant).group;
      const box = new THREE.Box3().setFromObject(root);
      const cam = cameraFor(box, views[name], { fit: 1.02, aspect: cw / rowH, fov: 20 });
      draw(surf, PAD + ci * (cw + PAD), y, cw, rowH, [root], cam);
      labels.push({ text: name.toUpperCase(), x: PAD + ci * (cw + PAD) + 8, y: y + rowH - 10, font: "600 12px sans-serif" });
    });
    // close-up bust
    const root = posedSoldier(row.color, row.weapon, IDLE, row.variant).group;
    const box = new THREE.Box3().setFromObject(root);
    const cam = cameraFor(box, new THREE.Vector3(-0.3, 0.05, -0.95), {
      fit: 0.44, aspect: cw / rowH, fov: 20, targetOffset: new THREE.Vector3(0, 0.52, 0),
    });
    draw(surf, PAD + 3 * (cw + PAD), y, cw, rowH, [root], cam);
    labels.push({ text: "CLOSE-UP", x: PAD + 3 * (cw + PAD) + 8, y: y + rowH - 10, font: "600 12px sans-serif" });
  });

  labels.push({
    text: "software render of the shipped meshes \u2014 flat material albedo, no engine textures / lighting / shadows",
    x: PAD + 4, y: H - 6, font: "600 11px sans-serif", color: "rgba(150,160,175,0.95)",
  });
  await toPng(surf, new URL("../docs/characters.png", import.meta.url).pathname, labels);
}

/* ================================================================= in-map */
{
  const W = 1600, H = 900;
  const surf = makeSurface(W, H);
  const scene = new THREE.Scene();
  buildMap(scene, "high");

  const actors = [
    { color: 0x2563eb, variant: "mp", weapon: "m4a1", x: -1.35, z: 0.15, yaw: 0.42, state: IDLE },
    { color: 0xea580c, variant: "mp", weapon: "ak47", x: 0.85, z: 0.95, yaw: -0.2, state: IDLE_WALK },
    { color: 0x7f1d1d, variant: "infinite", weapon: "ak47", x: 2.75, z: 1.7, yaw: 0.12, state: IDLE },
  ];
  for (const a of actors) {
    const g = posedSoldier(a.color, a.weapon, a.state, a.variant).group;
    g.position.set(a.x, 0, a.z);
    g.rotation.y = a.yaw;
    scene.add(g);
  }
  scene.updateMatrixWorld(true);

  /* pick a camera that (a) is not inside map geometry and (b) has a clear line
     to all three characters — a real gameplay-distance shot instead of a guess */
  const segHitsBox = (ax, az, bx, bz) => {
    for (const box of BOXES) {
      const x0 = box.x - box.w / 2, x1 = box.x + box.w / 2;
      const z0 = box.z - box.d / 2, z1 = box.z + box.d / 2;
      const dx = bx - ax, dz = bz - az;
      let t0 = 0, t1 = 1;
      for (const [p0, p1, o, dv] of [[x0, x1, ax, dx], [z0, z1, az, dz]]) {
        if (Math.abs(dv) < 1e-6) { if (o < p0 || o > p1) { t0 = 2; break; } continue; }
        let ta = (p0 - o) / dv, tb = (p1 - o) / dv;
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 > t1) break;
      }
      if (t0 <= t1) return true;
    }
    return false;
  };
  const insideBox = (x, z, pad = 0.35) =>
    BOXES.some((b) => b.h > 1.4 && x > b.x - b.w / 2 - pad && x < b.x + b.w / 2 + pad &&
      z > b.z - b.d / 2 - pad && z < b.z + b.d / 2 + pad);

  let eye = null;
  let target = new THREE.Vector3(0.4, 1.05, 1.6);
  outer:
  for (let r = 4.4; r <= 8.4; r += 0.7) {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 12) {
      const ex = target.x + Math.cos(a) * r, ez = target.z + Math.sin(a) * r;
      if (insideBox(ex, ez)) continue;
      if (actors.some((p) => segHitsBox(ex, ez, p.x, p.z))) continue;
      eye = new THREE.Vector3(ex, 1.62, ez);
      break outer;
    }
  }
  if (!eye) eye = new THREE.Vector3(target.x, 1.62, target.z + 6);
  const cam = { eye, target, fov: 40 };
  draw(surf, 0, 0, W, H, [scene], cam, { sky: [[0.28, 0.36, 0.46], [0.16, 0.15, 0.13]] });

  await toPng(surf, new URL("../docs/characters-ingame.png", import.meta.url).pathname, [
    { text: "same three characters inside the real map geometry (buildMap, ultra detail) \u2014 offline clay render", x: 16, y: H - 16, font: "600 12px sans-serif", color: "rgba(255,255,255,0.85)" },
  ]);
}

/* ================================================================= detail */
{
  const W = 1600, H = 460;
  const surf = makeSurface(W, H);
  const PAD = 12;
  const cols = 4;
  const cw = Math.floor((W - PAD * (cols + 1)) / cols);
  const chh = H - PAD * 2;
  const labels = [];
  /* explicit eye/target pairs: deterministic framing, no fit heuristics */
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
    draw(surf, x, PAD, cw, chh, [s.group], { eye, target, fov: 34 });
    labels.push({ text: c.tag, x: x + 8, y: PAD + 18, font: "600 13px sans-serif" });
  });
  labels.push({
    text: "close-ups of the shipped geometry \u2014 offline render, no engine lighting",
    x: PAD + 4, y: H - 4, font: "600 11px sans-serif", color: "rgba(150,160,175,0.95)",
  });
  await toPng(surf, new URL("../docs/characters-detail.png", import.meta.url).pathname, labels);
}

/* ================================================================= weapons */
{
  const W = 1600, H = 1024;
  const surf = makeSurface(W, H);
  const ids = Object.keys(WEAPONS);
  const wPad = 10;
  const wCols = 5;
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
    draw(surf, x, y, wW, wH, [g], cam);
    labels.push({ text: id, x: x + 8, y: y + 16, font: "600 13px sans-serif" });
  });
  labels.push({
    text: "software geometry render of the shipped meshes \u2014 flat material colour, no engine textures / lighting",
    x: 12, y: H - 6, font: "600 11px sans-serif", color: "rgba(150,160,175,0.95)",
  });
  await toPng(surf, new URL("../docs/assets-preview.png", import.meta.url).pathname, labels);
}
