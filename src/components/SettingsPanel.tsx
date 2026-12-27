import { useEffect, useState, type ReactNode } from "react";
import { ACTION_NAMES, DEFAULT_SETTINGS, keyLabel, withQuality, type Action, type FxSettings, type Quality, type Settings } from "../game/settings";
import { Btn } from "./ui";

interface Props { settings: Settings; onChange: (s: Settings) => void; onClose: () => void }

const QUALITY: [Quality, string][] = [["low", "کم"], ["medium", "متوسط"], ["high", "زیاد"], ["ultra", "فوق‌العاده"]];

export default function SettingsPanel({ settings, onChange, onClose }: Props) {
  const [tab, setTab] = useState<"video" | "controls" | "game">("video");
  const [waiting, setWaiting] = useState<Action | null>(null);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...settings, [k]: v });

  useEffect(() => {
    if (!waiting) return;
    const bind = (code: string) => {
      const keys = { ...settings.keys };
      // swap if already used by another action
      const other = (Object.keys(keys) as Action[]).find((a) => a !== waiting && keys[a] === code);
      if (other) keys[other] = keys[waiting];
      keys[waiting] = code;
      onChange({ ...settings, keys });
      setWaiting(null);
    };
    const key = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code === "Escape") setWaiting(null);
      else bind(e.code);
    };
    const mouse = (e: MouseEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      bind("Mouse" + e.button);
    };
    window.addEventListener("keydown", key, true);
    const t = setTimeout(() => window.addEventListener("mousedown", mouse, true), 50);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("mousedown", mouse, true);
    };
  }, [waiting, settings, onChange]);

  const slider = (label: string, k: "brightness" | "fov" | "sensitivity" | "volume" | "crosshairSize", min: number, max: number, step: number, fmt: (v: number) => string) => (
    <Row label={label}>
      <input type="range" min={min} max={max} step={step} value={settings[k]} onChange={(e) => set(k, Number(e.target.value))} className="w-48 accent-amber-500" dir="ltr" />
      <span className="w-14 text-left text-amber-300">{fmt(settings[k])}</span>
    </Row>
  );
  const setFx = <K extends keyof FxSettings>(k: K, v: FxSettings[K]) =>
    onChange({ ...settings, fx: { ...settings.fx, [k]: v } });
  const fxSlider = (label: string, k: "motionBlur" | "dof" | "bloom" | "grain") => (
    <Row label={label}>
      <input
        type="range" min={0} max={1} step={0.05} value={settings.fx[k]}
        onChange={(e) => setFx(k, Number(e.target.value))}
        className="w-48 accent-amber-500" dir="ltr"
      />
      <span className="w-14 text-left text-amber-300">
        {settings.fx[k] === 0 ? "خاموش" : Math.round(settings.fx[k] * 100) + "%"}
      </span>
    </Row>
  );
  const fxToggle = (label: string, k: "ssao" | "ssr" | "rays" | "lens" | "grade") => (
    <Row label={label}>
      <Btn className="w-28 !py-1" variant={settings.fx[k] ? "primary" : "ghost"} onClick={() => setFx(k, !settings.fx[k])}>
        {settings.fx[k] ? "روشن" : "خاموش"}
      </Btn>
    </Row>
  );
  const toggle = (label: string, k: "invertY" | "showFps" | "showRadar") => (
    <Row label={label}>
      <Btn className="w-28 !py-1" variant={settings[k] ? "primary" : "ghost"} onClick={() => set(k, !settings[k])}>{settings[k] ? "روشن" : "خاموش"}</Btn>
    </Row>
  );

  return (
    <div className="flex max-h-[90vh] w-[min(720px,94vw)] flex-col rounded-2xl border border-white/10 bg-zinc-900/95 p-6 text-white shadow-2xl">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-2xl font-black">⚙️ تنظیمات</h2>
        <Btn onClick={onClose} className="!py-1.5">بازگشت</Btn>
      </div>
      <div className="mb-4 flex gap-2">
        {([["video", "گرافیک و صدا"], ["controls", "دکمه‌ها"], ["game", "بازی"]] as const).map(([id, n]) => (
          <Btn key={id} variant={tab === id ? "primary" : "ghost"} onClick={() => setTab(id)} className="flex-1">{n}</Btn>
        ))}
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pe-1">
        {tab === "video" && (
          <>
            <Row label="کیفیت گرافیک">
              <div className="flex gap-1">
                {QUALITY.map(([q, n]) => (
                  <Btn key={q} className="!px-3 !py-1 text-sm" variant={settings.quality === q ? "primary" : "ghost"} onClick={() => onChange(withQuality(settings, q))}>{n}</Btn>
                ))}
              </div>
            </Row>
            <div className="px-1 text-[11px] leading-relaxed opacity-60">
              {settings.quality === "ultra"
                ? "HDR + SSAO + SSR + بلوم + موشن‌بلور + عمق میدان + نورهای حجمی + SMAA"
                : settings.quality === "high"
                  ? "HDR + SSAO + بلوم + موشن‌بلور + عمق میدان + نورهای حجمی + SMAA"
                  : settings.quality === "medium"
                    ? "HDR + بلوم + موشن‌بلور سبک + FXAA"
                    : "رندر مستقیم بدون افکت پس‌پردازش"}
              {" — هر افکت را می‌توانید جداگانه خاموش کنید."}
            </div>
            <div className="mt-2 rounded-xl border border-white/10 bg-black/20 p-2">
              <div className="mb-1 px-1 text-xs font-bold text-amber-300">افکت‌های تصویری</div>
              {fxSlider("موشن بلور", "motionBlur")}
              {fxSlider("عمق میدان (DOF)", "dof")}
              {fxSlider("بلوم / HDR", "bloom")}
              {fxSlider("نویز فیلم (Grain)", "grain")}
              {fxToggle("سایه محیطی (SSAO)", "ssao")}
              {fxToggle("بازتاب صفحه (SSR)", "ssr")}
              {fxToggle("نورهای حجمی (God rays)", "rays")}
              {fxToggle("اعوجاج رنگی و وینیت", "lens")}
              {fxToggle("گریڈینگ رنگ", "grade")}
            </div>
            {slider("روشنایی (Brightness)", "brightness", 0.5, 1.8, 0.05, (v) => Math.round(v * 100) + "%")}
            {slider("میدان دید (FOV)", "fov", 60, 100, 1, (v) => v + "°")}
            {slider("بلندی صدا", "volume", 0, 1, 0.05, (v) => Math.round(v * 100) + "%")}
            {toggle("نمایش FPS", "showFps")}
          </>
        )}
        {tab === "controls" && (
          <>
            {slider("حساسیت ماوس", "sensitivity", 0.2, 3, 0.05, (v) => v.toFixed(2))}
            {toggle("برعکس کردن محور Y", "invertY")}
            <div className="grid gap-2 sm:grid-cols-2">
              {(Object.keys(ACTION_NAMES) as Action[]).map((a) => (
                <Row key={a} label={ACTION_NAMES[a]}>
                  <Btn className="min-w-24 !px-2 !py-1 text-sm" variant={waiting === a ? "primary" : "ghost"} onClick={() => setWaiting(a)}>
                    {waiting === a ? "یک دکمه بزنید..." : keyLabel(settings.keys[a])}
                  </Btn>
                </Row>
              ))}
            </div>
          </>
        )}
        {tab === "game" && (
          <>
            <Row label="نام بازیکن">
              <input value={settings.playerName} maxLength={16} onChange={(e) => set("playerName", e.target.value)} className="w-48 rounded-lg border border-white/15 bg-black/40 px-3 py-1.5" />
            </Row>
            <Row label="رنگ نشانه (Crosshair)">
              {["#4ade80", "#22d3ee", "#facc15", "#f87171", "#ffffff"].map((c) => (
                <button key={c} onClick={() => set("crosshair", c)} style={{ background: c }} className={`h-7 w-7 rounded-full ${settings.crosshair === c ? "ring-4 ring-amber-500" : ""}`} />
              ))}
            </Row>
            {slider("اندازه نشانه", "crosshairSize", 4, 18, 1, (v) => String(v))}
            {toggle("نمایش رادار", "showRadar")}
          </>
        )}
      </div>
      <div className="mt-4 border-t border-white/10 pt-3 text-left">
        <Btn variant="danger" onClick={() => onChange({ ...DEFAULT_SETTINGS, playerName: settings.playerName })}>بازنشانی پیش‌فرض</Btn>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/5 px-3 py-2">
      <span className="text-sm text-zinc-200">{label}</span>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}
