import type { Device } from "@/engine/input";

export interface Hud {
  speed: number; time: string; stage: number; stages: number; place: number; racers: number; practice: boolean;
  /** Against your best run at the last stage: "-0.42". */
  split: string;
  /** What the gate ahead asks for, in km/h, or 0. */
  gate: number;
  say: string; hint: string;
}
export const FIRST: Hud = { speed: 0, time: "0:00.0", stage: 1, stages: 1, place: 1, racers: 1, practice: false, split: "", gate: 0, say: "", hint: "" };
export const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

export function HudView({ hud: h, device }: { hud: Hud; device: Device }) {
  const touch = device === "touch", enough = h.speed >= h.gate;
  return (
    <>
      <style>{`@keyframes say{0%{opacity:0}10%,75%{opacity:1}100%{opacity:0}}`}</style>
      <svg viewBox="-5 -5 10 10" className="absolute left-1/2 top-1/2 size-2 -translate-1/2" aria-hidden><circle r={3.4} fill="white" stroke="black" strokeOpacity={0.6} /></svg>
      <div className="absolute left-3 top-3 rounded-lg bg-black/55 px-3 py-2" style={{ margin: "calc(env(safe-area-inset-top) + var(--meter)) 0 0 env(safe-area-inset-left)" }}>
        <p className="text-3xl font-black tabular-nums leading-none">{h.practice ? "Practice" : h.time}</p>
        <p className="mt-1.5 font-semibold tabular-nums text-white/85">Stage {h.stage} of {h.stages}{h.racers > 1 && `, place ${h.place} of ${h.racers}`}</p>
        {h.split && <p className="font-bold tabular-nums" style={{ color: h.split.startsWith("-") ? "#7ff0a3" : "#ffb3a1" }}>{h.split} s {h.split.startsWith("-") ? "ahead of" : "behind"} your best</p>}
      </div>
      <div className={`absolute inset-x-0 text-center ${touch ? "top-[calc(17%+var(--meter))]" : "bottom-8"}`}>
        <p className={`mx-auto w-max rounded-lg bg-black/55 px-4 py-2 font-black tabular-nums leading-none ${touch ? "text-3xl" : "text-5xl"}`}>{h.speed}<span className="ml-1.5 text-base font-bold">km/h</span></p>
        {h.gate > 0 && <p className="mx-auto mt-2 w-max rounded-lg bg-black/55 px-3 py-1 font-bold">{enough ? "Fast enough for the gate" : `The gate wants ${h.gate}`}</p>}
      </div>
      {h.say && <p key={h.say} className="absolute left-1/2 top-[calc(30%+var(--meter))] w-max max-w-[90%] -translate-x-1/2 text-balance rounded-lg bg-black/55 px-4 py-2 text-center text-2xl font-black" style={{ animation: "say 2.4s forwards" }}>{h.say}</p>}
      {h.hint && <p className="absolute left-1/2 top-[calc(38%+var(--meter))] w-max max-w-[88%] -translate-x-1/2 rounded-lg bg-black/60 px-4 py-2 text-center">{h.hint}</p>}
    </>
  );
}
