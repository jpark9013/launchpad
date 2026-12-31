"use client";

import { type ReactNode, useEffect, useState } from "react";
import { store } from "@/data/store";
import { Asking } from "./sheet";
import { Toasts } from "./toast";

export interface Tab { id: string; label: string; icon: ReactNode; /** A small number beside it: how many are waiting. */ count?: number }

/** Which screen is open, kept in the address, so that the back button and a reload do what's expected. */
export function useTab(tabs: readonly { id: string }[]) {
  const [tab, setTab] = useState(tabs[0]?.id ?? "");
  useEffect(() => {
    const read = () => setTab((t) => { const at = location.hash.slice(1).split("/")[0]; return tabs.some((x) => x.id === at) ? at : at ? t : (tabs[0]?.id ?? ""); });
    (read(), addEventListener("hashchange", read));
    return () => removeEventListener("hashchange", read);
  }, [tabs]);
  return [tab, (id: string) => { location.hash = id === tabs[0]?.id ? "" : id; scrollTo(0, 0); }] as const;
}

/**
 * Around every screen: the title at the top, and the main screens as tabs, under the thumb on a phone and
 * down the side of a wide window. `below` stays in view above the tabs, for the thing done most.
 */
export function Shell({ title, sub, side, tabs = [], tab, onTab, below, wide, children }: { title: ReactNode; sub?: ReactNode; /** At the right of the title: at most two buttons. */ side?: ReactNode; tabs?: readonly Tab[]; tab?: string; onTab?: (id: string) => void; below?: ReactNode; /** For boards, maps and tables, which use all the room there is. */ wide?: boolean; children: ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || (e.target as HTMLElement).closest?.("input, textarea, [contenteditable]")) return;
      (e.preventDefault(), e.shiftKey ? store.redo() : store.undo());
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  const several = tabs.length > 1, inside = wide ? "max-w-none" : "max-w-2xl";
  return (
    <div className={`min-h-dvh ${several ? "md:pl-56" : ""}`}>
      {several && (
        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/92 backdrop-blur-md md:inset-y-0 md:right-auto md:w-56 md:border-t-0 md:border-r md:px-3 md:pt-6" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          <ul className="mx-auto flex max-w-lg md:flex-col md:gap-1">
            {tabs.map((t) => (
              <li key={t.id} className="flex-1"><button aria-current={t.id === tab ? "page" : undefined} onClick={() => onTab?.(t.id)} className="group/tab flex min-h-15 w-full flex-col items-center justify-center gap-0.5 text-xs font-semibold text-soft aria-[current=page]:text-accent md:min-h-11 md:flex-row md:justify-start md:gap-3 md:rounded-(--radius-s) md:px-3 md:text-base md:hover:bg-ink/5 md:aria-[current=page]:bg-tint md:aria-[current=page]:text-ink [&_svg]:size-6 md:[&_svg]:size-5">
                <span className="relative">{t.icon}{!!t.count && <span className="absolute -top-1.5 left-3.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-accent px-1 text-[.7rem] leading-none text-on-accent tabular-nums md:hidden">{t.count > 99 ? "99+" : t.count}</span>}</span>
                {t.label}{!!t.count && <span className="ml-auto hidden text-sm tabular-nums md:inline">{t.count}</span>}
              </button></li>
            ))}
          </ul>
        </nav>
      )}
      <header className="sticky top-0 z-20 bg-bg/92 backdrop-blur-md" style={{ paddingTop: "env(safe-area-inset-top)" }}>
        <div className={`mx-auto flex min-h-16 items-center gap-2 py-2 pr-2.5 pl-5 md:pr-6 md:pl-8 ${inside}`}>
          <div className="min-w-0 flex-1"><h1 className="truncate text-2xl">{title}</h1>{sub && <div className="truncate text-sm text-soft">{sub}</div>}</div>
          {side}
        </div>
      </header>
      <main className={`mx-auto px-4 pt-2 md:px-8 ${inside}`} style={{ paddingBottom: `calc(env(safe-area-inset-bottom) + ${(several ? 5 : 2) + (below ? 5 : 0)}rem)` }}>{children}</main>
      {below && <div className={`pointer-events-none fixed inset-x-0 z-25 bg-linear-to-t from-bg via-bg/95 to-transparent pt-5 pb-3 *:pointer-events-auto md:bottom-0 md:pb-6 ${several ? "bottom-[calc(env(safe-area-inset-bottom)+3.75rem)] md:left-56" : "bottom-0"}`}><div className="mx-auto max-w-2xl px-4 md:px-8">{below}</div></div>}
      <Toasts onUndo={() => store.undo()} raised={Boolean(below)} />
      <Asking />
    </div>
  );
}
