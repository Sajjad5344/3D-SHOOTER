/**
 * Sky + image based lighting.
 *
 * A single procedural equirectangular canvas drives both the visible backdrop
 * and a PMREM-filtered environment map, which is what makes the new PBR
 * materials read as metal / polished wood instead of flat shading. The sun
 * blob in the sky is placed to line up with the directional light so the
 * specular highlights and the backdrop agree.
 */
import * as THREE from "three";
import { skyTex } from "./textures";

/** direction the sun light comes from (matches the painted sun in the sky) */
export const SUN_DIR = new THREE.Vector3(0.47, 0.85, 0.28).normalize();

/**
 * Haze colour sampled from the sky gradient at eye level. The fog uses exactly
 * this value, so distant geometry dissolves into the horizon band instead of
 * ending on a mismatched grey wall.
 */
export const HORIZON = 0xccd3cc;

export interface SkyEnv {
  envMap: THREE.Texture | null;
  dispose: () => void;
}

export function setupSky(scene: THREE.Scene, renderer: THREE.WebGLRenderer, quality = "high"): SkyEnv {
  const tex = skyTex();
  scene.background = tex;

  // hazy air that dissolves the far desert into the horizon band. Distances sit
  // just inside the playable radius so the world never visibly ends.
  scene.fog = new THREE.Fog(HORIZON, 52, 210);

  let envMap: THREE.Texture | null = null;
  if (quality !== "low") {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      envMap = pmrem.fromEquirectangular(tex).texture;
      pmrem.dispose();
      scene.environment = envMap;
      scene.environmentIntensity = quality === "ultra" ? 0.95 : 0.85;
    } catch {
      /* IBL unavailable: lights alone still work */
    }
  }
  return {
    envMap,
    dispose: () => {
      envMap?.dispose();
    },
  };
}
