"use client";

import { ImagePlus, LoaderCircle, Trash2, X } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { addPhoto, usePhoto } from "@/data/photos";
import { IconButton } from "./controls";
import { say } from "./toast";

/** What an empty screen says: what goes here, and the button that starts it. */
export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center px-6 py-14 text-center">
      {icon && <span className="mb-5 grid size-18 place-items-center rounded-(--radius) bg-tint text-accent [&_svg]:size-9" aria-hidden>{icon}</span>}
      <h2 className="text-2xl">{title}</h2>
      {children && <p className="mt-2 text-soft">{children}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
export const Waiting = ({ rows = 5 }: { rows?: number }) => <div role="status" aria-label="Loading" className="space-y-2.5">{Array.from({ length: rows }, (_, i) => <div key={i} className="h-(--row) animate-pulse rounded-(--radius-s) bg-ink/6" style={{ animationDelay: `${i * 90}ms` }} />)}</div>;

const initials = (name: string) => { const w = name.trim().split(/\s+/); return ((w[0]?.[0] ?? "?") + (w.length > 1 ? w.at(-1)![0] : "")).toUpperCase(); };
/** The same person always has the same colour. */
const hue = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
export function Avatar({ id, name, size = 32, here }: { id: string; name: string; size?: number; /** Whether they have the app open now. */ here?: boolean }) {
  return (
    <span title={name} className="relative inline-grid shrink-0 place-items-center rounded-full font-bold" style={{ width: size, height: size, fontSize: size * 0.4, background: `oklch(.86 .08 ${hue(id)})`, color: `oklch(.3 .09 ${hue(id)})` }}>
      <span aria-hidden>{initials(name)}</span><span className="sr-only">{name}{here ? ", here now" : ""}</span>
      {here && <span className="absolute -right-0.5 -bottom-0.5 size-[34%] rounded-full border-2 border-bg bg-[#2ea043]" />}
    </span>
  );
}
export const Avatars = ({ people, most = 4, size = 28 }: { people: { id: string; name: string; here?: boolean }[]; most?: number; size?: number }) => (
  <span className="flex items-center -space-x-2">{people.slice(0, most).map((p) => <span key={p.id} className="rounded-full ring-2 ring-bg"><Avatar {...p} size={size} /></span>)}{people.length > most && <span className="pl-3 text-sm font-semibold text-soft">+{people.length - most}</span>}</span>
);

export function Photo({ id, alt, className = "" }: { id: string; alt: string; className?: string }) {
  const url = usePhoto(id), [failed, setFailed] = useState("");
  if (url === null || (url && failed === url)) return <span className={`grid place-items-center bg-ink/6 p-3 text-center text-sm text-soft ${className}`}>This picture can't be shown right now.</span>;
  return url ? <img src={url} alt={alt} onError={() => setFailed(url)} className={`object-cover ${className}`} /> : <span className={`block animate-pulse bg-ink/6 ${className}`} />;
}
/** Adds, shows and takes away one picture. `value` is the id that goes into the field. */
export function PhotoField({ value, onChange, alt, label = "Add a photo" }: { value: string | null | undefined; onChange: (id: string | null) => void; alt: string; label?: string }) {
  const file = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  const pick = async (f?: File) => {
    if (!f) return;
    setBusy(true);
    try { onChange(await addPhoto(f)); } catch (e) { say((e as Error).message); } finally { (setBusy(false), (file.current!.value = "")); }
  };
  return (
    <div>
      <input ref={file} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void pick(e.target.files?.[0])} />
      {value ? (
        <div className="relative overflow-hidden rounded-(--radius-s)"><Photo id={value} alt={alt} className="max-h-80 min-h-32 w-full" /><IconButton label="Take the photo away" className="absolute top-2 right-2 bg-black/60 text-white" onClick={() => onChange(null)}><Trash2 /></IconButton></div>
      ) : (
        <button type="button" disabled={busy} onClick={() => file.current!.click()} className="pressable flex min-h-14 w-full items-center justify-center gap-2.5 rounded-(--radius-s) border-2 border-dashed border-line font-semibold text-soft hover:border-accent hover:text-ink">{busy ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <ImagePlus className="size-5" aria-hidden />}{busy ? "Making it smaller…" : label}</button>
      )}
    </div>
  );
}
/** One photo over the whole screen. */
export function PhotoView({ id, alt, close }: { id: string; alt: string; close: () => void }) {
  return <div role="dialog" aria-modal aria-label={alt} className="fixed inset-0 z-80 grid place-items-center bg-black/92" onClick={close} onKeyDown={(e) => e.key === "Escape" && close()}><Photo id={id} alt={alt} className="max-h-dvh max-w-full !object-contain" /><IconButton autoFocus label="Close" className="absolute top-3 right-3 bg-black/60 text-white" onClick={close}><X /></IconButton></div>;
}

/** "3 minutes ago", and the day once that's clearer. */
export function when(at: number, now = Date.now()) {
  const s = (now - at) / 1000, r = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (s < 45) return "just now";
  if (s < 3600) return r.format(-Math.round(s / 60), "minute");
  if (s < 86400) return r.format(-Math.round(s / 3600), "hour");
  return new Date(at).toLocaleDateString(undefined, s < 6 * 86400 ? { weekday: "long" } : { day: "numeric", month: "short", ...(new Date(at).getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) });
}
