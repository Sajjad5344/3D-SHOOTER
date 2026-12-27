/**
 * Environment decal / signage atlas generator.
 *
 * The world is full of *painted* information — recruitment posters, stencilled
 * crates, hazard plates, wayfinding, spray tags, ragged banners, climbing
 * vines — and none of that belongs in geometry. This script draws those as
 * real RGBA PNG files into `src/assets/env/`; the game loads them through
 * `src/game/envAssets.ts` (`import.meta.glob`), so they are bundled by Vite and
 * inlined by the single-file build.
 *
 *   node tools/gen-env-png.mjs
 *
 * Everything is seeded, so re-running produces byte-identical assets.
 */
import { createCanvas } from "@napi-rs/canvas";
import { mkdir, writeFile } from "node:fs/promises";

const OUT = new URL("../src/assets/env/", import.meta.url);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w, h) {
  const c = createCanvas(w, h);
  return [c, c.getContext("2d")];
}

/** fine grain + splotches, keeps flat vector art from looking like clip art */
function grunge(g, w, h, r, { dots = 2600, alpha = 0.1, blotch = 26 } = {}) {
  for (let i = 0; i < dots; i++) {
    const x = r() * w;
    const y = r() * h;
    const s = 0.4 + r() * 1.8;
    g.fillStyle = `rgba(${r() > 0.5 ? 20 : 240},${r() > 0.4 ? 18 : 235},${r() > 0.6 ? 14 : 225},${(r() * alpha).toFixed(3)})`;
    g.fillRect(x, y, s, s);
  }
  for (let i = 0; i < blotch; i++) {
    const x = r() * w;
    const y = r() * h;
    const rad = 6 + r() * 30;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    const dark = r() > 0.5;
    grd.addColorStop(0, `rgba(${dark ? 40 : 250},${dark ? 34 : 244},${dark ? 24 : 226},${0.05 + r() * 0.09})`);
    grd.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grd;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  }
}

/** irregular torn/eroded edge: erase bites out of the alpha channel */
function biteEdges(g, w, h, r, depth = 6, density = 0.5) {
  g.save();
  g.globalCompositeOperation = "destination-out";
  const steps = Math.ceil((w + h) / 6);
  for (let i = 0; i < steps; i++) {
    if (r() > density) continue;
    const t = i / steps;
    const per = t * (w + h) * 2;
    let x, y, nx, ny;
    if (per < w) { x = per; y = 0; nx = 0; ny = 1; }
    else if (per < w + h) { x = w; y = per - w; nx = -1; ny = 0; }
    else if (per < 2 * w + h) { x = w - (per - w - h); y = h; nx = 0; ny = -1; }
    else { x = 0; y = h - (per - 2 * w - h); nx = 1; ny = 0; }
    const d = r() * depth;
    g.beginPath();
    g.arc(x + nx * d * 0.4, y + ny * d * 0.4, 2 + r() * 5, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/** a line of "text" as ragged bars — readable as print at 3 m, not fake letters */
function textBar(g, x, y, w, h, r, color) {
  g.fillStyle = color;
  let cx = x;
  while (cx < x + w) {
    const wordW = 8 + r() * 26;
    const gap = 4 + r() * 5;
    g.fillRect(cx, y, Math.min(wordW, x + w - cx), h);
    cx += wordW + gap;
  }
}

/* ------------------------------------------------------------------ posters */
function poster(seed, { title = 0xd8452f, ink = 0x24211c, paper = 0xe8dfc9, emblem = "sun" } = {}) {
  const W = 384, H = 512;
  const [c, g] = canvas(W, H);
  const r = rng(seed);

  const base = g.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, "#f0e7d2");
  base.addColorStop(0.55, "#e3d8bf");
  base.addColorStop(1, "#cfc3a7");
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);

  // printed margin
  g.strokeStyle = "rgba(40,36,30,0.5)";
  g.lineWidth = 3;
  g.strokeRect(18, 18, W - 36, H - 36);

  // header band
  g.fillStyle = `#${title.toString(16).padStart(6, "0")}`;
  g.fillRect(18, 18, W - 36, 74);
  textBar(g, 34, 40, W - 96, 12, r, "rgba(245,238,224,0.92)");
  textBar(g, 34, 62, W - 150, 16, r, "rgba(245,238,224,0.98)");

  // emblem
  const cx = W / 2, cy = 232;
  g.save();
  g.translate(cx, cy);
  if (emblem === "sun") {
    g.fillStyle = `#${ink.toString(16).padStart(6, "0")}`;
    for (let i = 0; i < 12; i++) {
      g.save();
      g.rotate((i / 12) * Math.PI * 2);
      g.beginPath();
      g.moveTo(0, -46);
      g.lineTo(9, -74);
      g.lineTo(-9, -74);
      g.closePath();
      g.fill();
      g.restore();
    }
    g.beginPath();
    g.arc(0, 0, 44, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#e8dfc9";
    g.beginPath();
    g.arc(0, 0, 30, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = `#${title.toString(16).padStart(6, "0")}`;
    g.beginPath();
    g.arc(0, 9, 21, Math.PI, Math.PI * 2);
    g.fill();
    g.fillRect(-21, 9, 42, 7);
  } else {
    g.fillStyle = `#${ink.toString(16).padStart(6, "0")}`;
    g.beginPath();
    g.moveTo(0, -52);
    g.lineTo(38, -20);
    g.lineTo(24, 34);
    g.lineTo(0, 52);
    g.lineTo(-24, 34);
    g.lineTo(-38, -20);
    g.closePath();
    g.fill();
    g.fillStyle = "#e8dfc9";
    g.fillRect(-7, -26, 14, 40);
    g.fillRect(-7, 22, 14, 12);
  }
  g.restore();

  // body copy
  for (let i = 0; i < 7; i++) {
    textBar(g, 40, 330 + i * 17, W - 80 - (i % 3) * 26, 6, r, "rgba(42,38,32,0.72)");
  }
  g.fillStyle = `#${title.toString(16).padStart(6, "0")}`;
  g.fillRect(40, 452, 150, 26);
  textBar(g, 48, 460, 130, 9, r, "rgba(245,238,224,0.95)");

  grunge(g, W, H, r, { dots: 2200, alpha: 0.14, blotch: 22 });
  // sellotape corners
  g.fillStyle = "rgba(226,220,196,0.5)";
  for (const [x, y, a] of [[10, 8, -0.6], [W - 62, H - 30, 0.5]]) {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.fillRect(0, 0, 58, 20);
    g.restore();
  }
  biteEdges(g, W, H, r, 7, 0.55);
  return c;
}

/* -------------------------------------------------------------------- signs */
function roundRectPath(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

function sign(seed, kind = "hazard") {
  const W = 512, H = 256;
  const [c, g] = canvas(W, H);
  const r = rng(seed);
  const PAD = 12;
  const pw = W - PAD * 2, ph = H - PAD * 2;

  // plate body (the rest of the canvas stays transparent)
  roundRectPath(g, PAD, PAD, pw, ph, 16);
  g.fillStyle = kind === "hazard" ? "#e3bb2f" : "#c6c0af";
  g.fill();

  g.save();
  roundRectPath(g, PAD, PAD, pw, ph, 16);
  g.clip();

  if (kind === "hazard") {
    // hazard chevrons banded along the top and bottom edges only
    for (const bandY of [PAD, PAD + ph - 40]) {
      g.save();
      g.beginPath();
      g.rect(PAD, bandY, pw, 40);
      g.clip();
      g.fillStyle = "#1d1b17";
      for (let i = -H; i < W + H; i += 56) {
        g.beginPath();
        g.moveTo(i, bandY);
        g.lineTo(i + 28, bandY);
        g.lineTo(i + 28 + 40, bandY + 40);
        g.lineTo(i + 40, bandY + 40);
        g.closePath();
        g.fill();
      }
      g.restore();
    }
    // warning triangle
    g.save();
    g.translate(W / 2 - 148, H / 2 + 4);
    g.beginPath();
    g.moveTo(0, -46);
    g.lineTo(48, 40);
    g.lineTo(-48, 40);
    g.closePath();
    g.fillStyle = "#1d1b17";
    g.fill();
    g.fillStyle = "#e3bb2f";
    g.fillRect(-6, -22, 12, 38);
    g.fillRect(-6, 24, 12, 13);
    g.restore();
    textBar(g, W / 2 - 62, H / 2 - 20, 190, 22, r, "rgba(29,27,23,0.95)");
    textBar(g, W / 2 - 62, H / 2 + 14, 148, 13, r, "rgba(29,27,23,0.8)");
  } else {
    // wayfinding plate: arrow + destination lines, bolted to the wall
    g.strokeStyle = "rgba(40,38,32,0.65)";
    g.lineWidth = 5;
    roundRectPath(g, PAD + 12, PAD + 12, pw - 24, ph - 24, 10);
    g.stroke();
    g.save();
    g.translate(148, H / 2);
    g.fillStyle = "#2f4a6d";
    g.beginPath();
    g.moveTo(-86, -18);
    g.lineTo(26, -18);
    g.lineTo(26, -46);
    g.lineTo(90, 0);
    g.lineTo(26, 46);
    g.lineTo(26, 18);
    g.lineTo(-86, 18);
    g.closePath();
    g.fill();
    g.restore();
    for (let i = 0; i < 3; i++) textBar(g, 268, 78 + i * 42, 180 - i * 26, 18, r, "rgba(38,42,46,0.85)");
  }

  // wear inside the plate only; the outside stays fully transparent
  const grd = g.createLinearGradient(0, PAD, 0, PAD + ph);
  grd.addColorStop(0, "rgba(255,250,235,0.16)");
  grd.addColorStop(0.5, "rgba(0,0,0,0)");
  grd.addColorStop(1, "rgba(0,0,0,0.22)");
  g.fillStyle = grd;
  g.fillRect(PAD, PAD, pw, ph);
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(${r() > 0.5 ? 60 : 240},${r() > 0.5 ? 54 : 235},${r() > 0.5 ? 40 : 220},${0.04 + r() * 0.12})`;
    const x = PAD + r() * pw;
    const y = PAD + r() * ph;
    g.fillRect(x, y, 1 + r() * 6, 1 + r() * 4);
  }
  // scratches and chipped corners
  g.strokeStyle = "rgba(250,246,232,0.28)";
  g.lineWidth = 1.4;
  for (let i = 0; i < 16; i++) {
    const x = PAD + r() * pw;
    const y = PAD + r() * ph;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (r() - 0.5) * 60, y + (r() - 0.5) * 20);
    g.stroke();
  }
  g.restore();

  // plate outline + bolts
  roundRectPath(g, PAD, PAD, pw, ph, 16);
  g.strokeStyle = "rgba(28,26,22,0.55)";
  g.lineWidth = 3;
  g.stroke();
  g.fillStyle = "rgba(52,50,44,0.8)";
  for (const [x, y] of [[PAD + 18, PAD + 18], [W - PAD - 18, PAD + 18], [PAD + 18, H - PAD - 18], [W - PAD - 18, H - PAD - 18]]) {
    g.beginPath();
    g.arc(x, y, 6, 0, Math.PI * 2);
    g.fill();
  }

  // erode only the plate silhouette
  g.save();
  roundRectPath(g, PAD, PAD, pw, ph, 16);
  g.clip();
  biteEdges(g, W, H, r, 6, 0.5);
  g.restore();
  return c;
}

/* ----------------------------------------------------------------- graffiti */
function graffiti(seed, colors) {
  const W = 512, H = 256;
  const [c, g] = canvas(W, H);
  const r = rng(seed);
  g.lineJoin = "round";
  g.lineCap = "round";

  const stroke = (pts, w, color) => {
    g.strokeStyle = color;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      g.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    g.stroke();
  };

  // three overlapping "letters" made of sweeping strokes, plus a halo outline
  for (let layer = 0; layer < 2; layer++) {
    for (let i = 0; i < 4; i++) {
      const x0 = 40 + i * 118;
      const y0 = 120 + (r() - 0.5) * 40;
      const pts = [
        [x0, y0 + 46],
        [x0 + 18, y0 - 48],
        [x0 + 54, y0 - 10],
        [x0 + 76, y0 + 40],
        [x0 + 96, y0 - 30],
      ];
      stroke(pts, layer === 0 ? 34 : 20, layer === 0 ? "rgba(18,18,20,0.9)" : colors[i % colors.length]);
    }
  }
  // underline sweep + drips + overspray
  stroke([[30, 208], [200, 196], [380, 214], [488, 198]], 12, colors[0]);
  for (let i = 0; i < 16; i++) {
    const x = 40 + r() * 430;
    const y = 150 + r() * 70;
    g.fillStyle = `rgba(24,24,26,${0.25 + r() * 0.4})`;
    g.fillRect(x, y, 3 + r() * 3, 12 + r() * 54);
  }
  for (let i = 0; i < 220; i++) {
    const x = 20 + r() * 470;
    const y = 40 + r() * 190;
    g.fillStyle = `rgba(${colors[0]},${0.04 + r() * 0.1})`;
    g.beginPath();
    g.arc(x, y, 1 + r() * 5, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

/* ------------------------------------------------------- stencils / stripes */
function crateStencil(seed) {
  const S = 256;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  g.fillStyle = "rgba(232,226,206,0.9)";
  // two up arrows
  for (const cx of [64, 192]) {
    g.save();
    g.translate(cx, 74);
    g.beginPath();
    g.moveTo(0, -34);
    g.lineTo(26, 0);
    g.lineTo(10, 0);
    g.lineTo(10, 34);
    g.lineTo(-10, 34);
    g.lineTo(-10, 0);
    g.lineTo(-26, 0);
    g.closePath();
    g.fill();
    g.restore();
  }
  for (let i = 0; i < 3; i++) textBar(g, 34, 140 + i * 26, 188 - i * 34, 13, r, "rgba(232,226,206,0.88)");
  g.strokeStyle = "rgba(232,226,206,0.7)";
  g.lineWidth = 4;
  g.strokeRect(14, 14, S - 28, S - 28);
  // worn stencil
  g.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(0,0,0,${0.15 + r() * 0.5})`;
    g.fillRect(r() * S, r() * S, 1 + r() * 3, 1 + r() * 3);
  }
  g.globalCompositeOperation = "source-over";
  return c;
}

function hazardStripes(seed) {
  const S = 256;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  g.fillStyle = "#d9b32c";
  g.fillRect(0, 0, S, S);
  g.fillStyle = "#23211c";
  const period = 64;
  for (let i = -S; i < S * 2; i += period) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + period / 2, 0);
    g.lineTo(i + period / 2 + S, S);
    g.lineTo(i + S, S);
    g.closePath();
    g.fill();
  }
  grunge(g, S, S, r, { dots: 2600, alpha: 0.22, blotch: 22 });
  // chipped paint: transparent holes show the plate underneath
  g.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 120; i++) {
    g.fillStyle = `rgba(0,0,0,${0.2 + r() * 0.7})`;
    g.beginPath();
    g.arc(r() * S, r() * S, 1 + r() * 4, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = "source-over";
  return c;
}

/* ------------------------------------------------------------------ banner */
function banner(seed) {
  const W = 256, H = 512;
  const [c, g] = canvas(W, H);
  const r = rng(seed);
  const base = g.createLinearGradient(0, 0, W, H);
  base.addColorStop(0, "#7d2a26");
  base.addColorStop(0.5, "#96332c");
  base.addColorStop(1, "#6d2421");
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  // fold shading
  for (let i = 0; i < 7; i++) {
    const x = 10 + i * 36;
    const grd = g.createLinearGradient(x, 0, x + 36, 0);
    grd.addColorStop(0, "rgba(0,0,0,0.18)");
    grd.addColorStop(0.5, "rgba(255,240,220,0.06)");
    grd.addColorStop(1, "rgba(0,0,0,0.2)");
    g.fillStyle = grd;
    g.fillRect(x, 0, 36, H);
  }
  // emblem
  g.save();
  g.translate(W / 2, 190);
  g.fillStyle = "#e6dcc2";
  g.beginPath();
  g.arc(0, 0, 58, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#7d2a26";
  for (let i = 0; i < 8; i++) {
    g.save();
    g.rotate((i / 8) * Math.PI * 2);
    g.beginPath();
    g.moveTo(0, -20);
    g.lineTo(14, -50);
    g.lineTo(-14, -50);
    g.closePath();
    g.fill();
    g.restore();
  }
  g.beginPath();
  g.arc(0, 0, 22, 0, Math.PI * 2);
  g.fill();
  g.restore();
  for (let i = 0; i < 5; i++) textBar(g, 40, 300 + i * 26, W - 80, 12, r, "rgba(232,220,194,0.8)");
  grunge(g, W, H, r, { dots: 1600, alpha: 0.16, blotch: 18 });
  // ragged bottom + fringe
  g.globalCompositeOperation = "destination-out";
  for (let x = 0; x < W; x += 4) {
    const d = 6 + r() * 44;
    g.beginPath();
    g.arc(x, H, d, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 26; i++) {
    g.fillRect(r() * W, H - 70 - r() * 40, 1.5, 60 + r() * 50);
  }
  g.globalCompositeOperation = "source-over";
  return c;
}

/* -------------------------------------------------------------------- vine */
function vine(seed) {
  const S = 512;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  g.lineCap = "round";
  const leaf = (x, y, a, len, hue) => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(len * 0.5, -len * 0.36, len, 0);
    g.quadraticCurveTo(len * 0.5, len * 0.36, 0, 0);
    g.fillStyle = hue;
    g.fill();
    g.restore();
  };
  for (let s = 0; s < 5; s++) {
    const x0 = 60 + s * 100 + r() * 30;
    const bare = [];
    for (let y = 0; y <= S; y += 26) {
      const x = x0 + Math.sin(y * 0.016 + s) * 26 + (r() - 0.5) * 10;
      bare.push([x, y]);
    }
    g.strokeStyle = "#4a5533";
    g.lineWidth = 3 + r() * 2;
    g.beginPath();
    g.moveTo(bare[0][0], bare[0][1]);
    for (const [x, y] of bare) g.lineTo(x, y);
    g.stroke();
    for (let i = 1; i < bare.length; i++) {
      const [x, y] = bare[i];
      const side = r() > 0.5 ? 1 : -1;
      leaf(x + side * 6, y, side * (0.5 + r() * 0.5), 12 + r() * 12,
        `rgba(${58 + r() * 40 | 0},${74 + r() * 46 | 0},${36 + r() * 26 | 0},${0.85 + r() * 0.15})`);
    }
  }
  return c;
}

/* ------------------------------------------------------------------- write */
await mkdir(OUT, { recursive: true });
const files = [
  ["poster-a.png", poster(1201, { emblem: "sun" })],
  ["poster-b.png", poster(2203, { title: 0x2f4a6d, emblem: "shield" })],
  ["sign-hazard.png", sign(3301, "hazard")],
  ["sign-wayfinding.png", sign(4409, "way")],
  ["graffiti-a.png", graffiti(5507, ["#d8452f", "#e8c34a", "#3f7fa8"])],
  ["graffiti-b.png", graffiti(6607, ["#4fa07a", "#e0d7be"])],
  ["stencil-crate.png", crateStencil(7703)],
  ["hazard-stripes.png", hazardStripes(8809)],
  ["banner.png", banner(9901)],
  ["vine.png", vine(10103)],
];

let total = 0;
for (const [name, c] of files) {
  const buf = await c.toBuffer("image/png");
  total += buf.length;
  await writeFile(new URL(name, OUT), buf);
  console.log(name.padEnd(22), (buf.length / 1024).toFixed(0).padStart(5) + " KB");
}
console.log("total", (total / 1024).toFixed(0), "KB");
