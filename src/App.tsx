import { useCallback, useEffect, useState } from "react";
import menuBg from "./assets/menu.jpg";
import GameView from "./components/GameView";
import Lobby from "./components/Lobby";
import SettingsPanel from "./components/SettingsPanel";
import { Btn } from "./components/ui";
import type { MatchConfig } from "./game/engine";
import { sound } from "./game/audio";
import { loadSettings, saveSettings, type Settings } from "./game/settings";

type Screen = "menu" | "modes" | "settings" | "lobby" | "game" | "exit";

export default function App() {
  const [screen, setScreen] = useState<Screen>("menu");
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [match, setMatch] = useState<{ config: MatchConfig; key: number } | null>(null);
  const [notice, setNotice] = useState("");

  const updateSettings = useCallback((s: Settings) => {
    setSettings(s);
    saveSettings(s);
  }, []);

  useEffect(() => {
    sound.volume = settings.volume;
  }, [settings.volume]);

  // bake the procedural PBR textures while the player is still in the menu so
  // the first match starts without a hitch
  useEffect(() => {
    const id = window.setTimeout(() => {
      import("./game/textures").then((m) => m.warmupTextures()).catch(() => {});
    }, 600);
    return () => window.clearTimeout(id);
  }, []);

  const start = useCallback((config: MatchConfig) => {
    setNotice("");
    setMatch({ config, key: Date.now() });
    setScreen("game");
  }, []);

  const quit = (reason?: string) => {
    match?.config.net?.close();
    setNotice(reason ?? "");
    setMatch(null);
    setScreen(reason ? "lobby" : "menu");
  };

  const startSurvival = () => {
    const name = settings.playerName.trim() || "بازیکن";
    start({ mode: "survival", net: null, myId: "local", options: { killTarget: 0, roundsToWin: 0 }, roster: [{ id: "local", name, team: 0 }] });
  };

  if (screen === "game" && match)
    return (
      <GameView
        key={match.key}
        config={match.config}
        settings={settings}
        onSettings={updateSettings}
        onQuit={quit}
        onRestart={() => setMatch({ config: { ...match.config }, key: Date.now() })}
      />
    );

  return (
    <div className="fixed inset-0 overflow-hidden bg-zinc-950 text-white">
      <div className="absolute inset-0 scale-105 bg-cover bg-center" style={{ backgroundImage: `url(${menuBg})` }} />
      <div className="absolute inset-0 bg-gradient-to-l from-black/90 via-black/50 to-black/20" />

      {screen === "menu" && (
        <div className="relative flex h-full flex-col justify-center px-[7vw]">
          <div className="max-w-md">
            <div className="mb-1 text-sm font-bold tracking-[0.35em] text-amber-400" dir="ltr">TACTICAL 3D SHOOTER</div>
            <h1 className="text-right text-6xl font-black leading-tight drop-shadow-xl md:text-7xl" dir="ltr">
              ARENA <span className="text-amber-400">STRIKE</span>
            </h1>
            <p className="mb-8 mt-2 text-zinc-300">نبرد تاکتیکی سه‌بعدی — بجنگ، پول دربیاور، تجهیز شو.</p>
            <div className="flex flex-col gap-3">
              <MenuButton primary onClick={() => setScreen("modes")}>▶ استارت</MenuButton>
              <MenuButton onClick={() => setScreen("settings")}>⚙️ تنظیمات</MenuButton>
              <MenuButton
                onClick={() => {
                  window.close();
                  setScreen("exit");
                }}
              >
                ⏻ خروج
              </MenuButton>
            </div>
          </div>
        </div>
      )}

      {screen === "modes" && (
        <div className="relative flex h-full flex-col items-center justify-center gap-6 overflow-y-auto p-4">
          <h2 className="text-4xl font-black">مود بازی را انتخاب کنید</h2>
          <div className="grid w-[min(760px,94vw)] gap-5 md:grid-cols-2">
            <ModeCard icon="♾️" title="مود بی‌نهایت" onClick={startSurvival}
              points={["موج‌های بی‌پایان و قوی‌تر", "۱۰ ثانیه استراحت و فروشگاه بین موج‌ها", "پول هر موج + ۵٪ آن برای هر کیل"]} />
            <ModeCard icon="🌐" title="مولتی‌پلیر LAN" onClick={() => { setNotice(""); setScreen("lobby"); }}
              points={["دث‌مچ تیمی روی شبکه محلی", "پاداش تیم برنده + ۱۰٪ برای هر کیل", "منطقه فروشگاه، امکان بازی با بات"]} />
          </div>
          <Btn onClick={() => setScreen("menu")}>بازگشت</Btn>
        </div>
      )}

      {screen === "settings" && (
        <div className="relative flex h-full items-center justify-center">
          <SettingsPanel settings={settings} onChange={updateSettings} onClose={() => setScreen("menu")} />
        </div>
      )}

      {screen === "lobby" && (
        <div className="relative flex h-full items-center justify-center">
          <Lobby
            playerName={settings.playerName}
            onName={(playerName) => updateSettings({ ...settings, playerName })}
            onStart={start}
            onBack={() => setScreen("modes")}
            notice={notice}
          />
        </div>
      )}

      {screen === "exit" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black">
          <div className="text-3xl font-black">خدانگهدار، سرباز! 🫡</div>
          <p className="text-zinc-400">می‌توانید این برگه را ببندید.</p>
          <Btn onClick={() => setScreen("menu")}>برگشت به بازی</Btn>
        </div>
      )}
    </div>
  );
}

function MenuButton({ children, onClick, primary }: { children: React.ReactNode; onClick: () => void; primary?: boolean }) {
  return (
    <Btn variant={primary ? "primary" : "ghost"} onClick={onClick} className="w-full !py-4 text-right text-xl backdrop-blur hover:-translate-x-2">
      {children}
    </Btn>
  );
}

function ModeCard({ icon, title, points, onClick }: { icon: string; title: string; points: string[]; onClick: () => void }) {
  return (
    <button
      onClick={() => { sound.click(); onClick(); }}
      className="group rounded-2xl border border-white/15 bg-black/55 p-6 text-right backdrop-blur transition hover:-translate-y-1 hover:border-amber-400 hover:bg-amber-500/10"
    >
      <div className="text-5xl">{icon}</div>
      <div className="mt-3 text-2xl font-black group-hover:text-amber-300">{title}</div>
      <ul className="mt-3 space-y-1 text-sm text-zinc-300">
        {points.map((p) => <li key={p}>• {p}</li>)}
      </ul>
    </button>
  );
}
