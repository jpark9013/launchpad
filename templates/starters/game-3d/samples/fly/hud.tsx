import type { Device } from "@/engine/input";

export interface Hud {
  todo: string; far: number; done: number; goals: number; left: number; planes: number; speed: number; high: number; low: boolean; say: string; hint: string;
  /** "drop now" while a parcel would land where it should. */
  ready: boolean;
}
export const FIRST: Hud = { todo: "", far: 0, done: 0, goals: 1, left: 0, planes: 3, speed: 0, high: 0, low: false, say: "", hint: "", ready: false };
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function HudView({ hud: h, device }: { hud: Hud; device: Device }) {
  const touch = device === "touch", hurry = h.left < 20;
  return (
    <>
      <style>{`@keyframes say{0%{opacity:0;transform:translateY(8px)}12%,75%{opacity:1;transform:none}100%{opacity:0}}`}</style>
      <div className="absolute left-0 top-0 drop-shadow-lg" style={{ padding: "calc(env(safe-area-inset-top) + var(--meter) + 12px) 0 0 calc(env(safe-area-inset-left) + 16px)" }}>
        <p className={`text-4xl font-black tabular-nums leading-none ${hurry ? "text-[#ff7a6b]" : ""}`}>{clock(h.left)}</p>
        <p className="mt-1.5 font-bold">{h.planes} {h.planes === 1 ? "plane" : "planes"} left</p>
      </div>
      <div className={`absolute inset-x-0 mx-auto w-max max-w-[92%] text-center drop-shadow-lg ${touch ? "top-32 landscape:top-3" : "top-4"}`} style={{ marginTop: touch ? "calc(env(safe-area-inset-top) + var(--meter))" : "env(safe-area-inset-top)" }}>
        <p className={`font-black ${touch ? "text-xl" : "text-2xl"}`}>{h.todo}</p>
        <p className="font-semibold tabular-nums text-white/90">{h.far >= 1000 ? `${(h.far / 1000).toFixed(1)} km` : `${h.far} m`}<span className="mx-2 text-white/50">|</span>{h.done} of {h.goals} done</p>
      </div>
      {h.ready && <p className="absolute inset-x-0 top-[30%] text-center text-3xl font-black text-[#ffe08a] drop-shadow-lg">Drop now</p>}
      {h.hint && !h.ready && <p className="absolute left-1/2 top-[32%] w-max max-w-[88%] -translate-x-1/2 rounded-full bg-black/55 px-4 py-2 text-center text-base">{h.hint}</p>}
      {h.say && <p key={h.say} className="absolute inset-x-4 top-[24%] text-center text-3xl font-black drop-shadow-lg" style={{ animation: "say 2.4s forwards" }}>{h.say.split("#")[0]}</p>}
      <dl className={`absolute flex gap-6 text-right drop-shadow-lg ${touch ? "right-4 top-16 !gap-4" : "bottom-5 right-7"}`} style={touch ? { marginTop: "calc(env(safe-area-inset-top) + var(--meter))", marginRight: "env(safe-area-inset-right)" } : undefined}>
        {([["Speed", h.speed, "km/h", false], ["Height", h.high, "m", h.low]] as const).map(([name, v, unit, warn]) => <div key={name} className={warn ? "text-[#ff8b7d]" : ""}><dt className="text-sm font-semibold">{name}</dt><dd className={`font-black tabular-nums leading-none ${touch ? "text-xl" : "text-4xl"}`}>{v}<span className="ml-1 text-sm font-bold">{unit}</span></dd></div>)}
      </dl>
    </>
  );
}
