"use client";

import { useSyncExternalStore } from "react";

interface Said { id: number; text: string; undo?: boolean }
let now: Said | null = null, count = 0, timer: ReturnType<typeof setTimeout> | undefined;
const heard = new Set<() => void>();
const set = (s: Said | null) => { now = s; for (const f of heard) f(); };

/** One plain sentence at the bottom of the screen. The newest replaces the one before. */
export function say(text: string, { undo }: { undo?: boolean } = {}) {
  clearTimeout(timer);
  set({ id: ++count, text, undo });
  timer = setTimeout(() => set(null), undo ? 6500 : 3500);
}
export const hush = () => (clearTimeout(timer), set(null));

/** Rendered once, by the shell. */
export function Toasts({ onUndo, raised }: { onUndo: () => void; /** Leaves room for a bar at the bottom. */ raised?: boolean }) {
  const said = useSyncExternalStore((f) => (heard.add(f), () => void heard.delete(f)), () => now, () => null);
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-60 flex justify-center px-4" style={{ paddingBottom: `calc(env(safe-area-inset-bottom) + ${raised ? "9rem" : "5rem"})` }}>
      {said && (
        <div key={said.id} className="arrive pointer-events-auto flex min-h-12 max-w-md items-center gap-2 rounded-(--radius-s) bg-ink py-1 pr-1.5 pl-4 text-bg shadow-xl">
          <span className="line-clamp-2 min-w-0 py-1.5">{said.text}</span>
          {said.undo && <button className="pressable min-h-10 shrink-0 rounded-(--radius-s) px-3 font-bold underline underline-offset-4" onClick={() => (hush(), onUndo())}>Undo</button>}
        </div>
      )}
    </div>
  );
}
