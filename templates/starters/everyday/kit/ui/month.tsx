"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { IconButton } from "./controls";

/** Days are kept as "2026-03-09": a birthday or a due date is the same day wherever you are, which a moment in time isn't. */
export const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const dateOf = (day: string) => { const [y, m, d] = day.split("-").map(Number); return new Date(y, m - 1, d); };
export const today = () => dayOf(new Date());
export const daysFrom = (day: string, n: number) => { const d = dateOf(day); d.setDate(d.getDate() + n); return dayOf(d); };
/** "Today", "Tomorrow", "Friday", "9 Mar". */
export function sayDay(day: string, now = today()) {
  const n = Math.round((dateOf(day).getTime() - dateOf(now).getTime()) / 86400_000);
  if (Math.abs(n) <= 1) { const w = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(n, "day"); return w[0].toUpperCase() + w.slice(1); }
  return dateOf(day).toLocaleDateString(undefined, n > 1 && n < 7 ? { weekday: "long" } : { day: "numeric", month: "short", ...(day.slice(0, 4) !== now.slice(0, 4) && { year: "numeric" }) });
}
const locale = () => (typeof navigator === "undefined" ? "en" : navigator.language);
/** Sunday is 0. Depends on where the person is. */
const firstDay = () => { try { const l = new Intl.Locale(locale()) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } }; return (l.getWeekInfo?.() ?? l.weekInfo)!.firstDay % 7; } catch { return 1; } };

/** A month to pick a day from. `mark` puts something small under a day: dots, a number, a face. */
export function Month({ value, onPick, mark }: { value?: string; onPick: (day: string) => void; mark?: (day: string) => ReactNode }) {
  const [at, setAt] = useState(() => (value ?? today()).slice(0, 7));
  const [y, m] = at.split("-").map(Number), first = new Date(y, m - 1, 1), lead = (first.getDay() - firstDay() + 7) % 7, days = new Date(y, m, 0).getDate(), now = today();
  const go = (n: number) => setAt(dayOf(new Date(y, m - 1 + n, 1)).slice(0, 7));
  return (
    <div>
      <div className="mb-2 flex items-center">
        <h2 className="flex-1 pl-2 text-lg">{first.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
        <IconButton label="Earlier month" onClick={() => go(-1)}><ChevronLeft /></IconButton><IconButton label="Later month" onClick={() => go(1)}><ChevronRight /></IconButton>
      </div>
      <div className="grid grid-cols-7 gap-y-1 text-center">
        {Array.from({ length: 7 }, (_, i) => <span key={i} className="pb-1 text-xs font-semibold text-soft">{new Date(2024, 0, 7 + ((firstDay() + i) % 7)).toLocaleDateString(undefined, { weekday: "short" })}</span>)}
        {Array.from({ length: days }, (_, i) => {
          const day = `${at}-${String(i + 1).padStart(2, "0")}`;
          return <button key={day} style={i ? undefined : { gridColumnStart: lead + 1 }} aria-pressed={day === value} aria-label={dateOf(day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })} aria-current={day === now ? "date" : undefined} onClick={() => onPick(day)} className="pressable flex min-h-12 flex-col items-center gap-0.5 rounded-(--radius-s) pt-2 font-medium tabular-nums hover:bg-ink/6 aria-pressed:!bg-accent aria-pressed:text-on-accent aria-[current=date]:bg-tint aria-[current=date]:font-bold">{i + 1}<span className="flex h-2 items-center gap-0.5 text-[.65rem] leading-none">{mark?.(day)}</span></button>;
        })}
      </div>
    </div>
  );
}
