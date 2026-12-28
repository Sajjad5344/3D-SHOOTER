/**
 * Atmosphere and weather.
 *
 * The battlefield sits in a desert basin, so the weather is not rain: it is
 * *dust*. Three states cycle slowly — crisp clear air, a warm haze that packs
 * the horizon in, and an occasional gust front that thickens the air, lifts
 * more dust into the light and softens the sun. Every parameter is ramped with
 * frame-rate independent damping, so the world drifts between states instead of
 * snapping, and nothing ever hurts readability: fog never closes in closer than
 * ~160 m, which is well past the playable area.
 *
 * The module owns the live `look` object that the sky dome, the particle
 * systems and the post-processing atmosphere read from — one source of truth
 * for a consistent frame.
 */
import * as THREE from "three";
import { wind } from "./anim";

export type WeatherId = "clear" | "haze" | "dust";

const NUM_KEYS = [
  "fogNear", "fogFar", "air", "dust", "haze", "ray", "wind", "cloud",
  "sunI", "sunLux", "hemi", "env", "exposure", "sat", "vignette", "contrast",
] as const;
const COLOR_KEYS = ["fogColor", "sunHaze", "zenith", "horizon", "ground", "sunColor", "tint"] as const;

type NumKey = (typeof NUM_KEYS)[number];
type ColorKey = (typeof COLOR_KEYS)[number];
type Preset = Record<NumKey, number> & Record<ColorKey, number>;

/** live values in the units the renderer wants */
export interface AtmosphereLook {
  fogColor: THREE.Color;
  sunHaze: THREE.Color;
  zenith: THREE.Color;
  horizon: THREE.Color;
  ground: THREE.Color;
  sunColor: THREE.Color;
  tint: THREE.Color;
  /** 0..1 dust loading, drives sky haze + fog warmth */
  haze: number;
  /** 0..1 ambient particle density multiplier */
  dust: number;
  /** screen space aerial perspective density */
  air: number;
  /** god ray strength */
  ray: number;
  /** wind strength multiplier for the animated foliage */
  wind: number;
  /** cloud coverage for the sky dome */
  cloud: number;
  /** sun disc brightness for the sky dome */
  sunI: number;
  fogNear: number;
  fogFar: number;
  /** environment map intensity the weather wants */
  env: number;
  sat: number;
  vignette: number;
  contrast: number;
}

const PRESETS: Record<WeatherId, Preset> = {
  clear: {
    fogNear: 74, fogFar: 305, air: 0.34, dust: 0.5, haze: 0.2, ray: 0.75, wind: 0.85, cloud: 0.3,
    sunI: 1.0, sunLux: 3.45, hemi: 0.6, env: 0.9, exposure: 1.1, sat: 1.05, vignette: 0.2, contrast: 0.2,
    fogColor: 0xd0d4c8, sunHaze: 0xffeac6, zenith: 0x2b64a8, horizon: 0xcfd6d2, ground: 0xb39c74,
    sunColor: 0xfff3da, tint: 0xffffff,
  },
  haze: {
    fogNear: 52, fogFar: 215, air: 0.52, dust: 0.82, haze: 0.52, ray: 0.95, wind: 0.72, cloud: 0.18,
    sunI: 0.86, sunLux: 2.95, hemi: 0.74, env: 0.94, exposure: 1.06, sat: 0.96, vignette: 0.22, contrast: 0.17,
    fogColor: 0xd9cfb2, sunHaze: 0xffddaa, zenith: 0x3d6b9e, horizon: 0xd8cdb2, ground: 0xc0a87e,
    sunColor: 0xffe9c4, tint: 0xfff3e0,
  },
  dust: {
    fogNear: 40, fogFar: 168, air: 0.78, dust: 1.0, haze: 0.86, ray: 1.12, wind: 1.55, cloud: 0.1,
    sunI: 0.68, sunLux: 2.35, hemi: 0.88, env: 1.0, exposure: 1.03, sat: 0.87, vignette: 0.26, contrast: 0.14,
    fogColor: 0xd8c7a1, sunHaze: 0xffd69a, zenith: 0x4a7098, horizon: 0xdcc9a2, ground: 0xc4a877,
    sunColor: 0xffdfae, tint: 0xffeed2,
  },
};

/** how likely each state follows another (the desert is mostly clear) */
const NEXT: Record<WeatherId, [WeatherId, number][]> = {
  clear: [["haze", 0.62], ["dust", 0.38]],
  haze: [["clear", 0.6], ["dust", 0.4]],
  dust: [["haze", 0.7], ["clear", 0.3]],
};

const RAMP = 0.16; // per second — a state change eases in over ~10 s

export class Atmosphere {
  weather: WeatherId = "clear";
  readonly look: AtmosphereLook;

  private scene: THREE.Scene;
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private renderer: THREE.WebGLRenderer;
  private target: Preset;
  private cur: Preset;
  private timer = 62;
  private time = 0;
  private fogScale = 1;
  private exposureBase = 1.1;

  constructor(
    scene: THREE.Scene,
    sun: THREE.DirectionalLight,
    hemi: THREE.HemisphereLight,
    renderer: THREE.WebGLRenderer,
  ) {
    this.scene = scene;
    this.sun = sun;
    this.hemi = hemi;
    this.renderer = renderer;
    this.target = { ...PRESETS.clear };
    this.cur = { ...PRESETS.clear };

    const p = PRESETS.clear;
    this.look = {
      fogColor: new THREE.Color(p.fogColor),
      sunHaze: new THREE.Color(p.sunHaze),
      zenith: new THREE.Color(p.zenith),
      horizon: new THREE.Color(p.horizon),
      ground: new THREE.Color(p.ground),
      sunColor: new THREE.Color(p.sunColor),
      tint: new THREE.Color(p.tint),
      haze: p.haze, dust: p.dust, air: p.air, ray: p.ray, wind: p.wind, cloud: p.cloud, sunI: p.sunI,
      fogNear: p.fogNear, fogFar: p.fogFar, env: p.env, sat: p.sat, vignette: p.vignette, contrast: p.contrast,
    };
    this.apply(0);
  }

  /** quality tier trims the atmosphere rather than changing its character */
  setQuality(q: string) {
    this.fogScale = q === "low" ? 0.82 : q === "ultra" ? 1.06 : 1;
  }

  setExposureBase(v: number) {
    this.exposureBase = v;
  }

  /** immediately jump to a weather state (used on spawn and by debug) */
  forceWeather(id: WeatherId, instant = false) {
    this.weather = id;
    this.target = { ...PRESETS[id] };
    this.timer = 52 + Math.random() * 40;
    if (instant) {
      this.cur = { ...this.target };
      this.apply(0);
    }
  }

  update(dt: number) {
    this.time += dt;
    this.timer -= dt;
    if (this.timer <= 0) {
      const table = NEXT[this.weather];
      let r = Math.random();
      let pick: WeatherId = table[0][0];
      for (const [id, w] of table) {
        if (r < w) { pick = id; break; }
        r -= w;
      }
      this.forceWeather(pick);
    }

    // frame-rate independent easing toward the target state
    const k = 1 - Math.exp(-RAMP * dt);
    for (const key of NUM_KEYS) this.cur[key] += (this.target[key] - this.cur[key]) * k;
    for (const key of COLOR_KEYS) {
      const c = this.colorOf(key);
      c.lerp(TMP.setHex(this.target[key]), k);
    }
    this.apply(dt);
  }

  private colorOf(key: ColorKey): THREE.Color {
    switch (key) {
      case "fogColor": return this.look.fogColor;
      case "sunHaze": return this.look.sunHaze;
      case "zenith": return this.look.zenith;
      case "horizon": return this.look.horizon;
      case "ground": return this.look.ground;
      case "sunColor": return this.look.sunColor;
      default: return this.look.tint;
    }
  }

  /** push the live state into the scene / lights / renderer and the shared look */
  private apply(_dt: number) {
    const c = this.cur;
    const l = this.look;

    // slow breathing so even "clear" is never a frozen frame (thin high cloud
    // sliding over the sun, gust cycles)
    const t = this.time;
    const breathe = 1 + 0.045 * Math.sin(t * 0.107) + 0.025 * Math.sin(t * 0.041 + 1.7);

    l.haze = c.haze;
    l.dust = c.dust;
    l.air = c.air;
    l.ray = c.ray * breathe;
    l.wind = c.wind * (0.94 + 0.12 * Math.sin(t * 0.083));
    wind.scale = l.wind;
    l.cloud = c.cloud;
    l.sunI = c.sunI * breathe;
    l.env = c.env;
    l.sat = c.sat;
    l.vignette = c.vignette;
    l.contrast = c.contrast;

    const fog = this.scene.fog as THREE.Fog | null;
    if (fog && fog.isFog) {
      fog.color.copy(l.fogColor);
      fog.near = c.fogNear * this.fogScale;
      fog.far = c.fogFar * this.fogScale;
    }
    if ((this.scene.background as THREE.Color | null)?.isColor) {
      (this.scene.background as THREE.Color).copy(l.horizon);
    }

    this.sun.intensity = c.sunLux * breathe;
    this.sun.color.copy(l.sunColor);
    this.hemi.intensity = c.hemi * (1 + 0.02 * Math.sin(t * 0.13 + 0.6));
    this.scene.environmentIntensity = c.env * (1 + 0.03 * Math.sin(t * 0.071));

    this.renderer.toneMappingExposure = this.exposureBase * c.exposure * (1 + 0.012 * Math.sin(t * 0.093 + 2.1));
  }
}

const TMP = new THREE.Color();