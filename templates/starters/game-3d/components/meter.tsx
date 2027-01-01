import type { Drawn, Reading } from "@/common/perf-meter";

/** What the performance display shows: the last few seconds, the last frame, and the rate measured before the game began. */
export interface Measured extends Reading, Required<Drawn> { screen: number }
export const NOTHING: Measured = { fps: 0, low: 0, work: 0, could: 0, calls: 0, triangles: 0, detail: 1, width: 0, height: 0, screen: 60 };
/** The room it takes, which everything at the top of the screen leaves it through var(--meter). */
export const ROOM = { off: "0px", rate: "1.9rem", full: "6.6rem" };

const short = (n: number) => (n < 1e4 ? String(n) : n < 1e6 ? `${Math.round(n / 1e3)}k` : `${(n / 1e6).toFixed(1)}M`);

/** At the top left, as wide whatever the numbers are, so nothing moves when they change. */
export function Meter({ of: m, full }: { of: Measured; full: boolean }) {
  const rows: [string, string][] = [
    ["Frames / s", m.fps.toFixed(0)], ["Draw calls", short(m.calls)],
    ["Slowest 1%", m.low.toFixed(0)], ["Triangles", short(m.triangles)],
    ["Work", `${m.work.toFixed(1)} ms`], ["Detail", `${Math.round(m.detail * 100)}%`],
    ["Work allows", m.could > 999 ? "999+" : m.could.toFixed(0)], ["Screen", `${m.screen}${m.screen >= 144 ? "+" : ""} Hz`],
  ];
  return (
    <div className="pointer-events-none absolute left-0 top-0 z-20" style={{ padding: "calc(env(safe-area-inset-top) + 10px) 0 0 calc(env(safe-area-inset-left) + 12px)" }}>
      {full ? (
        <dl className="grid w-[16.4rem] grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] gap-x-2 whitespace-nowrap rounded-md bg-black/70 px-2 py-1.5 text-xs leading-[1.05rem] tabular-nums">
          {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-white/75">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>)}
          <dt className="text-white/75">Pixels</dt><dd className="col-span-3 text-right font-semibold">{m.width} x {m.height}</dd>
        </dl>
      ) : <p className="w-40 rounded-md bg-black/70 px-2 py-0.5 text-center text-xs leading-[1.05rem] tabular-nums"><b className="inline-block w-7 text-right">{m.fps.toFixed(0)}</b> frames a second</p>}
    </div>
  );
}
