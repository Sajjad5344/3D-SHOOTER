export type Action =
  | "forward" | "back" | "left" | "right" | "jump" | "crouch" | "walk"
  | "fire" | "aim" | "reload" | "shop" | "grenade"
  | "slot1" | "slot2" | "slot3" | "lastWeapon" | "scoreboard" | "skip";

export const ACTION_NAMES: Record<Action, string> = {
  forward: "حرکت به جلو",
  back: "حرکت به عقب",
  left: "حرکت به چپ",
  right: "حرکت به راست",
  jump: "پرش",
  crouch: "نشستن",
  walk: "راه رفتن آرام",
  fire: "شلیک",
  aim: "نشانه‌گیری / دوربین",
  reload: "خشاب‌گذاری",
  shop: "باز کردن فروشگاه",
  grenade: "پرتاب نارنجک",
  slot1: "سلاح اصلی",
  slot2: "کلت",
  slot3: "چاقو",
  lastWeapon: "سلاح قبلی",
  scoreboard: "جدول امتیازات",
  skip: "رد کردن استراحت",
};

export type Quality = "low" | "medium" | "high" | "ultra";

/**
 * Individually adjustable post-processing effects. The quality preset fills
 * these in, but every one of them can then be changed on its own — a player who
 * only wants bloom, or who wants motion blur off for clarity, can have it.
 */
export interface FxSettings {
  /** camera motion blur strength, 0 = off */
  motionBlur: number;
  /** depth of field amount, 0 = off */
  dof: number;
  /** bloom multiplier, 0 = off */
  bloom: number;
  /** film grain amount, 0 = off */
  grain: number;
  ssao: boolean;
  ssr: boolean;
  rays: boolean;
  /** chromatic aberration + lens vignette */
  lens: boolean;
  /** colour grade (curve, split tone, weather tint) */
  grade: boolean;
}

export const FX_PRESETS: Record<Quality, FxSettings> = {
  low: { motionBlur: 0, dof: 0, bloom: 0, grain: 0, ssao: false, ssr: false, rays: false, lens: false, grade: false },
  medium: { motionBlur: 0.28, dof: 0, bloom: 0.7, grain: 0, ssao: false, ssr: false, rays: false, lens: true, grade: false },
  high: { motionBlur: 0.5, dof: 0.3, bloom: 0.85, grain: 0.3, ssao: true, ssr: false, rays: true, lens: true, grade: true },
  ultra: { motionBlur: 0.68, dof: 0.5, bloom: 1, grain: 0.4, ssao: true, ssr: true, rays: true, lens: true, grade: true },
};

export interface Settings {
  keys: Record<Action, string>;
  brightness: number;
  quality: Quality;
  fov: number;
  sensitivity: number;
  volume: number;
  invertY: boolean;
  showFps: boolean;
  showRadar: boolean;
  crosshair: string;
  crosshairSize: number;
  playerName: string;
  /** per effect post-processing controls */
  fx: FxSettings;
}

export const DEFAULT_KEYS: Record<Action, string> = {
  forward: "KeyW", back: "KeyS", left: "KeyA", right: "KeyD",
  jump: "Space", crouch: "KeyC", walk: "ShiftLeft",
  fire: "Mouse0", aim: "Mouse2", reload: "KeyR", shop: "KeyB", grenade: "KeyG",
  slot1: "Digit1", slot2: "Digit2", slot3: "Digit3", lastWeapon: "KeyQ",
  scoreboard: "Tab", skip: "KeyF",
};

export const DEFAULT_SETTINGS: Settings = {
  keys: DEFAULT_KEYS,
  brightness: 1,
  quality: "high",
  fov: 75,
  sensitivity: 1,
  volume: 0.6,
  invertY: false,
  showFps: false,
  showRadar: true,
  crosshair: "#4ade80",
  crosshairSize: 8,
  playerName: "بازیکن",
  fx: { ...FX_PRESETS.high },
};

const KEY = "cs-arena-settings";

export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "{}");
    const quality: Quality = s.quality ?? DEFAULT_SETTINGS.quality;
    // saves written before the effect toggles existed fall back to their preset
    const fx: FxSettings = { ...FX_PRESETS[quality] ?? FX_PRESETS.high, ...(s.fx || {}) };
    return { ...DEFAULT_SETTINGS, ...s, quality, fx, keys: { ...DEFAULT_KEYS, ...(s.keys || {}) } };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** apply a quality preset to the effect toggles (the player can tweak after) */
export function withQuality(s: Settings, q: Quality): Settings {
  return { ...s, quality: q, fx: { ...FX_PRESETS[q] } };
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

export function keyLabel(code: string): string {
  if (code === "Mouse0") return "کلیک چپ";
  if (code === "Mouse1") return "کلیک وسط";
  if (code === "Mouse2") return "کلیک راست";
  if (code.startsWith("Mouse")) return "Mouse " + code.slice(5);
  return code.replace(/^Key/, "").replace(/^Digit/, "").replace("ShiftLeft", "L-Shift").replace("ControlLeft", "L-Ctrl");
}
