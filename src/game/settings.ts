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
};

const KEY = "cs-arena-settings";

export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "{}");
    return { ...DEFAULT_SETTINGS, ...s, keys: { ...DEFAULT_KEYS, ...(s.keys || {}) } };
  } catch {
    return DEFAULT_SETTINGS;
  }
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
