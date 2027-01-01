import { loadLocal, saveLocal } from "@/common/local-store";

export interface Settings { effects: number; music: number; muted: boolean; sensitivity: number; invert: boolean; calm: boolean; quality: "auto" | "low" | "high"; /** What the performance display shows. */ display: "off" | "rate" | "full" }
const FIRST: Settings = { effects: 0.8, music: 0.5, muted: false, sensitivity: 1, invert: false, calm: false, quality: "auto", display: "off" };
const KEY = "__APP_SLUG__";
const plain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What an older version saved is kept and gets today's defaults for whatever is new. */
export const loadSettings = (): Settings => {
  const { rate, ...kept } = loadLocal<Partial<Settings> & { rate?: boolean }>(`${KEY}:settings`, {}, plain); // `rate` was a tick once
  const calm = kept.calm ?? matchMedia("(prefers-reduced-motion: reduce)").matches;
  return { ...FIRST, display: rate ? "rate" : "off", ...kept, calm };
};
export const saveSettings = (s: Settings) => saveLocal(`${KEY}:settings`, s);
/** Bests, unlocked levels, coins: anything that should still be there tomorrow. */
export const loadProgress = <T extends object>(first: T): T => ({ ...first, ...loadLocal<Partial<T>>(`${KEY}:progress`, {}, plain) });
export const saveProgress = (p: object) => saveLocal(`${KEY}:progress`, p);
