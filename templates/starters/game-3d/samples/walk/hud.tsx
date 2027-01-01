import type { Device } from "@/engine/input";

export interface Hud {
  health: number; ammo: number; clip: number; weapon: string; reloading: boolean; left: number; aiming: boolean;
  /** Counts up with each hit, so that the mark plays again. */
  hit: number; head: boolean;
  /** Where the last shot came from, in degrees from straight ahead, and a count. */
  from: number; ouch: number;
  say: string; hint: string;
}
export const FIRST: Hud = { health: 100, ammo: 10, clip: 10, weapon: "", reloading: false, left: 0, aiming: false, hit: 0, head: false, from: 0, ouch: 0, say: "", hint: "" };

export function HudView({ hud: h, device }: { hud: Hud; device: Device }) {
  const low = h.health < 35;
  return (
    <>
      <style>{`@keyframes mark{from{opacity:1;transform:scale(1.35)}to{opacity:0;transform:scale(1)}}@keyframes fade{from{opacity:.95}to{opacity:0}}@keyframes say{0%{opacity:0;transform:translateY(8px)}12%,75%{opacity:1;transform:none}100%{opacity:0}}`}</style>
      <div className="absolute inset-0 transition-opacity duration-300" style={{ opacity: low ? 0.85 : 0, boxShadow: "inset 0 0 140px 40px rgb(190 20 20 / .75)" }} />
      <svg viewBox="-20 -20 40 40" className="absolute left-1/2 top-1/2 size-10 -translate-1/2" stroke="white" strokeWidth={2} strokeLinecap="round" style={{ filter: "drop-shadow(0 0 1px #000)" }} aria-hidden>
        {h.aiming ? <circle r={2} fill="white" stroke="none" /> : [0, 90, 180, 270].map((a) => <path key={a} d="M0-6v-6" transform={`rotate(${a})`} />)}
      </svg>
      {h.hit > 0 && <svg key={h.hit} viewBox="-20 -20 40 40" className="absolute left-1/2 top-1/2 -ml-6 -mt-6 size-12" stroke={h.head ? "#ffd23e" : "white"} strokeWidth={2.5} strokeLinecap="round" style={{ animation: "mark .28s forwards" }} aria-hidden>{[45, 135, 225, 315].map((a) => <path key={a} d="M0-8v-6" transform={`rotate(${a})`} />)}</svg>}
      {h.ouch > 0 && <div key={h.ouch} className="absolute left-1/2 top-1/2 -ml-36 -mt-36 size-72" style={{ animation: "fade 1.1s forwards", rotate: `${h.from}deg` }}><div className="mx-auto h-3 w-28 rounded-[100%] bg-red-500 blur-[1px]" /></div>}
      {h.say && <p key={h.say} className="absolute inset-x-4 top-[22%] text-center text-3xl font-black drop-shadow-lg" style={{ animation: "say 2.6s forwards" }}>{h.say}</p>}
      {h.hint && <p className="absolute left-1/2 top-[34%] w-max max-w-[88%] -translate-x-1/2 rounded-full bg-black/55 px-4 py-2 text-center text-base">{h.hint}</p>}
      <div className="absolute left-0 top-0 flex items-center gap-4" style={{ padding: "calc(env(safe-area-inset-top) + var(--meter) + 14px) 0 0 calc(env(safe-area-inset-left) + 16px)" }}>
        <div className="w-40" role="meter" aria-label="Health" aria-valuenow={Math.round(h.health)}><div className="h-3.5 overflow-hidden rounded-full bg-black/45"><div className="h-full rounded-full transition-[width] duration-150" style={{ width: `${h.health}%`, background: low ? "#ff4d4d" : "#5fe08a" }} /></div></div>
        <p className="font-bold drop-shadow">{h.left} left</p>
      </div>
      <div className={`absolute text-right drop-shadow-lg ${device === "touch" ? "left-0 top-11 !text-left" : "bottom-0 right-0"}`} style={{ padding: device === "touch" ? "calc(env(safe-area-inset-top) + var(--meter) + 2px) 0 0 calc(env(safe-area-inset-left) + 16px)" : "0 28px 22px 0" }}>
        <p className={device === "touch" ? "text-lg font-black" : "text-5xl font-black tabular-nums"}>{h.reloading ? "Reloading" : <>{h.ammo}<span className="text-[0.5em] text-white/70"> / {h.clip}</span></>}</p>
        <p className="font-semibold text-white/80">{h.weapon}</p>
      </div>
    </>
  );
}
