import { WEAPONS } from "../game/config";
import type { Hud, RosterEntry } from "../game/engine";
import { keyLabel, type Settings } from "../game/settings";
import { SHOP_ZONES, BOXES, HALF } from "../game/map";

export default function HudView({ hud, settings }: { hud: Hud; settings: Settings }) {
  const id = hud.slots[hud.current] ?? "knife";
  const w = WEAPONS[id];
  const am = hud.ammo[id];
  const k = settings.keys;
  const cs = settings.crosshairSize;
  const mm = `${Math.floor(hud.timeLeft / 60)}:${String(Math.floor(hud.timeLeft % 60)).padStart(2, "0")}`;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">
      {/* damage / low hp vignette */}
      <div
        className="absolute inset-0"
        style={{ boxShadow: "inset 0 0 160px 50px rgba(200,0,0,0.85)", opacity: Math.max(hud.damage * 1.8, hud.hp < 30 ? 0.45 : 0) }}
      />

      {/* scope: fades in with the sight raise instead of popping */}
      {hud.alive && hud.ads > 0.3 && w.cat === "sniper" && (
        <div className="absolute inset-0" style={{ opacity: Math.min(1, (hud.ads - 0.3) / 0.35) }}>
          <div className="absolute inset-0" style={{ background: "radial-gradient(circle at center, transparent 37vmin, #000 37.5vmin)" }} />
          <div className="absolute left-0 top-1/2 h-px w-full bg-black" />
          <div className="absolute left-1/2 top-0 h-full w-px bg-black" />
          <div className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500" />
        </div>
      )}

      {/* crosshair */}
      {!hud.scoped && hud.alive && w.cat !== "sniper" && hud.ads < 0.95 && (
        <div className="absolute left-1/2 top-1/2" style={{ opacity: 1 - hud.ads }}>
          {[[0, -1], [0, 1], [-1, 0], [1, 0]].map(([x, y]) => (
            <div key={`${x}${y}`} className="absolute" style={{
              background: settings.crosshair, width: x ? cs : 2, height: y ? cs : 2,
              left: x ? (x < 0 ? -cs - 4 : 4) : -1, top: y ? (y < 0 ? -cs - 4 : 4) : -1,
              boxShadow: "0 0 2px #000",
            }} />
          ))}
        </div>
      )}
      {!hud.scoped && hud.alive && w.cat === "sniper" && (
        <div className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" style={{ opacity: 1 - Math.min(1, hud.ads * 3) }} />
      )}

      {hud.hitmarker > 0 && (
        <div className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-3xl font-thin ${hud.headshot ? "text-red-500" : "text-white"}`}>✕</div>
      )}

      {/* radar + money */}
      <div className="absolute left-3 top-3 space-y-2" dir="ltr">
        {settings.showRadar && <Radar hud={hud} />}
        <div className="w-40 rounded-lg bg-black/50 px-3 py-1 text-center text-2xl font-black text-emerald-400">${hud.money}</div>
        {hud.canShop && <div className="w-40 rounded-lg bg-amber-500 px-2 py-1 text-center text-sm font-bold text-black [text-shadow:none]" dir="rtl">🛒 {keyLabel(k.shop)} = فروشگاه</div>}
        {settings.showFps && <div className="text-xs text-lime-300">{hud.fps} FPS</div>}
      </div>

      {/* top center */}
      <div className="absolute left-1/2 top-3 -translate-x-1/2 text-center">
        {hud.mode === "survival" ? (
          <div className="rounded-xl bg-black/55 px-6 py-2">
            {hud.phase === "rest" ? (
              <>
                <div className="text-sm text-sky-300">استراحت تا موج {hud.wave + 1}</div>
                <div className="text-3xl font-black">{Math.ceil(hud.restLeft)}</div>
                <div className="text-xs text-zinc-300">{keyLabel(k.skip)} = رد کردن</div>
              </>
            ) : (
              <>
                <div className="text-xl font-black text-amber-300">موج {hud.wave}</div>
                <div className="text-sm">دشمن باقی‌مانده: {hud.enemiesLeft}</div>
              </>
            )}
            <div className="text-xs text-zinc-300">کیل‌ها: {hud.kills}</div>
          </div>
        ) : (
          <div className="flex items-stretch gap-1 rounded-xl bg-black/55 p-1.5" dir="ltr">
            <Score n={hud.scores[0]} wins={hud.wins[0]} color="bg-sky-600/80" mine={hud.team === 0} />
            <div className="min-w-24 px-2">
              <div className="text-xl font-black">{mm}</div>
              <div className="text-[11px] text-zinc-300" dir="rtl">دست {hud.round} — تا {hud.options.killTarget} کیل</div>
            </div>
            <Score n={hud.scores[1]} wins={hud.wins[1]} color="bg-orange-600/80" mine={hud.team === 1} />
          </div>
        )}
      </div>

      {/* kill feed */}
      <div className="absolute right-3 top-3 space-y-1 text-sm">
        {hud.feed.map((f) => (
          <div key={f.key} className={`me-auto flex w-fit gap-2 rounded px-2 py-0.5 ${f.mine ? "bg-red-600/60" : "bg-black/55"}`}>
            <bdi className="font-bold">{f.killer}</bdi>
            <bdi className="text-amber-300">[{f.weapon}]</bdi>
            <bdi>{f.victim}</bdi>
          </div>
        ))}
      </div>

      {hud.banner && (
        <div className="absolute inset-x-0 top-[22%] text-center">
          <div className="text-4xl font-black text-amber-300 md:text-5xl">{hud.banner.title}</div>
          <div className="mt-2 text-lg">{hud.banner.sub}</div>
        </div>
      )}
      {hud.toast && <div className="absolute inset-x-0 top-[62%] text-center text-lg font-bold text-amber-200">{hud.toast}</div>}
      {!hud.alive && hud.mode === "dm" && hud.phase === "live" && (
        <div className="absolute inset-x-0 top-[42%] text-center text-2xl font-black text-red-400">کشته شدید! بازگشت در {Math.ceil(hud.respawnIn)}...</div>
      )}

      {/* health */}
      <div className="absolute bottom-4 left-4 flex items-end gap-3" dir="ltr">
        <Stat icon="✚" value={hud.hp} color={hud.hp < 30 ? "text-red-400" : "text-white"} bar={hud.hp} barColor="bg-red-500" />
        <Stat icon={hud.helmet ? "⛑" : "🛡"} value={hud.armor} color="text-sky-300" bar={hud.armor} barColor="bg-sky-400" />
        {hud.boots && <span className="pb-2 text-2xl">🥾</span>}
      </div>

      {/* weapons */}
      <div className="absolute bottom-4 right-4 text-right" dir="ltr">
        <div className="mb-2 space-y-1 text-sm">
          {([1, 2, 3] as const).map((s) =>
            hud.slots[s] ? (
              <div key={s} className={`ms-auto w-fit rounded px-2 py-0.5 ${hud.current === s ? "bg-amber-500 font-bold text-black [text-shadow:none]" : "bg-black/45"}`}>
                {keyLabel(k[`slot${s}`])} · {WEAPONS[hud.slots[s]!].name} <span className="opacity-70">Lv{hud.levels[hud.slots[s]!] ?? 1}</span>
              </div>
            ) : null,
          )}
          <div className="ms-auto w-fit rounded bg-black/45 px-2 py-0.5">💣 {hud.grenades} ({keyLabel(k.grenade)})</div>
        </div>
        <div className="rounded-xl bg-black/50 px-5 py-2">
          {w.mag && am ? (
            <>
              <span className={`text-5xl font-black ${am.mag === 0 ? "text-red-400" : ""}`}>{am.mag}</span>
              <span className="text-xl text-zinc-300"> / {am.reserve}</span>
            </>
          ) : (
            <span className="text-3xl font-black">🔪</span>
          )}
          {hud.reloading > 0 && <div className="text-sm text-amber-300" dir="rtl">در حال خشاب‌گذاری...</div>}
          {hud.reloading <= 0 && w.mag > 0 && am && am.mag === 0 && am.reserve === 0 && <div className="text-sm text-red-300" dir="rtl">تیر ندارید — از فروشگاه بخرید</div>}
        </div>
      </div>

      {hud.mode === "dm" && hud.showScores && (
        <div className="absolute inset-0 flex items-center justify-center">
          <ScoreTable roster={hud.roster} myId={hud.myId} />
        </div>
      )}
    </div>
  );
}

export function ScoreTable({ roster, myId }: { roster: RosterEntry[]; myId: string }) {
  return (
    <div className="grid w-[min(640px,94vw)] gap-3 rounded-2xl bg-black/80 p-4 text-sm text-white sm:grid-cols-2">
      {[0, 1].map((t) => (
        <div key={t}>
          <div className={`rounded px-2 py-1 font-black ${t === 0 ? "bg-sky-600" : "bg-orange-600"}`}>{t === 0 ? "تیم آبی" : "تیم نارنجی"}</div>
          <div className="flex justify-between px-2 py-1 text-zinc-400"><span>نام</span><span>کیل / مرگ</span></div>
          {roster.filter((p) => p.team === t).sort((a, b) => (b.kills ?? 0) - (a.kills ?? 0)).map((p) => (
            <div key={p.id} className={`flex justify-between rounded px-2 py-0.5 ${p.id === myId ? "bg-white/15" : ""}`}>
              <span>{p.name}</span>
              <span dir="ltr">{p.kills ?? 0} / {p.deaths ?? 0}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Score({ n, wins, color, mine }: { n: number; wins: number; color: string; mine: boolean }) {
  return (
    <div className={`w-20 rounded-lg ${color} ${mine ? "ring-2 ring-white" : ""}`}>
      <div className="text-3xl font-black">{n}</div>
      <div className="text-[11px]">🏆 {wins}</div>
    </div>
  );
}

function Stat({ icon, value, color, bar, barColor }: { icon: string; value: number; color: string; bar: number; barColor: string }) {
  return (
    <div className="w-32 rounded-xl bg-black/50 px-3 py-2">
      <div className={`text-3xl font-black ${color}`}><span className="text-xl">{icon}</span> {value}</div>
      <div className="h-1.5 rounded bg-white/15"><div className={`h-full rounded ${barColor}`} style={{ width: `${Math.min(100, bar)}%` }} /></div>
    </div>
  );
}

function Radar({ hud }: { hud: Hud }) {
  const { x, z, yaw, dots } = hud.radar;
  const zone = SHOP_ZONES[hud.team];
  return (
    <svg viewBox="-1.05 -1.05 2.1 2.1" className="h-40 w-40 rounded-lg border border-white/25 bg-black/55">
      {BOXES.filter((b) => Math.abs(b.x) < HALF && Math.abs(b.z) < HALF).map((b, i) => (
        <rect key={i} x={(b.x - b.w / 2) / HALF} y={(b.z - b.d / 2) / HALF} width={b.w / HALF} height={b.d / HALF} fill="rgba(255,255,255,0.25)" />
      ))}
      {hud.mode === "dm" && <circle cx={zone.x / HALF} cy={zone.z / HALF} r={zone.r / HALF} fill="rgba(250,204,21,0.18)" stroke="#facc15" strokeWidth={0.02} />}
      {dots.map((d, i) => <circle key={i} cx={d.x} cy={d.z} r={0.045} fill={d.enemy ? "#ef4444" : "#38bdf8"} />)}
      <g transform={`translate(${x} ${z}) rotate(${(-yaw * 180) / Math.PI})`}>
        <path d="M0 -0.11 L0.07 0.07 L0 0.035 L-0.07 0.07 Z" fill="#4ade80" />
      </g>
    </svg>
  );
}
