export type Category = "knife" | "pistol" | "smg" | "rifle" | "sniper";
export type Slot = 1 | 2 | 3;

export interface WeaponDef {
  id: string;
  name: string;
  cat: Category;
  slot: Slot;
  price: number;
  damage: number;
  /** seconds between shots */
  rate: number;
  mag: number;
  reserve: number;
  reload: number;
  spread: number;
  recoil: number;
  auto: boolean;
  pellets?: number;
  range: number;
  /** ammo price per magazine */
  ammoPrice: number;
  /**
   * Aimed-down-sights: the lens FOV the player gets with the sights up, how
   * long the raise takes and how much it slows the player down. Every weapon
   * carries its own triplet — a Deagle snaps up and zooms a little, an AWP is
   * slow and zooms a lot.
   */
  adsFov: number;
  /** seconds from hip to a fully settled sight picture */
  adsTime: number;
  /** movement multiplier while aimed */
  adsMove: number;
  moveSpeed: number;
  color: number;
}

const w = (d: WeaponDef) => d;

export const WEAPONS: Record<string, WeaponDef> = {
  // ---- knives ----
  knife: w({ id: "knife", name: "چاقوی نظامی", cat: "knife", slot: 3, price: 0, damage: 40, rate: 0.5, mag: 0, reserve: 0, reload: 0, spread: 0, recoil: 0, auto: true, range: 2.4, ammoPrice: 0, moveSpeed: 1.12, color: 0x9aa4ae, adsFov: 0, adsTime: 0.16, adsMove: 1.0 }),
  karambit: w({ id: "karambit", name: "کارامبیت", cat: "knife", slot: 3, price: 800, damage: 55, rate: 0.4, mag: 0, reserve: 0, reload: 0, spread: 0, recoil: 0, auto: true, range: 2.4, ammoPrice: 0, moveSpeed: 1.18, color: 0xb14cff, adsFov: 0, adsTime: 0.14, adsMove: 1.0 }),
  katana: w({ id: "katana", name: "کاتانا", cat: "knife", slot: 3, price: 2000, damage: 90, rate: 0.65, mag: 0, reserve: 0, reload: 0, spread: 0, recoil: 0, auto: true, range: 3.3, ammoPrice: 0, moveSpeed: 1.1, color: 0xe8eef5, adsFov: 0, adsTime: 0.18, adsMove: 1.0 }),
  // ---- pistols ----
  glock: w({ id: "glock", name: "Glock-18", cat: "pistol", slot: 2, price: 200, damage: 24, rate: 0.15, mag: 20, reserve: 60, reload: 1.6, spread: 0.014, recoil: 0.012, auto: false, range: 80, ammoPrice: 40, moveSpeed: 1.05, color: 0x2e3136, adsFov: 70, adsTime: 0.18, adsMove: 0.9 }),
  usp: w({ id: "usp", name: "USP-S", cat: "pistol", slot: 2, price: 350, damage: 33, rate: 0.17, mag: 12, reserve: 48, reload: 1.7, spread: 0.008, recoil: 0.015, auto: false, range: 90, ammoPrice: 50, moveSpeed: 1.05, color: 0x55606b, adsFov: 68, adsTime: 0.2, adsMove: 0.9 }),
  deagle: w({ id: "deagle", name: "Desert Eagle", cat: "pistol", slot: 2, price: 700, damage: 58, rate: 0.32, mag: 7, reserve: 28, reload: 2.0, spread: 0.01, recoil: 0.045, auto: false, range: 100, ammoPrice: 80, moveSpeed: 1.02, color: 0xc9ccd1, adsFov: 62, adsTime: 0.26, adsMove: 0.84 }),
  // ---- smg ----
  uzi: w({ id: "uzi", name: "UZI", cat: "smg", slot: 1, price: 1100, damage: 19, rate: 0.065, mag: 32, reserve: 96, reload: 2.0, spread: 0.032, recoil: 0.011, auto: true, range: 60, ammoPrice: 90, moveSpeed: 1.04, color: 0x3a3d42, adsFov: 66, adsTime: 0.2, adsMove: 0.86 }),
  mp5: w({ id: "mp5", name: "MP5", cat: "smg", slot: 1, price: 1500, damage: 26, rate: 0.085, mag: 30, reserve: 90, reload: 2.2, spread: 0.02, recoil: 0.012, auto: true, range: 70, ammoPrice: 100, moveSpeed: 1.02, color: 0x25282c, adsFov: 64, adsTime: 0.22, adsMove: 0.84 }),
  p90: w({ id: "p90", name: "P90", cat: "smg", slot: 1, price: 2350, damage: 24, rate: 0.066, mag: 50, reserve: 100, reload: 3.0, spread: 0.022, recoil: 0.01, auto: true, range: 70, ammoPrice: 140, moveSpeed: 1.0, color: 0x5b6b4a, adsFov: 62, adsTime: 0.22, adsMove: 0.83 }),
  // ---- rifles ----
  ak47: w({ id: "ak47", name: "AK-47", cat: "rifle", slot: 1, price: 2700, damage: 36, rate: 0.1, mag: 30, reserve: 90, reload: 2.5, spread: 0.016, recoil: 0.023, auto: true, range: 120, ammoPrice: 130, moveSpeed: 0.93, color: 0x8a4b22, adsFov: 52, adsTime: 0.26, adsMove: 0.72 }),
  m4a1: w({ id: "m4a1", name: "M4A1", cat: "rifle", slot: 1, price: 3100, damage: 33, rate: 0.09, mag: 30, reserve: 90, reload: 2.4, spread: 0.012, recoil: 0.016, auto: true, range: 120, ammoPrice: 140, moveSpeed: 0.95, color: 0x30343a, adsFov: 54, adsTime: 0.24, adsMove: 0.74 }),
  aug: w({ id: "aug", name: "AUG", cat: "rifle", slot: 1, price: 3500, damage: 35, rate: 0.095, mag: 30, reserve: 90, reload: 2.8, spread: 0.009, recoil: 0.015, auto: true, range: 130, ammoPrice: 150, moveSpeed: 0.93, color: 0x4d5d3a, adsFov: 38, adsTime: 0.3, adsMove: 0.7 }),
  // ---- snipers ----
  scout: w({ id: "scout", name: "SSG 08 (Scout)", cat: "sniper", slot: 1, price: 1700, damage: 80, rate: 1.1, mag: 10, reserve: 30, reload: 2.8, spread: 0.0008, recoil: 0.05, auto: false, range: 200, ammoPrice: 120, moveSpeed: 1.0, color: 0x6d7456, adsFov: 22, adsTime: 0.34, adsMove: 0.68 }),
  awp: w({ id: "awp", name: "AWP", cat: "sniper", slot: 1, price: 4750, damage: 150, rate: 1.45, mag: 5, reserve: 20, reload: 3.4, spread: 0.0005, recoil: 0.085, auto: false, range: 220, ammoPrice: 160, moveSpeed: 0.86, color: 0x2f5d3a, adsFov: 16, adsTime: 0.42, adsMove: 0.55 }),
  g3sg1: w({ id: "g3sg1", name: "G3SG1", cat: "sniper", slot: 1, price: 5000, damage: 72, rate: 0.28, mag: 20, reserve: 60, reload: 3.6, spread: 0.001, recoil: 0.035, auto: true, range: 200, ammoPrice: 200, moveSpeed: 0.86, color: 0x44403a, adsFov: 22, adsTime: 0.36, adsMove: 0.62 }),
};

export const CATEGORY_NAMES: Record<Category, string> = {
  pistol: "کلت",
  smg: "SMG",
  rifle: "رایفل",
  sniper: "اسنایپر",
  knife: "چاقو",
};

export const MAX_LEVEL = 5;
export const upgradeCost = (d: WeaponDef, level: number) =>
  Math.round((Math.max(d.price, 500) * 0.35 * level) / 50) * 50;

/**
 * Effective stats for a weapon at a level (1..5). Memoised: this is called
 * several times per frame (movement, spread, recoil, HUD, view pose) and it
 * used to allocate a fresh 20 field object on every call.
 */
const statsCache = new Map<string, WeaponDef & { adsFov: number; adsTime: number; adsMove: number }>();

export function stats(id: string, level: number) {
  const key = id + "|" + level;
  const hit = statsCache.get(key);
  if (hit) return hit;
  const v = computeStats(id, level);
  statsCache.set(key, v);
  return v;
}

function computeStats(id: string, level: number) {
  const d = WEAPONS[id];
  const k = level - 1;
  return {
    ...d,
    damage: Math.round(d.damage * (1 + 0.18 * k)),
    mag: Math.round(d.mag * (1 + 0.12 * k)),
    reload: d.reload * (1 - 0.08 * k),
    recoil: d.recoil * (1 - 0.08 * k),
    spread: d.spread * (1 - 0.06 * k),
  };
}

export interface EquipDef {
  id: "kevlar" | "helmet" | "medkit" | "grenade" | "boots";
  name: string;
  desc: string;
  price: number;
  icon: string;
}

export const EQUIPMENT: EquipDef[] = [
  { id: "kevlar", name: "جلیقه ضدگلوله", desc: "زره ۱۰۰ واحدی، نصف آسیب را جذب می‌کند", price: 650, icon: "🦺" },
  { id: "helmet", name: "کلاه‌خود", desc: "آسیب هدشات را خیلی کم می‌کند", price: 350, icon: "⛑️" },
  { id: "medkit", name: "جعبه کمک‌های اولیه", desc: "پر کردن کامل جان", price: 500, icon: "💊" },
  { id: "grenade", name: "نارنجک", desc: "حداکثر ۳ عدد — پرتاب با دکمه نارنجک", price: 300, icon: "💣" },
  { id: "boots", name: "پوتین تکاور", desc: "۱۵٪ سرعت بیشتر", price: 900, icon: "🥾" },
];

export const SURVIVAL_START_MONEY = 500;
export const waveMoney = (wave: number) => 1000 + (wave - 1) * 250;
export const SURVIVAL_KILL_RATIO = 0.05;
export const REST_TIME = 10;

export const DM_START_MONEY = 800;
export const DM_ROUND_MONEY = 3000;
export const DM_KILL_RATIO = 0.1;
export const DM_ROUND_TIME = 180;
