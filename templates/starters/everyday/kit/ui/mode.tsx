"use client";

import { useSyncExternalStore } from "react";
import { Choose } from "./controls";

type Mode = "" | "light" | "dark";
const heard = new Set<() => void>();
const now = (): Mode => (document.documentElement.dataset.mode as Mode) ?? "";
const set = (m: Mode) => {
  try { m ? localStorage.setItem("mode", m) : localStorage.removeItem("mode"); } catch { /* it holds until the app is closed */ }
  if (m) document.documentElement.dataset.mode = m; else delete document.documentElement.dataset.mode;
  for (const f of heard) f();
};
/** Light, dark, or as the device has it. */
export function ModeChoice() {
  const mode = useSyncExternalStore((f) => (heard.add(f), () => void heard.delete(f)), now, () => "" as Mode);
  return <Choose label="Light or dark" value={mode} onChange={set} options={[["", "Automatic"], ["light", "Light"], ["dark", "Dark"]]} />;
}
