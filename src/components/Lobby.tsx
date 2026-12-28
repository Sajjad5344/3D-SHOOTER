import { useEffect, useRef, useState } from "react";
import { Net, type Msg } from "../game/net";
import type { DmOptions, MatchConfig, RosterEntry } from "../game/engine";
import { Btn } from "./ui";

interface Props { playerName: string; onName: (n: string) => void; onStart: (c: MatchConfig) => void; onBack: () => void; notice?: string }

const BOT_NAMES = ["رضا", "آرش", "سینا", "کاوه", "مانی", "نیما", "پارسا", "بردیا", "سام", "رایان", "امیر", "دانیال"];
const defaultAddress = () => (location.protocol.startsWith("http") ? location.host : "192.168.1.10:3000");

export default function Lobby({ playerName, onName, onStart, onBack, notice }: Props) {
  const [address, setAddress] = useState(defaultAddress);
  const [net, setNet] = useState<Net | null>(null);
  const [players, setPlayers] = useState<RosterEntry[]>([]);
  const [options, setOptions] = useState<DmOptions>({ killTarget: 10, roundsToWin: 3 });
  const [botFill, setBotFill] = useState(3);
  const [error, setError] = useState(notice ?? "");
  const [busy, setBusy] = useState(false);
  const [myTeam, setMyTeam] = useState(0);
  const started = useRef(false);
  const netRef = useRef<Net | null>(null);
  const name = playerName.trim() || "بازیکن";

  useEffect(() => () => {
    if (!started.current) netRef.current?.close();
  }, []);

  /** fill both teams with bots up to `botFill` members each */
  const withBots = (humans: RosterEntry[], size: number): RosterEntry[] => {
    const list = [...humans];
    let n = 0;
    for (const team of [0, 1])
      for (let c = humans.filter((p) => p.team === team).length; c < size; c++) {
        list.push({ id: "bot" + n, name: "🤖 " + BOT_NAMES[n % BOT_NAMES.length], team, bot: true });
        n++;
      }
    return list;
  };

  const startOffline = () => {
    started.current = true;
    onStart({ mode: "dm", net: null, myId: "local", options, roster: withBots([{ id: "local", name, team: myTeam }], Math.max(1, botFill)) });
  };

  // host: keep clients updated
  useEffect(() => {
    if (net?.isHost) net.send({ t: "lobby", roster: players, options });
  }, [net, players, options]);

  useEffect(() => {
    if (!net) return;
    net.onMessage = (m: Msg) => {
      if (net.isHost) {
        if (m.t === "hello")
          setPlayers((ps) => {
            if (ps.some((p) => p.id === m.from)) return ps;
            const zero = ps.filter((p) => p.team === 0).length;
            return [...ps, { id: m.from!, name: String(m.name).slice(0, 16), team: zero <= ps.length - zero ? 0 : 1 }];
          });
        if (m.t === "team") setPlayers((ps) => ps.map((p) => (p.id === m.from ? { ...p, team: m.team ? 1 : 0 } : p)));
        if (m.t === "left") setPlayers((ps) => ps.filter((p) => p.id !== m.from));
      } else {
        if (m.t === "lobby") {
          setPlayers(m.roster);
          setOptions(m.options);
        }
        if (m.t === "start") {
          started.current = true;
          onStart({ mode: "dm", net, myId: net.id, options: m.options, roster: m.roster });
        }
        if (m.t === "hostLeft") {
          setError("میزبان خارج شد");
          setNet(null);
        }
      }
    };
    net.onClose = () => {
      setNet(null);
      setError("ارتباط قطع شد");
    };
  }, [net, onStart]);

  const connect = async () => {
    setBusy(true);
    setError("");
    try {
      const n = await Net.connect(address);
      netRef.current = n;
      if (n.isHost) setPlayers([{ id: n.id, name, team: 0 }]);
      else {
        setPlayers([]);
        setTimeout(() => n.send({ t: "hello", name }), 150);
      }
      setNet(n);
    } catch {
      setError("اتصال ناموفق بود. مطمئن شوید سرور LAN روی سیستم میزبان اجرا شده و آدرس درست است.");
    }
    setBusy(false);
  };

  const leave = () => {
    netRef.current?.close();
    netRef.current = null;
    setNet(null);
  };

  const startLan = () => {
    if (!net) return;
    const roster = withBots(players, botFill);
    net.send({ t: "start", roster, options });
    started.current = true;
    onStart({ mode: "dm", net, myId: net.id, options, roster });
  };

  const switchTeam = (team: number) => {
    setMyTeam(team);
    if (!net) return;
    if (net.isHost) setPlayers((ps) => ps.map((p) => (p.id === net.id ? { ...p, team } : p)));
    else net.send({ t: "team", team });
  };

  const current = net ? (players.find((p) => p.id === net.id)?.team ?? 0) : myTeam;
  const canEdit = !net || net.isHost;
  const stepper = (label: string, value: number, min: number, max: number, set: (v: number) => void) => (
    <div className="flex items-center justify-between rounded-lg bg-white/5 px-3 py-2">
      <span className="text-sm">{label}</span>
      <div className="flex items-center gap-2" dir="ltr">
        <Btn className="!px-3 !py-0.5" disabled={!canEdit} onClick={() => set(Math.max(min, value - 1))}>−</Btn>
        <b className="w-8 text-center text-amber-300">{value}</b>
        <Btn className="!px-3 !py-0.5" disabled={!canEdit} onClick={() => set(Math.min(max, value + 1))}>+</Btn>
      </div>
    </div>
  );

  return (
    <div className="max-h-[94vh] w-[min(820px,94vw)] overflow-y-auto rounded-2xl border border-white/10 bg-zinc-900/95 p-6 text-white shadow-2xl">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-2xl font-black">🌐 مولتی‌پلیر — دث‌مچ تیمی</h2>
        <Btn onClick={() => { leave(); onBack(); }} className="!py-1.5">بازگشت</Btn>
      </div>
      {error && <div className="mb-3 rounded-lg border border-red-500/30 bg-red-500/15 p-3 text-sm text-red-200">{error}</div>}
      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-3">
          <label className="block text-sm text-zinc-300">
            نام شما
            <input disabled={!!net} value={playerName} maxLength={16} onChange={(e) => onName(e.target.value)} className="mt-1 w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 disabled:opacity-50" />
          </label>
          {!net ? (
            <>
              <label className="block text-sm text-zinc-300">
                آدرس سرور LAN
                <input dir="ltr" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="192.168.1.10:3000" className="mt-1 w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2" />
              </label>
              <Btn variant="primary" className="w-full" disabled={busy} onClick={connect}>{busy ? "در حال اتصال..." : "🔌 اتصال به شبکه"}</Btn>
              <div className="rounded-lg bg-white/5 p-3 text-xs leading-6 text-zinc-300">
                <b className="text-amber-300">راهنمای LAN:</b>
                <br />۱. روی سیستم میزبان (در پوشه پروژه):
                <code dir="ltr" className="my-1 block rounded bg-black/50 px-2 py-1">npm install && npm run build && node lan-server.mjs</code>
                ۲. بقیه آدرسی که سرور چاپ می‌کند (مثل <span dir="ltr">http://192.168.x.x:3000</span>) را در مرورگر باز می‌کنند.
                <br />۳. همه «اتصال به شبکه» را بزنند؛ اولین نفر میزبان است.
              </div>
            </>
          ) : (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
              ✅ متصل شدید — {net.isHost ? "شما میزبان هستید" : "منتظر شروع میزبان..."}
              <Btn variant="danger" className="mt-2 block !py-1 text-sm" onClick={leave}>قطع اتصال</Btn>
            </div>
          )}
        </div>

        <div className="space-y-3">
          <div className="flex gap-2">
            <Btn className={`flex-1 ${current === 0 ? "!border-sky-400 !bg-sky-600/40" : ""}`} onClick={() => switchTeam(0)}>🔵 تیم آبی</Btn>
            <Btn className={`flex-1 ${current === 1 ? "!border-orange-400 !bg-orange-600/40" : ""}`} onClick={() => switchTeam(1)}>🟠 تیم نارنجی</Btn>
          </div>
          {net && (
            <div className="grid grid-cols-2 gap-2 text-sm">
              {[0, 1].map((t) => (
                <div key={t} className={`rounded-lg p-2 ${t === 0 ? "bg-sky-500/10" : "bg-orange-500/10"}`}>
                  {players.filter((p) => p.team === t).map((p) => <div key={p.id}>{p.name} {p.id === net.id && "(شما)"}</div>)}
                </div>
              ))}
            </div>
          )}
          {canEdit && stepper("تعداد نفرات هر تیم (با بات پر می‌شود)", botFill, 0, 6, setBotFill)}
          {stepper("کیل لازم برای بردن هر دست", options.killTarget, 3, 50, (v) => setOptions({ ...options, killTarget: v }))}
          {stepper("تعداد دست برای بردن مچ", options.roundsToWin, 1, 10, (v) => setOptions({ ...options, roundsToWin: v }))}
          {net ? (
            net.isHost && <Btn variant="primary" className="w-full !py-3 text-lg" onClick={startLan}>🚀 شروع مچ LAN</Btn>
          ) : (
            <Btn className="w-full !py-3" onClick={startOffline}>🤖 تمرین آفلاین با بات‌ها</Btn>
          )}
        </div>
      </div>
    </div>
  );
}
