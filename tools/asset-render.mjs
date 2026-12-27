/**
 * Offline geometry renderer.
 *
 * There is no WebGL/GPU in the sandbox, so this is a tiny software rasteriser:
 * it walks the real merged meshes produced by models.ts, projects them with a
 * perspective camera, z-buffers, and shades each triangle with its material
 * colour plus a head-light/rim term. Output is a PNG contact sheet.
 *
 * It is NOT an engine screenshot: no procedural maps, no PMREM, no shadows.
 * It shows the actual silhouette, part breakup and material assignment of the
 * assets, which is exactly what the model pass changed.
 */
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
const { makeSoldier, makeWeapon, HIP_Y, LEG_Y } = await import("../src/game/models");
const { soldierPose } = await import("../src/game/anim");
const { WEAPONS } = await import("../src/game/config");

/* ------------------------------------------------------------------ sheet */
const SS = 2;
const W = 1600, H = 1024;
const CW = W * SS, CH = H * SS;
const col = new Float32Array(CW * CH * 3);
const dep = new Float32Array(CW * CH);

const clear = (x, y, w, h, top, bot) => {
  for (let py = y; py < y + h; py++) {
    const t = (py - y) / Math.max(1, h - 1);
    const r = top[0] + (bot[0] - top[0]) * t;
    const g = top[1] + (bot[1] - top[1]) * t;
    const b = top[2] + (bot[2] - top[2]) * t;
    for (let px = x; px < x + w; px++) {
      const i = (py * CW + px) * 3;
      col[i] = r; col[i + 1] = g; col[i + 2] = b;
      dep[py * CW + px] = 1e6;
    }
  }
};

const baseCache = new Map();
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();
const nrm = new THREE.Vector3(), view = new THREE.Vector3(), light = new THREE.Vector3();
const vp = new THREE.Matrix4();

const LIGHT_DIR = new THREE.Vector3(-0.45, 0.82, 0.35).normalize();
const FOV = 22;

/** draw one object into a rectangular cell using a product-shot camera */
function renderCell(lx, ly, lw, lh, root, opts) {
  const { dir = new THREE.Vector3(0.6, 0.35, 0.7), fit = 1, target = null, fov = FOV } = opts || {};
  // cell is given in final-canvas pixels, the buffer is SS-times larger
  const cx = lx * SS, cy = ly * SS, cw = lw * SS, chh = lh * SS;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  if (target) center.add(target);
  const size = box.getSize(new THREE.Vector3());
  const half = Math.max(size.x, size.y, size.z) * 0.5;
  const vfov = (fov * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * (cw / chh));
  const d = Math.max(half / Math.tan(hfov / 2), half / Math.tan(vfov / 2)) * fit;
  const eye = center.clone().add(dir.clone().normalize().multiplyScalar(d));

  const cam = new THREE.PerspectiveCamera(fov, cw / chh, 0.01, 200);
  cam.position.copy(eye);
  cam.up.set(0, 1, 0);
  cam.lookAt(center);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);

  clear(cx, cy, cw, chh, [0.105, 0.118, 0.135], [0.038, 0.042, 0.052]);

    // approximate each material's albedo: average of its base-colour map (most gun
  // and fabric materials are white + texture), tinted by material.color, and a
  // steel tint for fully metallic surfaces whose colour lives in the env map
  const baseOf = (mat) => {
    if (baseCache.has(mat.uuid)) return baseCache.get(mat.uuid);
    const c = mat.color ?? { r: 0.7, g: 0.7, b: 0.7 };
    let r = c.r, g = c.g, b = c.b;
    const img = mat.map && mat.map.image;
    if (img && img.width) {
      try {
        const ctx = img.getContext("2d");
        const d = ctx.getImageData(0, 0, img.width, img.height).data;
        let sr = 0, sg = 0, sb = 0, n = 0;
        const step = Math.max(1, Math.floor((img.width * img.height) / 4096)) * 4;
        for (let i = 0; i < d.length; i += step) {
          sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; n++;
        }
        const ar = (sr / n) / 255, ag = (sg / n) / 255, ab = (sb / n) / 255;
        // dark maps are detail/roughness textures (the albedo lives in
        // material.color); only bright maps carry the albedo themselves
        const lum = 0.2126 * ar + 0.7152 * ag + 0.0722 * ab;
        if (lum > 0.35) { r *= ar; g *= ag; b *= ab; }
      } catch (e) { /* ignore */ }
    }
    const metal = mat.metalness ?? 0;
    // untinted metals (steel / aluminium) have their colour in the env map, so
    // give them a steel albedo; tinted polymers keep their hue, just a touch
    // darker the way a glossy plastic reads under a key light
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    if (metal > 0.5) {
      if (chroma < 0.05 && Math.max(r, g, b) > 0.5) {
        const t = Math.min(1, (metal - 0.5) * 1.6);
        r = r * (1 - t) + 0.46 * t; g = g * (1 - t) + 0.49 * t; b = b * (1 - t) + 0.55 * t;
      } else {
        r *= 0.82; g *= 0.82; b *= 0.82;
      }
    }
    const out = { r, g, b, metal };
    baseCache.set(mat.uuid, out);
    return out;
  };

  const tris = [];
  root.traverse((o) => {
    const mesh = o;
    if (!mesh.isMesh || !mesh.visible) return;
    const g = mesh.geometry;
    const pos = g.attributes.position;
    if (!pos) return;
    const idx = g.index;
    const m = mesh.matrixWorld;
    const c = baseOf(mesh.material);
    const metal = c.metal;
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i += 3) {
      const ia = idx ? idx.getX(i) : i;
      const ib = idx ? idx.getX(i + 1) : i + 1;
      const ic = idx ? idx.getX(i + 2) : i + 2;
      tmpA.fromBufferAttribute(pos, ia).applyMatrix4(m);
      tmpB.fromBufferAttribute(pos, ib).applyMatrix4(m);
      tmpC.fromBufferAttribute(pos, ic).applyMatrix4(m);
      tris.push([tmpA.x, tmpA.y, tmpA.z, tmpB.x, tmpB.y, tmpB.z, tmpC.x, tmpC.y, tmpC.z, c.r, c.g, c.b, metal]);
    }
  });

  const p = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const v = new THREE.Vector3();
  for (const t of tris) {
    let ok = true;
    for (let k = 0; k < 3; k++) {
      v.set(t[k * 3], t[k * 3 + 1], t[k * 3 + 2]).applyMatrix4(vp);
      if (v.z > 1 || v.z < -1) { ok = false; break; }
      p[k * 3] = cx + (v.x * 0.5 + 0.5) * cw;
      p[k * 3 + 1] = cy + (0.5 - v.y * 0.5) * chh;
      p[k * 3 + 2] = v.z;
    }
    if (!ok) continue;

    // world normal, flipped toward the camera
    tmpA.set(t[0], t[1], t[2]);
    tmpB.set(t[3], t[4], t[5]);
    tmpC.set(t[6], t[7], t[8]);
    nrm.copy(tmpB).sub(tmpA).cross(new THREE.Vector3().copy(tmpC).sub(tmpA)).normalize();
    const centroid = new THREE.Vector3().addVectors(tmpA, tmpB).add(tmpC).multiplyScalar(1 / 3);
    view.copy(eye).sub(centroid).normalize();
    if (nrm.dot(view) < 0) nrm.negate();
    const key = Math.max(0, nrm.dot(light.copy(view).multiplyScalar(0.62).add(LIGHT_DIR.clone().multiplyScalar(0.38)).normalize()));
    const rim = Math.pow(1 - Math.min(1, Math.max(0, nrm.dot(view))), 4);
    let shade = 0.20 + 0.72 * key;
    // metals pick up a stronger specular-ish shoulder
    shade += t[12] * 0.30 * Math.pow(Math.max(0, nrm.dot(light)), 6);
    const rr = Math.min(1, t[9] * shade + rim * 0.20);
    const gg = Math.min(1, t[10] * shade + rim * 0.22);
    const bb = Math.min(1, t[11] * shade + rim * 0.26);

    const x0 = p[0], y0 = p[1], z0 = p[2];
    const x1 = p[3], y1 = p[4], z1 = p[5];
    const x2 = p[6], y2 = p[7], z2 = p[8];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-9) continue;
    const minX = Math.max(cx, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(cx + cw - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(cy, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(cy + chh - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minX > maxX || minY > maxY) continue;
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
        const di = py * CW + px;
        if (z >= dep[di]) continue;
        dep[di] = z;
        const ci = di * 3;
        col[ci] = rr; col[ci + 1] = gg; col[ci + 2] = bb;
      }
    }
  }
}

/* --------------------------------------------------------------- the actor */
function posedSoldier(color, weapon, state) {
  const s = makeSoldier(color, "render", 1);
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
  return s.group;
}

const walk = {
  speed: 3.4, gait: 1.1, run: 0, crouch: 0, air: 0, t: 3.2,
  flinch: 0, recoil: 0, dead: 0, lookYaw: 0.12, lookPitch: 0.0, turn: 0.2,
};
const idle = {
  speed: 0, gait: 0.4, run: 0, crouch: 0, air: 0, t: 6.1,
  flinch: 0, recoil: 0, dead: 0, lookYaw: -0.15, lookPitch: 0.04, turn: 0,
};

/* -------------------------------------------------------------- characters */
const PAD = 14;
const charW = Math.floor((W - PAD * 4) / 3);
const charH = 400;
const charY = PAD + 18;

renderCell(PAD, charY, charW, charH, posedSoldier(0x3a5a44, "ak47", walk), {
  dir: new THREE.Vector3(-0.62, 0.18, -0.76), fit: 1.02,
});
renderCell(PAD * 2 + charW, charY, charW, charH, posedSoldier(0x3a5a44, "ak47", idle), {
  dir: new THREE.Vector3(0.46, 0.22, 0.86), fit: 1.02,
});
renderCell(PAD * 3 + charW * 2, charY, charW, charH, posedSoldier(0x7a4a2a, "m4a1", idle), {
  dir: new THREE.Vector3(-0.42, 0.06, -0.9), fit: 0.5, target: new THREE.Vector3(0, 0.5, 0),
});

/* ----------------------------------------------------------------- weapons */
const ids = Object.keys(WEAPONS);
const wPad = 10;
const wCols = 5;
const wRows = Math.ceil(ids.length / wCols);
const wTop = charY + charH + 26;
const wW = Math.floor((W - wPad * (wCols + 1)) / wCols);
const wH = Math.floor((H - wTop - wPad - 8) / wRows);

ids.forEach((id, i) => {
  const c = i % wCols, r = Math.floor(i / wCols);
  const x = wPad + c * (wW + wPad);
  const y = wTop + r * (wH + wPad);
  renderCell(x, y, wW, wH, makeWeapon(id), {
    dir: new THREE.Vector3(0.93, 0.26, 0.26), fit: 1.06, fov: 20,
  });
});

/* ------------------------------------------------------------------ output */
const raw = createCanvas(CW, CH);
const ctx = raw.getContext("2d");
const image = ctx.createImageData(CW, CH);
for (let i = 0, n = CW * CH; i < n; i++) {
  // Reinhard + gamma: keeps the near-white metals from clipping to paper
  const tm = (x) => {
    const v = x / (1 + x);
    return Math.round(Math.pow(Math.min(1, v), 1 / 2.2) * 255);
  };
  image.data[i * 4] = tm(col[i * 3] * 1.15);
  image.data[i * 4 + 1] = tm(col[i * 3 + 1] * 1.15);
  image.data[i * 4 + 2] = tm(col[i * 3 + 2] * 1.15);
  image.data[i * 4 + 3] = 255;
}
ctx.putImageData(image, 0, 0);

const out = createCanvas(W, H);
const octx = out.getContext("2d");
octx.imageSmoothingEnabled = true;
octx.drawImage(raw, 0, 0, W, H);
octx.font = "600 13px sans-serif";
octx.fillStyle = "rgba(235,240,245,0.92)";
const label = (txt, x, y) => octx.fillText(txt, x + 10, y + 16);
label("1  soldier \u00b7 walk, 3/4 front \u00b7 AK", PAD, charY);
label("2  soldier \u00b7 back \u00b7 pack / pouches / helmet", PAD * 2 + charW, charY);
label("3  bust \u00b7 head, neck, carrier, grip", PAD * 3 + charW * 2, charY);
ids.forEach((id, i) => {
  const c = i % wCols, r = Math.floor(i / wCols);
  label(id, wPad + c * (wW + wPad), wTop + r * (wH + wPad) + 2);
});
octx.font = "600 11px sans-serif";
octx.fillStyle = "rgba(150,160,175,0.95)";
octx.fillText("software geometry render of the shipped meshes \u2014 flat material colour, no engine textures / lighting", PAD, H - 6);

await (await import("node:fs/promises")).mkdir(new URL("../docs/", import.meta.url), { recursive: true });
const buf = out.toBuffer("image/png");
await (await import("node:fs/promises")).writeFile(new URL("../docs/assets-preview.png", import.meta.url), buf);
console.log("wrote docs/assets-preview.png", W + "x" + H, (buf.length / 1024).toFixed(1) + " kB");
