import { useState } from "react";
import { CATEGORY_NAMES, EQUIPMENT, MAX_LEVEL, WEAPONS, stats, upgradeCost, type Category } from "../game/config";
import type { Game, Hud } from "../game/engine";
import { keyLabel, type Settings } from "../game/settings";
import { Btn } from "./ui";

type Tab = Category | "equip";
const TABS: Tab[] = ["pistol", "smg", "rifle", "sniper", "knife", "equip"];

export default function Shop({ game, hud, settings }: { game: Game; hud: Hud; settings: Settings }) {
  const [tab, setTab] = useState<Tab>("pistol");
  const money = hud.money;
  const fullAmmo = () => {
    for (const s of [1, 2] as const) {
      const id = hud.slots[s];
      if (id) game.buyAmmo(id);
    }
  };

  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-[min(960px,96vw)] flex-col rounded-2xl border border-amber-400/30 bg-zinc-900/95 p-5 text-white shadow-2xl">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl font-black">🛒 فروشگاه</h2>
          {hud.mode === "survival" && <span className="rounded-lg bg-sky-500/20 px-3 py-1 font-bold text-sky-200">⏱ استراحت: {Math.ceil(hud.restLeft)} ثانیه</span>}
          <span className="text-2xl font-black text-emerald-400" dir="ltr">${money}</span>
          <div className="flex gap-2">
            <Btn className="!py-1.5 text-sm" onClick={fullAmmo}>🔫 خرید تیر سلاح‌های فعال</Btn>
            <Btn variant="danger" className="!py-1.5 text-sm" onClick={() => game.closeShop()}>بستن ({keyLabel(settings.keys.shop)})</Btn>
          </div>
        </div>
        <div className="mb-3 flex flex-wrap gap-2">
          {TABS.map((t) => (
            <Btn key={t} variant={tab === t ? "primary" : "ghost"} className="flex-1 !px-2 !py-1.5" onClick={() => setTab(t)}>
              {t === "equip" ? "تجهیزات" : CATEGORY_NAMES[t]}
            </Btn>
          ))}
        </div>

        <div className="grid min-h-0 gap-3 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
          {tab === "equip"
            ? EQUIPMENT.map((e) => {
                const have =
                  e.id === "kevlar" ? `${hud.armor}/100` : e.id === "helmet" ? (hud.helmet ? "✓ دارید" : "") :
                  e.id === "medkit" ? `جان: ${hud.hp}` : e.id === "grenade" ? `${hud.grenades}/3` : hud.boots ? "✓ دارید" : "";
                return (
                  <div key={e.id} className="flex flex-col rounded-xl border border-white/10 bg-white/5 p-3">
                    <div className="text-3xl">{e.icon}</div>
                    <b className="mt-1">{e.name}</b>
                    <p className="flex-1 text-xs text-zinc-400">{e.desc}</p>
                    <div className="my-1 text-xs text-sky-300">{have}</div>
                    <Btn variant="primary" className="!py-1.5" disabled={money < e.price} onClick={() => game.buyEquipment(e.id)}>خرید — ${e.price}</Btn>
                  </div>
                );
              })
            : Object.values(WEAPONS).filter((w) => w.cat === tab).map((w) => {
                const owned = hud.owned.includes(w.id);
                const lv = hud.levels[w.id] ?? 1;
                const s = stats(w.id, lv);
                const equipped = hud.slots[w.slot] === w.id;
                const am = hud.ammo[w.id];
                return (
                  <div key={w.id} className={`rounded-xl border p-3 ${equipped ? "border-amber-400 bg-amber-500/10" : "border-white/10 bg-white/5"}`}>
                    <div className="flex items-center justify-between">
                      <b dir="ltr">{w.name}</b>
                      <span className="text-xs text-amber-300" dir="ltr">{"★".repeat(lv)}{"☆".repeat(MAX_LEVEL - lv)}</span>
                    </div>
                    <Bar label="قدرت" v={s.damage / 180} />
                    <Bar label="سرعت شلیک" v={0.1 / s.rate} />
                    <Bar label="دقت" v={1 - s.spread / 0.035} />
                    <div className="mb-2 text-xs text-zinc-400">
                      {w.mag ? <>خشاب {s.mag}{owned && am ? <> — تیر: <span dir="ltr">{am.mag} / {am.reserve}</span></> : null}</> : "سلاح سرد — بدون تیر"}
                    </div>
                    <Btn variant="primary" className="w-full !py-1.5" disabled={equipped || (!owned && money < w.price)} onClick={() => game.buyWeapon(w.id)}>
                      {equipped ? "در دست" : owned ? "برداشتن" : `خرید — $${w.price}`}
                    </Btn>
                    {owned && (
                      <div className="mt-2 flex gap-2">
                        <Btn className="flex-1 !px-1 !py-1 text-xs" disabled={lv >= MAX_LEVEL || money < upgradeCost(w, lv)} onClick={() => game.upgrade(w.id)}>
                          {lv >= MAX_LEVEL ? "لول حداکثر" : `⬆ لول ${lv + 1} — $${upgradeCost(w, lv)}`}
                        </Btn>
                        {w.mag > 0 && (
                          <Btn className="flex-1 !px-1 !py-1 text-xs" disabled={money < w.ammoPrice} onClick={() => game.buyAmmo(w.id)}>
                            +تیر — ${w.ammoPrice}
                          </Btn>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
        </div>
        {hud.toast && <div className="mt-3 text-center font-bold text-amber-300">{hud.toast}</div>}
      </div>
    </div>
  );
}

function Bar({ label, v }: { label: string; v: number }) {
  return (
    <div className="my-1 flex items-center gap-2 text-xs text-zinc-400">
      <span className="w-16">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded bg-white/10">
        <div className="h-full rounded bg-amber-400" style={{ width: `${Math.max(6, Math.min(100, v * 100))}%` }} />
      </div>
    </div>
  );
}
