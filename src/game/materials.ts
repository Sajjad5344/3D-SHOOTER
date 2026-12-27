/**
 * Shared PBR material library. Materials are created once and reused by every
 * mesh in the game, which keeps the shader program count (and therefore the
 * per-frame cost) tiny while giving each surface a distinct, physically
 * plausible response to the sun.
 */
import * as THREE from "three";
import { windMaterial } from "./anim";
import {
  brassTex, brickTex, burlapTex, cloneTex, concreteTex, crateTex, frondTex, grassTex,
  gunWoodTex, gunmetalTex, paintedMetalTex, palmBarkTex, plasterTex, polymerTex, rockTex,
  rustTex, sandTex, sandstoneTex, shrubTex,
  type PBRMaps,
} from "./textures";

function standard(m: PBRMaps, extra: THREE.MeshStandardMaterialParameters = {}, rep = 1, repY = rep) {
  const mat = new THREE.MeshStandardMaterial({
    map: rep === 1 ? m.map : cloneTex(m.map, rep, repY),
    normalMap: rep === 1 ? m.normalMap : cloneTex(m.normalMap, rep, repY),
    roughnessMap: rep === 1 ? m.rm : cloneTex(m.rm, rep, repY),
    metalnessMap: rep === 1 ? m.rm : cloneTex(m.rm, rep, repY),
    color: 0xffffff,
    ...extra,
  });
  return mat;
}

const cache = new Map<string, THREE.Material>();

function once<T extends THREE.Material>(key: string, make: () => T): T {
  const hit = cache.get(key) as T | undefined;
  if (hit) return hit;
  const m = make();
  cache.set(key, m);
  return m;
}

export const groundSand = () =>
  once("groundSand", () =>
    standard(sandTex(), { roughness: 1, metalness: 0, dithering: true }, 20, 20),
  );

/** big outer desert floor, coarser tiling */
export const outerSand = () =>
  once("outerSand", () =>
    standard(sandTex(), { roughness: 1, metalness: 0, color: 0xdcbf90 }, 210, 210),
  );

export const sandstone = () =>
  once("sandstone", () => standard(sandstoneTex(), { roughness: 1, metalness: 0 }));

/** a slightly cooler, dirtier variant used for the low outer wall */
export const sandstoneDark = () =>
  once("sandstoneDark", () =>
    standard(sandstoneTex(), { roughness: 1, metalness: 0, color: 0xb8a893 }),
  );

export const brick = () => once("brick", () => standard(brickTex(), { roughness: 1, metalness: 0 }));

export const plaster = () =>
  once("plaster", () => standard(plasterTex(), { roughness: 1, metalness: 0 }));

export const concrete = () =>
  once("concrete", () => standard(concreteTex(), { roughness: 1, metalness: 0 }));

export const concreteDark = () =>
  once("concreteDark", () =>
    standard(concreteTex(), { roughness: 1, metalness: 0, color: 0x9c9288 }),
  );

export const crateWood = () =>
  once("crateWood", () => standard(crateTex(), { roughness: 1, metalness: 0 }));

export const crateWoodDark = () =>
  once("crateWoodDark", () =>
    standard(crateTex(), { roughness: 1, metalness: 0, color: 0xa89582 }),
  );

export const paintedMetal = () =>
  once("paintedMetal", () => standard(paintedMetalTex(), { roughness: 1, metalness: 1 }));

export const rustedMetal = () =>
  once("rustedMetal", () => standard(rustTex(), { roughness: 1, metalness: 1 }));

export const rock = () =>
  once("rock", () => standard(rockTex(), { roughness: 1, metalness: 1 }));

export const rockPale = () =>
  once("rockPale", () =>
    standard(rockTex(), { roughness: 1, metalness: 1, color: 0xd8cfc2 }),
  );

export const burlap = () =>
  once("burlap", () => standard(burlapTex(), { roughness: 1, metalness: 0 }));

// palms bend from the base: same curve for bark and fronds so the crown
// never detaches from the trunk
const PALM_WIND = "clamp((position.y - 1.0) * 0.12, 0.0, 1.0)";

export const palmBark = () =>
  once("palmBark", () =>
    windMaterial(standard(palmBarkTex(), { roughness: 1, metalness: 0 }), { expr: PALM_WIND, amp: 0.3, speed: 0.72 }),
  );

/* ------------------------- weapon materials ------------------------- */

export const gunmetal = () =>
  once("gunmetal", () =>
    standard(gunmetalTex(), { roughness: 1, metalness: 1, envMapIntensity: 1.15 }),
  );

export const gunmetalDark = () =>
  once("gunmetalDark", () =>
    standard(gunmetalTex(), { roughness: 1, metalness: 1, color: 0x8b8f96 }),
  );

export const polymer = () =>
  once("polymer", () =>
    standard(polymerTex(), { roughness: 1, metalness: 1, envMapIntensity: 0.8 }),
  );

export const gunWood = () =>
  once("gunWood", () =>
    standard(gunWoodTex(), { roughness: 1, metalness: 0, envMapIntensity: 0.7 }),
  );

export const brass = () =>
  once("brass", () => standard(brassTex(), { roughness: 1, metalness: 1 }));

/* ------------------------- flat / misc ------------------------- */

export const teamFabric = (color: number) =>
  once("teamFabric" + color, () =>
    standard(burlapTex(), { roughness: 1, metalness: 0, color }),
  );

export const cloth = (color: number) =>
  once("cloth" + color, () =>
    standard(burlapTex(), { roughness: 1, metalness: 0, color }),
  );

/* ------------------------- foliage ------------------------- */

export const frond = () =>
  once("frond", () => {
    const t = frondTex();
    return windMaterial(
      new THREE.MeshStandardMaterial({
        map: t,
        alphaTest: 0.45,
        side: THREE.DoubleSide,
        roughness: 0.85,
        metalness: 0,
        color: 0xbfd08a,
      }),
      { expr: PALM_WIND, amp: 0.3, speed: 0.72 },
    );
  });

export const grass = () =>
  once("grass", () => {
    const t = grassTex();
    return windMaterial(
      new THREE.MeshStandardMaterial({
        map: t,
        alphaTest: 0.4,
        side: THREE.DoubleSide,
        roughness: 0.9,
        metalness: 0,
        color: 0xcbbd8e,
      }),
      { expr: "clamp(position.y * 1.7, 0.0, 1.0)", amp: 0.1, speed: 1.45 },
    );
  });

export const shrub = () =>
  once("shrub", () => {
    const t = shrubTex();
    return windMaterial(
      new THREE.MeshStandardMaterial({
        map: t,
        alphaTest: 0.4,
        side: THREE.DoubleSide,
        roughness: 0.9,
        metalness: 0,
        color: 0xa8b47c,
      }),
      { expr: "clamp(position.y * 1.15, 0.0, 1.0)", amp: 0.075, speed: 1.05 },
    );
  });

/* ------------------------- decals ------------------------- */

export function decalMaterial(map: THREE.Texture, opacity = 1, additive = false) {
  return new THREE.MeshStandardMaterial({
    map,
    transparent: true,
    opacity,
    roughness: 0.95,
    metalness: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

/** flat dark blob that grounds props on the sand (cheap ambient occlusion) */
export function contactShadowMaterial(opacity = 0.5) {
  return new THREE.MeshBasicMaterial({
    color: 0x1a1208,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
}

export function emissiveGlow(color: number, opacity = 1) {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** darken/lighten an existing shared material into a variant (cached) */
export function tinted(base: THREE.Material, key: string, color: number) {
  return once(key, () => {
    const m = (base as THREE.MeshStandardMaterial).clone();
    m.color = new THREE.Color(color);
    m.needsUpdate = true;
    return m;
  });
}
