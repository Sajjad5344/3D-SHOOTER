/**
 * Tiny software rasteriser shared by the offline preview tools.
 *
 * Perspective projection, z-buffer, per-pixel texture sampling from each
 * material's own base-colour map, a head-light + key-light lambert term and a
 * rim light. No GPU, no WebGL — which is the whole point: it runs inside the
 * sandbox and renders the meshes the game actually ships.
 */
import { createCanvas } from "@napi-rs/canvas";
import * as THREE from "three";

export const SS = 2;

export function createSurface(w, h) {
  const CW = w * SS, CH = h * SS;
  return { w, h, CW, CH, col: new Float32Array(CW * CH * 3), dep: new Float32Array(CW * CH), mask: new Uint8Array(CW * CH) };
}

const texCache = new Map();
const baseCache = new Map();
const srgbTmp = { r: 0, g: 0, b: 0 };

function texData(map) {
  if (!map || !map.image || !map.image.width) return null;
  if (texCache.has(map.uuid)) return texCache.get(map.uuid);
  let out = null;
  try {
    const img = map.image;
    const d = img.getContext("2d").getImageData(0, 0, img.width, img.height);
    out = { data: d.data, w: img.width, h: img.height };
  } catch { out = null; }
  texCache.set(map.uuid, out);
  return out;
}

/** albedo approximation + texture handle for one material */
/**
 * Near-plane clip in view space, then rasterise the resulting polygon.
 * Without this, any triangle with a vertex behind the camera (the 400 m ground
 * plane, big wall faces) was dropped wholesale and holes appeared in the frame.
 */
function emitTriangle(surf, cx, cy, cw, chh, info, uvs, coverage, shadow, viewMat) {
  let inside = 0;
  for (let i = 0; i < 3; i++) {
    const p = i === 0 ? vA : i === 1 ? vB : vC;
    vt.copy(p).applyMatrix4(viewMat);
    vzTmp[i] = vt.z;
    if (vt.z < -NEAR) inside++;
  }
  if (inside === 3) return triangle(surf, cx, cy, cw, chh, info, uvs, coverage, shadow);

  // Sutherland-Hodgman against z = -NEAR (camera looks down -z)
  const w = [vA, vB, vC];
  let n = 0;
  for (let i = 0; i < 3; i++) {
    const a = i, b = (i + 1) % 3;
    const da = -vzTmp[a] - NEAR, db = -vzTmp[b] - NEAR;
    if (da >= 0) {
      clipW[n].copy(w[a]);
      clipU[n * 2] = uvs ? uvs[a * 2] : 0;
      clipU[n * 2 + 1] = uvs ? uvs[a * 2 + 1] : 0;
      n++;
    }
    if ((da >= 0) !== (db >= 0) && n < 4) {
      const t = da / (da - db);
      clipW[n].copy(w[a]).lerp(w[b], t);
      clipU[n * 2] = uvs ? uvs[a * 2] + (uvs[b * 2] - uvs[a * 2]) * t : 0;
      clipU[n * 2 + 1] = uvs ? uvs[a * 2 + 1] + (uvs[b * 2 + 1] - uvs[a * 2 + 1]) * t : 0;
      n++;
    }
  }
  if (n < 3) return 0;
  nearClipped++;
  let acc = 0;
  for (let k = 1; k + 1 < n; k++) {
    vA.copy(clipW[0]); vB.copy(clipW[k]); vC.copy(clipW[k + 1]);
    const tu = uvs ? [clipU[0], clipU[1], clipU[k * 2], clipU[k * 2 + 1], clipU[(k + 1) * 2], clipU[(k + 1) * 2 + 1]] : null;
    acc += triangle(surf, cx, cy, cw, chh, info, tu, coverage, shadow);
  }
  return acc;
}

export function materialInfo(mat) {
  if (baseCache.has(mat.uuid)) return baseCache.get(mat.uuid);
  if (mat.color && mat.color.isColor) mat.color.getRGB(srgbTmp, THREE.SRGBColorSpace);
  const c = mat.color && mat.color.isColor ? srgbTmp : { r: 0.7, g: 0.7, b: 0.7 };
  let r = c.r, g = c.g, b = c.b;
  const tex = texData(mat.map);
  let useTex = false;
  if (tex) {
    // a texture is used as albedo when it is bright enough to carry colour
    let sr = 0, sg = 0, sb = 0, n = 0;
    const step = Math.max(4, Math.floor((tex.w * tex.h) / 4096) * 4);
    for (let i = 0; i < tex.data.length; i += step) { sr += tex.data[i]; sg += tex.data[i + 1]; sb += tex.data[i + 2]; n++; }
    const lum = (0.2126 * sr + 0.7152 * sg + 0.0722 * sb) / n / 255;
    // albedo maps are always sampled (they ride on top of material.color);
    // only near-black maps are treated as detail-only so they cannot blot out a mesh
    useTex = lum > 0.1;
    if (!useTex && lum > 0.03) {
      r *= 0.85 + lum * 0.4; g *= 0.85 + lum * 0.4; b *= 0.85 + lum * 0.4;
    }
  }
  const metal = mat.metalness ?? 0;
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  if (metal > 0.5) {
    if (chroma < 0.05 && Math.max(r, g, b) > 0.5) {
      const t = Math.min(1, (metal - 0.5) * 1.6);
      r = r * (1 - t) + 0.46 * t; g = g * (1 - t) + 0.49 * t; b = b * (1 - t) + 0.55 * t;
    } else { r *= 0.84; g *= 0.84; b *= 0.84; }
  }
  const info = {
    r, g, b, metal,
    tex: useTex ? tex : null,
    // alpha-tested foliage/decal cards must be cut out, not drawn as black sheets
    alpha: (mat.alphaTest ?? 0) > 0 ? tex : null,
    rough: mat.roughness ?? 0.8,
  };
  baseCache.set(mat.uuid, info);
  return info;
}

const LIGHT = new THREE.Vector3(-0.42, 0.82, 0.39).normalize();
const FILL = new THREE.Vector3(0.62, 0.2, -0.75).normalize();
const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();
const nrm = new THREE.Vector3(), viewDir = new THREE.Vector3(), ltmp = new THREE.Vector3();
const vp = new THREE.Matrix4();
const mtx = new THREE.Matrix4();
const eyeV = new THREE.Vector3();
const proj = [0, 0, 0, 0, 0, 0];
const shTmp = new THREE.Vector3();
const NEAR = 0.05;
const clipW = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const clipU = [0, 0, 0, 0, 0, 0, 0, 0];
const vzTmp = [0, 0, 0];
const vt = new THREE.Vector3();
let nearClipped = 0;

/** orthographic depth map from a directional light */
export function buildShadow(roots, opts = {}) {
  const { center, radius = 2, res = 1024, dir = LIGHT, far = null } = opts;
  const cam = new THREE.OrthographicCamera(-radius, radius, radius, -radius, 0.01, (far ?? radius * 6));
  const eye = center.clone().add(dir.clone().normalize().multiplyScalar(radius * 2.5));
  cam.position.copy(eye);
  cam.up.set(0, 1, 0);
  cam.lookAt(center);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  const mvp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  const buf = new Float32Array(res * res).fill(1);

  const p = [0, 0, 0, 0, 0, 0];
  const tmp = new THREE.Vector3();
  for (const root of roots) {
    root.updateMatrixWorld(true);
    root.traverse((node) => {
      const mesh = node;
      if (!mesh.isMesh || !mesh.visible) return;
      const geo = mesh.geometry;
      const pos = geo.attributes.position;
      if (!pos) return;
      const idx = geo.index;
      const inst = mesh.isInstancedMesh ? mesh.count : 1;
      for (let k = 0; k < inst; k++) {
        if (mesh.isInstancedMesh) { mesh.getMatrixAt(k, mtx); mtx.premultiply(mesh.matrixWorld); }
        else mtx.copy(mesh.matrixWorld);
        const n = idx ? idx.count : pos.count;
        for (let i = 0; i < n; i += 3) {
          const ia = idx ? idx.getX(i) : i;
          const ib = idx ? idx.getX(i + 1) : i + 1;
          const ic = idx ? idx.getX(i + 2) : i + 2;
          let ok = true, j = 0;
          for (const vi of [ia, ib, ic]) {
            tmp.fromBufferAttribute(pos, vi).applyMatrix4(mtx).applyMatrix4(mvp);
            if (tmp.z > 1 || tmp.z < -1) { ok = false; break; }
            p[j++] = (tmp.x * 0.5 + 0.5) * res;
            p[j++] = (0.5 - tmp.y * 0.5) * res;
            p[j++] = tmp.z;
          }
          if (!ok) continue;
          const [x0, y0, z0, x1, y1, z1, x2, y2, z2] = p;
          const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
          if (Math.abs(area) < 1e-9) continue;
          const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
          const maxX = Math.min(res - 1, Math.ceil(Math.max(x0, x1, x2)));
          const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
          const maxY = Math.min(res - 1, Math.ceil(Math.max(y0, y1, y2)));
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
              const di = py * res + px;
              if (z < buf[di]) buf[di] = z;
            }
          }
        }
      }
    });
  }
  return { buf, res, mvp, dir: dir.clone().normalize() };
}

export function clearViewport(surf, x, y, w, h, top, bot) {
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

export function clearDepth(surf, x, y, w, h) {
  for (let py = y; py < y + h; py++) {
    const row = py * surf.CW;
    surf.dep.fill(1e6, row + x, row + x + w);
  }
}

/**
 * Draw `roots` through an explicit camera into a viewport of the surface.
 * Returns coverage stats for the drawn geometry inside the viewport.
 */
export function drawPass(surf, viewport, roots, cam, opts = {}) {
  const { x = 0, y = 0, w = surf.w, h = surf.h } = viewport;
  const { clear = false, sky = null, coverage = false, shadow = null } = opts;
  const cx = x * SS, cy = y * SS, cw = w * SS, chh = h * SS;
  if (clear && sky) clearViewport(surf, cx, cy, cw, chh, sky[0], sky[1]);

  const camera = new THREE.PerspectiveCamera(cam.fov, cw / chh, cam.near ?? 0.01, cam.far ?? 500);
  camera.position.copy(cam.eye);
  camera.up.set(0, 1, 0);
  if (cam.quaternion) camera.quaternion.copy(cam.quaternion);
  else camera.lookAt(cam.target);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  eyeV.copy(cam.eye);

  let drawn = 0;
  for (const root of roots) {
    root.updateMatrixWorld(true);
    root.traverse((node) => {
      const mesh = node;
      if (!mesh.isMesh || !mesh.visible) return;
      if (mesh.userData.skipPreview) return;
      // alpha-blended decals and glass have no cheap equivalent here, but
      // alpha-*tested* art (posters, foliage, stencils) must still be drawn
      const mm = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (mm && mm.transparent && !(mm.alphaTest > 0)) return;
      const geo = mesh.geometry;
      const pos = geo.attributes.position;
      if (!pos) return;
      const uv = geo.attributes.uv;
      const idx = geo.index;
      const inst = mesh.isInstancedMesh ? mesh.count : 1;
      const m0 = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      const info = materialInfo(m0);
      info.side = m0.side ?? 0;
      for (let k = 0; k < inst; k++) {
        if (mesh.isInstancedMesh) {
          mesh.getMatrixAt(k, mtx);
          mtx.premultiply(mesh.matrixWorld);
        } else mtx.copy(mesh.matrixWorld);
        const n = idx ? idx.count : pos.count;
        for (let i = 0; i < n; i += 3) {
          const ia = idx ? idx.getX(i) : i;
          const ib = idx ? idx.getX(i + 1) : i + 1;
          const ic = idx ? idx.getX(i + 2) : i + 2;
          vA.fromBufferAttribute(pos, ia).applyMatrix4(mtx);
          vB.fromBufferAttribute(pos, ib).applyMatrix4(mtx);
          vC.fromBufferAttribute(pos, ic).applyMatrix4(mtx);
          const uvs = uv
            ? [uv.getX(ia), uv.getY(ia), uv.getX(ib), uv.getY(ib), uv.getX(ic), uv.getY(ic)]
            : null;
          drawn += emitTriangle(surf, cx, cy, cw, chh, info, uvs, coverage, shadow, camera.matrixWorldInverse);
        }
      }
    });
  }
  return { drawn, cam: camera };
}

function triangle(surf, cx, cy, cw, chh, info, uvs, coverage, shadow) {
  const P = [vA, vB, vC];
  let i = 0;
  for (const p of P) {
    ltmp.copy(p).applyMatrix4(vp);
    if (ltmp.z > 1 || ltmp.z < -1) return 0;
    proj[i++] = cx + (ltmp.x * 0.5 + 0.5) * cw;
    proj[i++] = cy + (0.5 - ltmp.y * 0.5) * chh;
    proj[i++] = ltmp.z;
  }
  const [x0, y0, z0, x1, y1, z1, x2, y2, z2] = proj;
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(area) < 1e-9) return 0;
  // front-face culling matching three's FrontSide. Screen y points down, so a
  // front-facing (counter-clockwise) triangle comes out with *negative* area;
  // culling the positive ones is what keeps the 32 m ground plane visible.
  if (info.side === 0 && area > 0) return 0;

  nrm.copy(vB).sub(vA).cross(ltmp.copy(vC).sub(vA)).normalize();
  const cxw = (vA.x + vB.x + vC.x) / 3, cyw = (vA.y + vB.y + vC.y) / 3, czw = (vA.z + vB.z + vC.z) / 3;
  viewDir.set(eyeV.x - cxw, eyeV.y - cyw, eyeV.z - czw).normalize();
  if (nrm.dot(viewDir) < 0) nrm.negate();
  const key = Math.max(0, nrm.dot(lightDir(viewDir)));
  const rim = Math.pow(1 - Math.min(1, Math.max(0, nrm.dot(viewDir))), 4);
  // three-point-ish: warm key, cool bounce from the opposite side, sky ambient
  const fill = Math.max(0, nrm.dot(FILL));
  const up = Math.max(0, nrm.y);
  let shade = 0.15 + 0.7 * key + 0.16 * fill + 0.1 * up +
    info.metal * 0.3 * Math.pow(up, 6);
  const sr = info.r * shade + rim * 0.2;
  const sg = info.g * shade + rim * 0.22;
  const sb = info.b * shade + rim * 0.26;

  const minX = Math.max(cx, Math.floor(Math.min(x0, x1, x2)));
  const maxX = Math.min(cx + cw - 1, Math.ceil(Math.max(x0, x1, x2)));
  const minY = Math.max(cy, Math.floor(Math.min(y0, y1, y2)));
  const maxY = Math.min(cy + chh - 1, Math.ceil(Math.max(y0, y1, y2)));
  if (minX > maxX || minY > maxY) return 0;

  const inv = 1 / area;
  const tex = info.tex;
  const alpha = info.alpha;
  let written = 0;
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
      let tu = 0, tv = 0, hasUv = false;
      if (tex && uvs) {
        tu = w0 * uvs[0] + w1 * uvs[2] + w2 * uvs[4];
        tv = w0 * uvs[1] + w1 * uvs[3] + w2 * uvs[5];
        tu -= Math.floor(tu); tv -= Math.floor(tv);
        hasUv = true;
      }
      if (alpha && hasUv) {
        const ax = Math.min(alpha.w - 1, (tu * alpha.w) | 0);
        const ay = Math.min(alpha.h - 1, ((1 - tv) * alpha.h) | 0);
        if (alpha.data[(ay * alpha.w + ax) * 4 + 3] < 128) continue;
      }
      const z = w0 * z0 + w1 * z1 + w2 * z2;
      const di = py * surf.CW + px;
      if (z >= surf.dep[di]) continue;
      surf.dep[di] = z;
      let r = sr, g = sg, b = sb;
      if (shadow) {
        // barycentrics index the triangle's world vertices in order 0,1,2
        const wx = w0 * vA.x + w1 * vB.x + w2 * vC.x;
        const wy = w0 * vA.y + w1 * vB.y + w2 * vC.y;
        const wz = w0 * vA.z + w1 * vB.z + w2 * vC.z;
        shTmp.set(wx, wy, wz).applyMatrix4(shadow.mvp);
        const sx = (shTmp.x * 0.5 + 0.5) * shadow.res;
        const sy = (0.5 - shTmp.y * 0.5) * shadow.res;
        if (sx >= 0 && sy >= 0 && sx < shadow.res && sy < shadow.res) {
          const d = shadow.buf[(sy | 0) * shadow.res + (sx | 0)];
          // slope-scaled bias: a flat plane grazed by the light self-shadows with
          // a constant bias, which showed up as a uniform grey wash on the floor
          const bias = 0.004 + 0.03 * (1 - Math.max(0, nrm.dot(shadow.dir)));
          if (shTmp.z > d + bias) {
            const k = 0.45;
            r *= k; g *= k; b *= k;
          }
        }
      }
      if (hasUv) {
        const tx = Math.min(tex.w - 1, (tu * tex.w) | 0);
        const ty = Math.min(tex.h - 1, ((1 - tv) * tex.h) | 0);
        const ti = (ty * tex.w + tx) * 4;
        r *= tex.data[ti] / 255; g *= tex.data[ti + 1] / 255; b *= tex.data[ti + 2] / 255;
      }
      const ci = di * 3;
      surf.col[ci] = r; surf.col[ci + 1] = g; surf.col[ci + 2] = b;
      if (coverage) { surf.mask[di] = 1; written++; }
    }
  }
  return written;
}

function lightDir(viewDir) {
  return ltmp.set(
    viewDir.x * 0.62 + LIGHT.x * 0.38,
    viewDir.y * 0.62 + LIGHT.y * 0.38,
    viewDir.z * 0.62 + LIGHT.z * 0.38,
  ).normalize();
}

export function toPng(surf, path, labels = []) {
  const raw = createCanvas(surf.CW, surf.CH);
  const ctx = raw.getContext("2d");
  const image = ctx.createImageData(surf.CW, surf.CH);
  const tm = (x) => {
    const e = x * 0.86;                       // mild exposure trim: albedo is already sRGB
    return Math.round(Math.pow(Math.min(1, e / (1 + e)), 1 / 2.2) * 255);
  };
  for (let i = 0, n = surf.CW * surf.CH; i < n; i++) {
    image.data[i * 4] = tm(surf.col[i * 3]);
    image.data[i * 4 + 1] = tm(surf.col[i * 3 + 1]);
    image.data[i * 4 + 2] = tm(surf.col[i * 3 + 2]);
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  const out = createCanvas(surf.w, surf.h);
  const octx = out.getContext("2d");
  octx.imageSmoothingEnabled = true;
  octx.drawImage(raw, 0, 0, surf.w, surf.h);
  for (const l of labels) {
    octx.font = l.font ?? "600 13px sans-serif";
    octx.fillStyle = l.color ?? "rgba(240,244,248,0.94)";
    octx.fillText(l.text, l.x, l.y);
  }
  return out.toBuffer("image/png");
}
