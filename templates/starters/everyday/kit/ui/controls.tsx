"use client";

import { Switch as Base } from "@base-ui/react/switch";
import { Check, LoaderCircle, Minus, Plus, X } from "lucide-react";
import { type ComponentProps, type ReactNode, useId, useLayoutEffect, useRef } from "react";

const LOOK = {
  main: "bg-accent text-on-accent font-bold enabled:hover:brightness-110",
  soft: "bg-tint text-ink font-semibold enabled:hover:brightness-97",
  plain: "font-semibold enabled:hover:bg-ink/6",
  bad: "bg-bad text-bg font-bold enabled:hover:brightness-110",
};
/** `main` is for the one thing a screen is about; there's at most one of it in view. */
export function Button({ look = "soft", busy, className = "", children, ...rest }: ComponentProps<"button"> & { look?: keyof typeof LOOK; busy?: boolean }) {
  return <button type="button" {...rest} disabled={rest.disabled || busy} className={`pressable inline-flex min-h-11 items-center justify-center gap-2 rounded-(--radius-s) px-4 text-center leading-tight disabled:opacity-45 ${LOOK[look]} ${className}`}>{busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}{children}</button>;
}
/** A button that is only a picture says what it does through `label`. */
export function IconButton({ label, className = "", children, ...rest }: ComponentProps<"button"> & { label: string }) {
  return <button type="button" aria-label={label} title={label} {...rest} className={`pressable grid size-11 shrink-0 place-items-center rounded-full enabled:hover:bg-ink/6 disabled:opacity-40 [&_svg]:size-5.5 ${className}`}>{children}</button>;
}

const FIELD = "block w-full rounded-(--radius-s) border border-line bg-surface text-base text-ink placeholder:text-soft/85 focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent aria-invalid:border-bad";
/** A label, its field, and beside it what's wrong or what it's for. */
export function Field({ label, wrong, hint, children }: { label: ReactNode; wrong?: string; hint?: ReactNode; children: (p: { id: string; "aria-invalid"?: true; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId(), about = wrong || hint ? `${id}-about` : undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-semibold">{label}</label>
      {children({ id, "aria-invalid": wrong ? true : undefined, "aria-describedby": about })}
      {about && <p id={about} role={wrong ? "alert" : undefined} className={`mt-1.5 text-sm ${wrong ? "font-medium text-bad" : "text-soft"}`}>{wrong || hint}</p>}
    </div>
  );
}
export const Input = ({ className = "", ...rest }: ComponentProps<"input">) => <input {...rest} className={`${FIELD} min-h-12 px-3.5 ${className}`} />;
/** The phone's own list to choose from, which is quicker than any made here. */
export const Select = ({ className = "", ...rest }: ComponentProps<"select">) => <select {...rest} className={`${FIELD} min-h-12 px-3 ${className}`} />;
/** Grows with what's written in it. */
export function TextArea({ className = "", rows = 3, ...rest }: ComponentProps<"textarea">) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { const e = ref.current!; (e.style.height = "auto", e.style.height = `${e.scrollHeight + 2}px`); }, [rest.value]);
  return <textarea ref={ref} rows={rows} {...rest} className={`${FIELD} resize-none px-3.5 py-2.5 ${className}`} />;
}
/** A few choices side by side, with one chosen. For more than four, use Select. */
export function Choose<T extends string>({ label, value, options, onChange, className = "" }: { label: string; value: T; options: readonly (readonly [T, ReactNode])[]; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={`flex gap-1 rounded-(--radius-s) bg-ink/7 p-1 ${className}`}>
      {options.map(([v, text]) => <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)} className="pressable min-h-10 min-w-0 flex-1 rounded-[calc(var(--radius-s)*.75)] px-3 font-semibold text-soft aria-checked:bg-raised aria-checked:text-ink aria-checked:shadow-sm">{text}</button>)}
    </div>
  );
}
/** Words that switch something on or off in what's shown. */
export const Chip = ({ on, children, ...rest }: ComponentProps<"button"> & { on?: boolean }) => <button type="button" aria-pressed={on} {...rest} className="pressable inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 font-medium aria-pressed:border-transparent aria-pressed:bg-ink aria-pressed:text-bg">{children}</button>;
export function Switch({ label, hint, on, onChange }: { label: ReactNode; hint?: ReactNode; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
      <span><span className="block font-medium">{label}</span>{hint && <span className="block text-sm text-soft">{hint}</span>}</span>
      <Base.Root checked={on} onCheckedChange={onChange} className="relative h-7 w-12 shrink-0 rounded-full bg-ink/25 transition-colors data-checked:bg-accent"><Base.Thumb className="block size-5.5 translate-x-0.75 rounded-full bg-white shadow transition-transform data-checked:translate-x-5.75" /></Base.Root>
    </label>
  );
}
/** The tick at the start of a row. The whole square around it can be pressed. */
export function Tick({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className="group/tick grid size-12 shrink-0 place-items-center">
      <span className="grid size-6.5 place-items-center rounded-full border-2 border-soft/70 text-on-accent transition group-hover/tick:border-accent group-aria-checked/tick:border-accent group-aria-checked/tick:bg-accent group-active/tick:scale-85"><Check className="size-4 scale-0 stroke-[3.5] transition-transform group-aria-checked/tick:scale-100" aria-hidden /></span>
    </button>
  );
}
export function Stepper({ label, value, min = 0, max = 999, onChange }: { label: string; value: number; min?: number; max?: number; onChange: (v: number) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex items-center rounded-full bg-ink/7">
      <IconButton label={`Less: ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus /></IconButton>
      <output className="min-w-8 text-center font-bold tabular-nums">{value}</output>
      <IconButton label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus /></IconButton>
    </div>
  );
}
export function Search({ value, onChange, label = "Search" }: { value: string; onChange: (v: string) => void; label?: string }) {
  return (
    <div className="relative">
      <Input type="search" aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} enterKeyHint="search" className="pr-12 [&::-webkit-search-cancel-button]:hidden" />
      {value && <IconButton label="Clear the search" className="absolute top-0.5 right-0.5" onClick={() => onChange("")}><X /></IconButton>}
    </div>
  );
}
