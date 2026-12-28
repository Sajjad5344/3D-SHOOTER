import { useEffect, useRef, useState } from "react";
import { Game, type Hud, type MatchConfig } from "../game/engine";
import { keyLabel, type Settings } from "../game/settings";
import HudView, { ScoreTable } from "./HudView";
import Shop from "./Shop";
import SettingsPanel from "./SettingsPanel";
import { Btn } from "./ui";

interface Props {
  config: MatchConfig;
  settings: Settings;
  onSettings: (s: Settings) => void;
  onQuit: (reason?: string) => void;
  onRestart: () => void;
}

export default function GameView({ config, settings, onSettings, onQuit, onRestart }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const game = useRef<Game | null>(null);
  const [hud, setHud] = useState<Hud | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [error, setError] = useState("");
  const quit = useRef(onQuit);
  quit.current = onQuit;
  const initialSettings = useRef(settings);

  useEffect(() => {
    let g: Game;
    try {
      g = new Game(host.current!, config, initialSettings.current);
    } catch (e) {
      console.error(e);
      setError("مرورگر شما WebGL را پشتیبانی نمی‌کند یا غیرفعال است.");
      return;
    }
    g.onHud = setHud;
    g.onExit = (r) => quit.current(r);
    game.current = g;
    return () => {
      g.dispose();
      game.current = null;
    };
  }, [config]);

  useEffect(() => {
    game.current?.applySettings(settings);
  }, [settings]);

  const g = game.current;
  const dm = config.mode === "dm";

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-black">
      <div ref={host} className="absolute inset-0" />
      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-white">
          <p>{error}</p>
          <Btn onClick={() => onQuit()}>بازگشت</Btn>
        </div>
      )}
      {hud && <HudView hud={hud} settings={settings} />}
      {hud && g && hud.overlay === "shop" && <Shop game={g} hud={hud} settings={settings} />}

      {hud && g && hud.overlay === "pause" && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          {showSettings ? (
            <SettingsPanel settings={settings} onChange={onSettings} onClose={() => setShowSettings(false)} />
          ) : (
            <div className="flex max-h-[94vh] w-[min(420px,92vw)] flex-col gap-3 overflow-y-auto rounded-2xl border border-white/10 bg-zinc-900/95 p-6 text-center text-white">
              <h2 className="text-3xl font-black">{dm || config.net ? "منو" : "توقف"}</h2>
              <Btn variant="primary" onClick={() => g.resume()}>▶ ادامه بازی</Btn>
              <Btn onClick={() => setShowSettings(true)}>⚙️ تنظیمات</Btn>
              <Btn variant="danger" onClick={() => onQuit()}>خروج به منوی اصلی</Btn>
              <div className="rounded-lg bg-white/5 p-3 text-xs leading-6 text-zinc-400">
                حرکت: {(["forward", "left", "back", "right"] as const).map((a) => keyLabel(settings.keys[a])).join(" ")} · پرش: {keyLabel(settings.keys.jump)} · نشستن: {keyLabel(settings.keys.crouch)}
                <br />شلیک: {keyLabel(settings.keys.fire)} · دوربین: {keyLabel(settings.keys.aim)} · خشاب: {keyLabel(settings.keys.reload)}
                <br />فروشگاه: {keyLabel(settings.keys.shop)} · نارنجک: {keyLabel(settings.keys.grenade)} {dm && <>· امتیازات: {keyLabel(settings.keys.scoreboard)}</>}
              </div>
            </div>
          )}
        </div>
      )}

      {hud && hud.overlay === "over" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 overflow-y-auto bg-black/75 p-4 text-white">
          {!dm ? (
            <>
              <h2 className="text-5xl font-black text-red-500">پایان بازی</h2>
              <p className="text-xl">تا موج <b className="text-amber-300">{hud.wave}</b> دوام آوردید با <b className="text-amber-300">{hud.kills}</b> کیل</p>
              <div className="flex gap-3">
                <Btn variant="primary" onClick={onRestart}>🔁 دوباره</Btn>
                <Btn onClick={() => onQuit()}>منوی اصلی</Btn>
              </div>
            </>
          ) : (
            <>
              <h2 className={`text-4xl font-black ${hud.wins[hud.team] > hud.wins[1 - hud.team] ? "text-emerald-400" : "text-red-400"}`}>
                {hud.wins[hud.team] > hud.wins[1 - hud.team] ? "🏆 تیم شما مچ را برد!" : "تیم شما باخت"}
              </h2>
              <p dir="ltr" className="text-2xl font-black"><span className="text-sky-400">{hud.wins[0]}</span> : <span className="text-orange-400">{hud.wins[1]}</span></p>
              <ScoreTable roster={hud.roster} myId={hud.myId} />
              <div className="flex gap-3">
                {!config.net && <Btn variant="primary" onClick={onRestart}>🔁 دوباره</Btn>}
                <Btn onClick={() => onQuit()}>منوی اصلی</Btn>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
