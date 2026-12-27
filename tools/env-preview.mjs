/**
 * Environment preview sheet.
 *
 * Renders the shipped level through the software rasteriser in `tools/raster.mjs`
 * from six fixed vantages, so successive passes can be compared like for like.
 * This is an offline render of the real map meshes (`buildMap`), not a browser
 * screenshot — the live dev preview is the in-engine check.
 *
 *   node tools/env-preview.mjs            -> docs/env-views.png
 *   ENV_OUT=env-before.png node ...        -> docs/env-before.png
 */
import { createCanvas } from "@napi-rs/canvas";
import { mkdir, writeFile } from "node:fs/promises";

const G = globalThis;
G.window = G;
G.self = G;
G.devicePixelRatio = 1;
const el = (t) => ({ tagName: t, style: {}, appendChild() {}, addEventListener() {} });
const mk = (w = 256, h = 256) => {
  const c = createCanvas(w, h);
  c.style = {};
  c.addEventListener = () => {};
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
// Node has no browser image loader, so decode the inlined PNG data URLs with
// @napi-rs/canvas and hand the textures to `src/game/envAssets.ts` through its
// preview hook.
const { loadImage, createCanvas: mkCanvas } = await import("@napi-rs/canvas");
const THREE = await import("three");
const { ENV_URLS } = await import("../src/assets/env");
const decoded = new Map();
for (const [name, url] of Object.entries(ENV_URLS)) {
  const img = await loadImage(Buffer.from(url.split(",")[1], "base64"));
  const c = mkCanvas(img.width, img.height);
  c.getContext("2d").drawImage(img, 0, 0);
  decoded.set(url, c);
}
G.__ENV_IMAGE__ = (url) => {
  const c = decoded.get(url);
  if (!c) return null;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
};
const { buildMap } = await import("../src/game/map");
const { createSurface, drawPass, buildShadow, toPng } = await import("./raster.mjs");

const CW = 820;
const CH = 470;

const scene = new THREE.Scene();
buildMap(scene, "high");
scene.updateMatrixWorld(true);

const SKY = [[0.55, 0.68, 0.86], [0.62, 0.55, 0.42]];

const CELLS = [
  { tag: "COURTYARD \u00b7 paved apron, kerb, drifts", eye: [1.2, 1.75, 13.5], target: [-0.6, 1.5, 0], fov: 58 },
  { tag: "BOUNDARY WALL \u00b7 blind arcade, pilasters, loops", eye: [6.5, 1.85, 25.2], target: [11.5, 3.1, 31.6], fov: 62 },
  { tag: "COMPOUND BUILDING \u00b7 door, stairs, roof kit", eye: [-12.5, 2.1, 18.0], target: [-22, 2.9, 11], fov: 58 },
  { tag: "PLAZA EDGE \u00b7 crates, stencils, ground detail", eye: [11.5, 1.95, 5.5], target: [1.5, 1.05, -0.5], fov: 62 },
  { tag: "OUTSIDE THE WALL \u00b7 town skyline, haze", eye: [40, 13, 40], target: [6, 3.5, 6], fov: 60 },
  { tag: "AERIAL \u00b7 whole arena", eye: [0.5, 40, 34], target: [0, 0, -1], fov: 62 },
];

const DETAIL_CELLS = [
  { tag: "ARCADE BAY \u00b7 arch ring, recess, loop", eye: [9.0, 2.9, 28.0], target: [14.0, 3.6, 31.7], fov: 50 },
  { tag: "DOORWAY \u00b7 arch, keystone, steps, banner", eye: [-14.8, 1.85, 16.2], target: [-21.6, 2.2, 11.3], fov: 46 },
  { tag: "CRATE STENCIL \u00b7 paving joints, kerb", eye: [5.4, 1.5, 6.2], target: [1.2, 0.9, 1.6], fov: 52 },
  { tag: "ROOF LINE \u00b7 merlons, cables, skyline", eye: [2.0, 9.5, 24.0], target: [10.0, 7.0, 31.0], fov: 60 },
];
const COMPARE_CELLS = [
  { tag: "SAME VANTAGE \u00b7 environment only", eye: [0.55, 1.72, 9.9], target: [0.7, 1.05, 3.85], fov: 44 },
];
const MODE = process.env.ENV_SHEET ?? "views";
const SHEET = MODE === "detail" ? DETAIL_CELLS : MODE === "compare" ? COMPARE_CELLS : CELLS;
const OUT = process.env.ENV_OUT ?? (MODE === "detail" ? "env-details.png" : MODE === "compare" ? "env-after.png" : "env-views.png");
const cols = MODE === "views" ? 3 : 2;
const SURF_W = MODE === "compare" ? CW : cols * CW;
const SURF_H = MODE === "compare" ? CH + 8 : CH * 2 + 8;
const surf = createSurface(SURF_W, SURF_H);
const labels = [];
const dir = new THREE.Vector3(-0.42, 0.8, 0.35).normalize();

SHEET.forEach((cell, i) => {
  const cx = (i % cols) * CW;
  const cy = Math.floor(i / cols) * CH;
  const eye = new THREE.Vector3(...cell.eye);
  const target = new THREE.Vector3(...cell.target);
  const forward = target.clone().sub(eye).normalize();
  const center = eye.clone().addScaledVector(forward, Math.min(26, eye.distanceTo(target) * 1.2));
  const shadow = buildShadow([scene], {
    center,
    radius: i === 5 ? 40 : MODE === 'compare' ? 14 : 20,
    res: 1100,
    dir,
    far: 120,
  });
  const t0 = performance.now();
  drawPass(surf, { x: cx, y: cy, w: CW, h: CH }, [scene], { eye, target, fov: cell.fov }, { clear: true, sky: SKY, shadow });
  labels.push({ text: cell.tag, x: cx + 12, y: cy + 22, font: "600 15px sans-serif" });
  console.log(`cell ${i} ${(performance.now() - t0).toFixed(0)} ms`);
});

labels.push({
  text: "offline render of the shipped level meshes (software rasteriser, shadow map) \u2014 not a browser screenshot",
  x: 12,
  y: SURF_H - 4,
  font: "600 12px sans-serif",
  color: "rgba(180,190,205,0.95)",
});
await mkdir(new URL("../docs/", import.meta.url), { recursive: true });
await writeFile(new URL(`../docs/${OUT}`, import.meta.url), toPng(surf, "", labels));
console.log("wrote docs/" + OUT);
