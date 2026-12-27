import type { ButtonHTMLAttributes } from "react";
import { cn } from "../utils/cn";
import { sound } from "../game/audio";

export function Btn({ className, variant = "ghost", onClick, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" }) {
  return (
    <button
      {...p}
      onClick={(e) => {
        sound.click();
        e.currentTarget.blur();
        onClick?.(e);
      }}
      className={cn(
        "rounded-lg border px-5 py-2.5 font-bold transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40",
        variant === "primary" && "border-amber-300 bg-amber-500 text-black hover:bg-amber-400",
        variant === "ghost" && "border-white/15 bg-white/5 text-white hover:border-amber-400/60 hover:bg-white/10",
        variant === "danger" && "border-red-400/40 bg-red-500/15 text-red-200 hover:bg-red-500/30",
        className,
      )}
    />
  );
}
