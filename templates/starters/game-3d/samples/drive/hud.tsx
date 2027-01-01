import type { Device } from "@/engine/input";

export interface Hud {
  speed: number; lap: number; laps: number; place: number; time: string; best: string; charge: number; boosting: boolean; say: string; big: string;
  /** The map: its outline, and where everyone is as "x,y" pairs with yours first. */
  map: string; box: string; dots: string;
}
export const FIRST: Hud = { speed: 0, lap: 1, laps: 1, place: 4, time: "0:00.0", best: "", charge: 0, boosting: false, say: "", big: "", map: "", box: "0 0 1 1", dots: "" };
export const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const ORDER = ["", "1st", "2nd", "3rd", "4th"];
const COLORS = ["#ffd23e", "#c08bff", "#ff6b5e", "#5fd68a"];
/** What stands at the top leaves room for the notch and the performance display. */
const TOP = "calc(env(safe-area-inset-top) + var(--meter)) env(safe-area-inset-right) 0 env(safe-area-inset-left)";

export function HudView({ hud: h, device }: { hud: Hud; device: Device }) {
  const side = "calc(env(safe-area-inset-left) + 16px)", unit = Number(h.box.split(" ")[2]) / 100;
  return (
    <>
      <style>{`@keyframes pop{from{opacity:0;transform:scale(1.7)}25%{opacity:1;transform:none}to{opacity:0;transform:scale(.9)}}@keyframes say{0%{opacity:0}12%,75%{opacity:1}100%{opacity:0}}`}</style>
      <div className="absolute left-0 top-0 flex items-start gap-4 drop-shadow-lg" style={{ padding: `calc(env(safe-area-inset-top) + var(--meter) + 12px) 0 0 ${side}` }}>
        <p className="text-5xl font-black leading-none">{ORDER[h.place]}</p>
        <div className="font-bold tabular-nums leading-snug"><p>Lap {h.lap} of {h.laps}</p><p>{h.time}</p>{h.best && <p className="text-sm text-white/80">Best {h.best}</p>}</div>
      </div>
      {h.map && (
        <svg viewBox={h.box} className={`absolute overflow-visible drop-shadow ${device === "touch" ? "left-4 top-24 size-24 short:left-64 short:top-3" : "bottom-5 left-5 size-40"}`} style={device === "touch" ? { margin: TOP } : undefined} aria-hidden>
          <path d={h.map} fill="none" stroke="#000" strokeOpacity={0.5} strokeWidth={unit * 9} strokeLinejoin="round" /><path d={h.map} fill="none" stroke="#fff" strokeWidth={unit * 5} strokeLinejoin="round" />
          {h.dots.split(" ").filter(Boolean).map((d, i) => { const [x, y] = d.split(","); return <circle key={i} cx={x} cy={y} r={unit * (i ? 5 : 7)} fill={COLORS[i]} stroke="#111" strokeWidth={unit * 1.5} />; }).reverse()}
        </svg>
      )}
      <div className={`absolute text-right drop-shadow-lg ${device === "touch" ? "right-4 top-16" : "bottom-5 right-7"}`} style={device === "touch" ? { margin: TOP } : undefined}>
        <p className={`font-black tabular-nums leading-none ${device === "touch" ? "text-3xl" : "text-6xl"}`}>{h.speed}<span className="ml-1 text-base font-bold">km/h</span></p>
        <div className="ml-auto mt-2 h-2.5 w-32 overflow-hidden rounded-full bg-black/45" role="meter" aria-label="Boost" aria-valuenow={Math.round(h.charge * 100)}><div className="h-full rounded-full" style={{ width: `${h.boosting ? 100 : h.charge * 100}%`, background: h.boosting ? "#7de3ff" : h.charge > 0.3 ? "#ffb52e" : "#ffffff" }} /></div>
      </div>
      {h.big && <p key={h.big} className="absolute inset-x-0 top-[24%] text-center text-8xl font-black drop-shadow-xl" style={{ animation: "pop 1s forwards" }}>{h.big}</p>}
      {h.say && <p key={h.say} className="absolute inset-x-4 top-[24%] text-center text-3xl font-black drop-shadow-lg" style={{ animation: "say 2.4s forwards" }}>{h.say}</p>}
    </>
  );
}
