"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { screenRate, startLoop } from "@/common/game-loop";
import { PerfMeter } from "@/common/perf-meter";
import type { Device, Input } from "@/engine/input";
import { promptFor } from "@/engine/input";
import type { Difficulty, Kit, Result, Running } from "@/engine/game";
import { loadProgress, loadSettings, saveProgress, saveSettings, type Settings } from "@/engine/save";
import { game } from "@/game";
import { type Measured, Meter, NOTHING, ROOM } from "./meter";
import { Touch } from "./touch";

type Hud = typeof game.first;
type Screen = "menu" | "playing" | "paused" | "over";
interface Progress { open: number; level: number; difficulty: Difficulty; pick: number }
const FIRST: Progress = { open: 1, level: 0, difficulty: "normal", pick: 0 };
/** What F3 goes to from each. */
const NEXT = { off: "rate", rate: "full", full: "off" } as const;

/** What runs outside React, from the first frame until the page is left. */
interface Machine { input: Input; play(p: Progress): Promise<void>; go(): void; /** Stops the game. In the menu the level turns behind it. */ hold(menu: boolean): void; apply(s: Settings): void; dispose(): void }

export function GameScreen({ name }: { name: string }) {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), machine = useRef<Machine | null>(null);
  const [screen, setScreen] = useState<Screen>("menu");
  const [loaded, setLoaded] = useState(0);
  const [failed, setFailed] = useState("");
  const [hud, setHud] = useState<Hud>(game.first);
  const [result, setResult] = useState<Result | null>(null);
  const [device, setDevice] = useState<Device>("keys");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [progress, setProgress] = useState<Progress>(FIRST);
  const [measured, setMeasured] = useState<Measured>(NOTHING);
  const [limit, setLimit] = useState("");
  const [panel, setPanel] = useState<"settings" | "help" | null>(null);

  const pause = useCallback(() => setScreen((s) => (s === "playing" ? "paused" : s)), []);

  useEffect(() => {
    let gone = false;
    const kept = loadSettings(), was = loadProgress(FIRST);
    if (!game.levels[was.level] || (!game.open && was.level >= was.open)) was.level = 0;
    if (!game.pick?.options[was.pick]) was.pick = 0;
    (setSettings(kept), setProgress(was));
    // Engines need a browser, so they arrive after the page has.
    void build(canvas.current!, box.current!, kept, {
      hud: (part) => setHud((h) => (Object.keys(part).some((k) => h[k as keyof Hud] !== part[k as keyof Hud]) ? { ...h, ...part } : h)),
      over: (r) => {
        (setResult(r), setScreen("over"));
        if (r.won) setProgress((p) => { const next = { ...p, open: Math.min(game.levels.length, Math.max(p.open, p.level + 2)) }; saveProgress(next); return next; });
      },
      pause, device: setDevice, measured: setMeasured, screen: (n) => !gone && setLimit(limitOf(n)),
      display: () => setSettings((s) => { if (!s) return s; const next = { ...s, display: NEXT[s.display] }; (saveSettings(next), machine.current?.apply(next)); return next; }),
      loaded: (n) => !gone && setLoaded(n),
    }, was, () => gone).then((m) => {
      if (!m) return;
      if (gone) return m.dispose();
      machine.current = m;
      (setDevice(m.input.device), setLoaded(1));
    }, (e: Error) => { if (!gone) (console.error(e), setFailed(/webgl/i.test(e.message) ? "This browser can't draw 3D. Try another one, or turn on hardware acceleration." : "The game couldn't be loaded. Check your connection and try again.")); });
    const hide = () => { if (document.hidden) pause(); };
    document.addEventListener("visibilitychange", hide);
    return () => { (gone = true, document.removeEventListener("visibilitychange", hide), machine.current?.dispose(), (machine.current = null)); };
  }, [pause]);

  useEffect(() => { if (screen === "playing") machine.current?.go(); else machine.current?.hold(screen === "menu"); }, [screen]);

  const choose = (part: Partial<Progress>) => {
    const next = { ...progress, ...part };
    (setProgress(next), saveProgress(next));
    return machine.current?.play(next);
  };
  const play = async (level = progress.level) => {
    if (level !== progress.level || screen !== "menu") await choose({ level });
    (setResult(null), setPanel(null), setScreen("playing"));
  };
  const change = (part: Partial<Settings>) => {
    const next = { ...settings!, ...part };
    (setSettings(next), saveSettings(next), machine.current?.apply(next));
  };
  const back = useCallback(() => { if (panel) setPanel(null); else setScreen((s) => (s === "paused" ? "playing" : s)); }, [panel]);
  useMenus(screen !== "playing", back);

  const ready = loaded >= 1, { Hud } = game, display = screen === "playing" ? (settings?.display ?? "off") : "off";
  return (
    <main ref={box} className="fixed inset-0 overflow-hidden bg-[var(--dark)] text-white" data-screen={screen} style={{ "--meter": ROOM[display] } as React.CSSProperties}>
      <canvas ref={canvas} className="absolute inset-0 size-full outline-none" aria-label={name} />
      {screen !== "menu" && <div className="pointer-events-none absolute inset-0 z-10"><Hud hud={hud} device={device} /></div>}
      {screen === "playing" && device === "touch" && machine.current && <Touch input={machine.current.input} />}
      {screen === "playing" && settings && (
        <div className="absolute right-0 top-0 z-30 flex gap-2" style={{ padding: "calc(env(safe-area-inset-top) + 10px) calc(env(safe-area-inset-right) + 10px)" }}>
          <Round label={settings.muted ? "Turn sound on" : "Turn sound off"} onClick={() => change({ muted: !settings.muted })}><path d="M4 9v6h4l5 4V5L8 9H4Z" fill="currentColor" />{settings.muted ? <path d="m16 9 5 6m0-6-5 6" /> : <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />}</Round>
          <Round label="Pause" onClick={pause}><path d="M8 5v14M16 5v14" strokeWidth={3} /></Round>
        </div>
      )}

      {display !== "off" && <Meter of={measured} full={display === "full"} />}

      {screen === "menu" && (
        <Panel side>
          <h1 className="text-balance text-5xl font-black leading-[0.95] tracking-tight drop-shadow-lg sm:text-7xl short:text-4xl">{name}</h1>
          <p className="mt-3 max-w-md text-lg text-white/85 short:mt-1 short:text-base">{game.tagline}</p>
          {failed ? <p role="alert" className="mt-6 max-w-md rounded-lg bg-black/60 p-4">{failed} <button className="underline" onClick={() => location.reload()}>Try again</button></p> : !ready ? (
            <div className="mt-8 w-64" role="progressbar" aria-label="Loading" aria-valuenow={Math.round(loaded * 100)}><div className="h-2 overflow-hidden rounded-full bg-white/20"><div className="h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${loaded * 100}%` }} /></div></div>
          ) : (
            <>
              {game.levels.length > 1 && (
                <fieldset className="mt-6 short:mt-2"><legend className="mb-2 text-sm font-semibold text-white/75 short:sr-only">Level</legend>
                  <div className="grid w-[22rem] max-w-full grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-2">{game.levels.map((l, i) => <Pick key={l.id} on={i === progress.level} disabled={!game.open && i >= progress.open} label={!game.open && i >= progress.open ? `${l.name}, locked` : l.name} onClick={() => void choose({ level: i })}>{i + 1}</Pick>)}</div>
                </fieldset>
              )}
              <p className="mt-2 max-w-md text-white/85"><b>{game.levels[progress.level].name}.</b> {game.levels[progress.level].about}</p>
              <div className="short:flex short:gap-8">
              {game.pick && (
                <fieldset className="mt-5 short:mt-2"><legend className="mb-2 text-sm font-semibold text-white/75 short:mb-1">{game.pick.label}</legend>
                  <Even of={game.pick.options.length}>{game.pick.options.map((o, i) => <Pick key={o.name} wide on={i === progress.pick} onClick={() => void choose({ pick: i })}>{o.name}</Pick>)}</Even>
                  <p className="mt-2 max-w-md text-white/85 short:mt-1">{game.pick.options[progress.pick]?.about}</p>
                </fieldset>
              )}
              <fieldset className="mt-5 short:mt-2"><legend className="mb-2 text-sm font-semibold text-white/75 short:mb-1">Difficulty</legend>
                <Even of={3}>{(["easy", "normal", "hard"] as const).map((d) => <Pick key={d} wide on={d === progress.difficulty} onClick={() => void choose({ difficulty: d })}>{d[0].toUpperCase() + d.slice(1)}</Pick>)}</Even>
              </fieldset>
              </div>
              <div className="mt-7 grid w-[22rem] max-w-full grid-cols-2 gap-3 short:mt-3 short:w-[34rem] short:grid-cols-3"><Go className="col-span-2 short:col-span-1" autoFocus onClick={() => void play()}>Play</Go><Plain onClick={() => setPanel("help")}>How to play</Plain><Plain onClick={() => setPanel("settings")}>Settings</Plain></div>
            </>
          )}
        </Panel>
      )}
      {screen === "paused" && !panel && (
        <Panel>
          <h2 className="text-4xl font-black">Paused</h2>
          <div className="mt-6 grid w-64 gap-3"><Go autoFocus onClick={() => setScreen("playing")}>Resume</Go><Plain onClick={() => void play()}>Start again</Plain><Plain onClick={() => setPanel("help")}>How to play</Plain><Plain onClick={() => setPanel("settings")}>Settings</Plain><Plain onClick={() => { void choose({}); setScreen("menu"); }}>Quit to menu</Plain></div>
        </Panel>
      )}
      {screen === "over" && result && (
        <Panel>
          <h2 className="text-balance text-center text-5xl font-black">{result.title}</h2>
          {result.record && <p className="mt-3 rounded-full bg-[var(--accent)] px-4 py-1.5 font-bold text-[var(--on-accent)]">{result.record}</p>}
          <dl className="mt-6 w-72 divide-y divide-white/15">{result.lines.map(([k, v]) => <div key={k} className="flex justify-between py-2"><dt className="text-white/75">{k}</dt><dd className="font-bold tabular-nums">{v}</dd></div>)}</dl>
          <div className="mt-6 grid w-64 gap-3">
            {result.won && progress.level + 1 < game.levels.length ? <><Go autoFocus onClick={() => void play(progress.level + 1)}>Next level</Go><Plain onClick={() => void play()}>Play again</Plain></> : <Go autoFocus onClick={() => void play()}>{result.won ? "Play again" : "Try again"}</Go>}
            <Plain onClick={() => { void choose({}); setScreen("menu"); }}>Menu</Plain>
          </div>
        </Panel>
      )}
      {panel && settings && (
        <Panel>
          <div className="max-h-full w-80 max-w-full overflow-y-auto">
            {panel === "help" ? (
              <>
                <h2 className="text-3xl font-black">How to play</h2>
                <ul className="mt-4 space-y-2 text-white/90">{game.tips.map((t) => <li key={t}>{t}</li>)}</ul>
                <dl className="mt-5 divide-y divide-white/15 border-y border-white/15">
                  <Row k={game.controls.move} v={device === "touch" ? "Drag on the left" : device === "pad" ? "Left stick" : "WASD or arrows"} />
                  {game.controls.look && <Row k="Look" v={device === "touch" ? "Drag on the right" : device === "pad" ? "Right stick" : "Mouse"} />}
                  {game.controls.actions.filter((a) => device === "keys" || a.pad).map((a) => <Row key={a.id} k={a.label} v={device === "touch" ? (a.touch ? "Its button" : "By itself") : promptFor(a, device)} />)}
                  <Row k="Performance display" v={device === "keys" ? "F3, or fn and F3 on a Mac" : "In Settings"} />
                </dl>
              </>
            ) : (
              <>
                <h2 className="text-3xl font-black">Settings</h2>
                <Slide label="Effects" value={settings.effects} onChange={(effects) => change({ effects })} />
                <Slide label="Music" value={settings.music} onChange={(music) => change({ music })} />
                <Tick label="Mute everything" on={settings.muted} onChange={(muted) => change({ muted })} />
                {game.controls.look && <Slide label="Look speed" value={settings.sensitivity} min={0.3} max={2.5} onChange={(sensitivity) => change({ sensitivity })} />}
                {(game.controls.look || game.controls.tilt) && <Tick label={game.controls.look ? "Up looks down" : "Up dives, like a real stick"} on={settings.invert} onChange={(invert) => change({ invert })} />}
                <Tick label="Less camera movement" on={settings.calm} onChange={(calm) => change({ calm })} />
                <Choose label="Performance display" value={settings.display} of={{ off: "Off", rate: "Frame rate", full: "Full" }} onChange={(display) => change({ display })} />
                {settings.display === "full" && <p className="mt-2 text-sm text-white/75">Work is the time the game's own code takes for a frame, and how many frames a second that alone would allow. The graphics card isn't counted and may allow fewer.</p>}
                {limit && <p className="mt-2 text-sm text-white/75">{limit}</p>}
                <Choose label="Detail" value={settings.quality} of={{ auto: "Automatic", low: "Most frames", high: "Best looks" }} onChange={(quality) => change({ quality })} />
              </>
            )}
            <div className="mt-6 grid"><Go autoFocus onClick={() => setPanel(null)}>Done</Go></div>
          </div>
        </Panel>
      )}
    </main>
  );
}

interface Told { hud(part: Partial<Hud>): void; over(r: Result): void; pause(): void; device(d: Device): void; /** Twice a second, while the display is on. */ measured(m: Measured): void; /** What the screen can show, measured before the game is drawn. */ screen(rate: number): void; /** F3. */ display(): void; loaded(part: number): void }

async function build(canvas: HTMLCanvasElement, box: HTMLElement, first: Settings, told: Told, at: Progress, gone: () => boolean): Promise<Machine | null> {
  const [THREE, { Stage, free }, { Art }, { Effects }, { Sound }, { Input }, { Physics }] = await Promise.all([import("three"), import("@/engine/stage"), import("@/engine/art"), import("@/engine/effects"), import("@/engine/sound"), import("@/engine/input"), import("@/engine/physics")]);
  const fps = await screenRate(); // before anything heavy is drawn
  if (gone()) return null;
  told.screen(fps);
  const stage = new Stage(canvas), art = new Art(), sound = new Sound();
  const settings = { ...first };
  const input = new Input(game.controls, canvas, { pause: told.pause, device: told.device, display: told.display });
  let running: Running | null = null, root = new THREE.Group(), physics: Awaited<ReturnType<typeof Physics.create>> | null = null, effects: InstanceType<typeof Effects> | null = null;
  let playing = false, menu = true, still = false, ended = 0, time = 0, turn = 0, auto = 1, since = 0;
  const meter = new PerfMeter();

  const clear = () => {
    running?.dispose?.();
    (free(root), physics?.dispose());
    (running = null, physics = null, (root = new THREE.Group()));
  };
  const apply = (s: Settings) => {
    Object.assign(settings, s);
    sound.set(s);
    meter.on = s.display !== "off";
    (input.sensitivity = s.sensitivity, input.invert = s.invert);
    stage.setQuality(s.quality === "low" ? 0 : s.quality === "high" ? 1 : auto);
  };
  const play = async ({ level, difficulty, pick }: Progress) => {
    const world = await Physics.create();
    if (gone()) return world.dispose();
    clear();
    (physics = world, stage.scene.add(root), (ended = 0));
    effects ??= new Effects(stage);
    effects.clear();
    let over: Result | null = null;
    const kit: Kit<Hud> = { stage, physics, input, sound, art, effects, root, settings, show: told.hud, finish: (r) => { if (!ended) (ended = 1.1, (over = r)); } };
    told.hud(game.first);
    const made = game.start(kit, level, difficulty, pick);
    still = false;
    running = { ...made, step: (s) => {
      made.step(s);
      if (over && ended > 0 && (ended -= s) <= 0) (ended = Infinity, told.over(over)); // a moment to see what happened
    }, draw: (a, s) => made.draw(a, s), get centre() { return made.centre; }, tour: made.tour, dispose: () => made.dispose?.() };
  };

  await Promise.all([art.load(game.models, (n) => told.loaded(n * 0.9)), sound.load(game.sounds)]);
  if (gone()) return (stage.dispose(), input.dispose(), null);
  await play(at);
  apply(settings);

  const stop = startLoop({
    step: (seconds) => { if (playing && running) (meter.begin(), running.step(seconds), input.settle()); },
    draw: (alpha, seconds) => {
      if (!running) return;
      if (playing) meter.begin();
      time += seconds;
      // Nothing moves while it's paused, so the last picture stays.
      if (still && !stage.stale) return;
      input.poll(seconds);
      if (playing || turn === 0) running.draw(playing ? alpha : 1, playing ? seconds : 0);
      if (!playing && menu) {
        // Behind the menu the level slowly turns.
        const { at: c, far: r, high } = running.tour ?? { at: running.centre, far: 14, high: 6 };
        turn = time * 0.09 + 0.6;
        stage.camera.position.set(c.x + Math.sin(turn) * r, c.y + high, c.z + Math.cos(turn) * r);
        stage.camera.lookAt(c.x, c.y + 1, c.z);
        if (stage.camera.fov !== 55) (stage.camera.fov = 55, stage.camera.updateProjectionMatrix());
      }
      for (const held of stage.camera.children) held.visible = !menu;
      effects?.update(playing ? seconds : 0);
      sound.listen(stage.camera);
      stage.draw(running.centre);
      still = !playing && (!menu || settings.calm);
      meter.end();
      if (meter.on && playing && (since += seconds) > 0.5) ((since = 0), told.measured({ ...meter.read(), ...stage.drawn, screen: fps }));
    },
    onQuality: (level) => { auto = level; if (settings.quality === "auto") stage.setQuality(level); },
    fps,
  });

  return {
    input, play, apply,
    go: () => { (playing = true, menu = still = false, meter.clear(), input.clear(), (input.enabled = true), input.capture(), void sound.start().then(() => sound.resume())); },
    hold: (on) => { (playing = false, menu = on, still = false, (input.enabled = false), input.release(), sound.pause()); },
    dispose: () => { (stop(), clear(), input.dispose(), sound.dispose(), stage.dispose()); },
  };
}

/* ---------- Pieces of the screens ---------- */

const Panel = ({ children, side }: { children: React.ReactNode; side?: boolean }) => (
  <div className={`absolute inset-0 z-40 flex flex-col justify-center-safe overflow-y-auto ${side ? "items-start bg-black/55 sm:bg-transparent sm:bg-gradient-to-r sm:from-black/75 sm:via-black/40 sm:to-transparent" : "items-center bg-black/70 backdrop-blur-sm"}`} style={{ padding: "calc(env(safe-area-inset-top) + 24px) calc(env(safe-area-inset-right) + 24px) calc(env(safe-area-inset-bottom) + 24px) calc(env(safe-area-inset-left) + clamp(24px, 6vw, 88px))" }}>{side ? <div className="my-auto">{children}</div> : <div className="my-auto flex flex-col items-center">{children}</div>}</div>
);
type Press = { children: React.ReactNode; onClick: () => void; autoFocus?: boolean; className?: string };
/** Choices in equal columns, so that one row lines up with the next and none is left alone on a line. */
const Even = ({ of, children }: { of: number; children: React.ReactNode }) => <div className="grid w-[22rem] max-w-full gap-2" style={{ gridTemplateColumns: `repeat(${of < 4 ? of : of % 2 ? 3 : of % 3 ? 2 : 3}, minmax(0, 1fr))` }}>{children}</div>;
const RING = "outline-none focus-visible:ring-4 focus-visible:ring-white/80";
const Go = ({ className = "", ...p }: Press) => <button {...p} className={`${className} min-h-12 rounded-xl bg-[var(--accent)] px-8 text-lg font-extrabold text-[var(--on-accent)] shadow-lg transition hover:brightness-110 active:scale-[0.98] ${RING}`} />;
const Plain = ({ className = "", ...p }: Press) => <button {...p} className={`${className} min-h-12 rounded-xl bg-white/15 px-4 text-lg font-semibold transition hover:bg-white/25 active:scale-[0.98] ${RING}`} />;
const Pick = ({ on, wide, label, ...p }: { on: boolean; wide?: boolean; label?: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) => <button {...p} aria-label={label} aria-pressed={on} className={`rounded-lg font-bold transition disabled:opacity-35 min-h-11 ${wide ? "px-2 leading-tight" : ""} ${on ? "bg-white text-black" : "bg-white/15 enabled:hover:bg-white/25"} ${RING}`} />;
const Round = ({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) => <button aria-label={label} title={label} onClick={onClick} className={`grid size-11 place-items-center rounded-full bg-black/40 text-white hover:bg-black/60 ${RING}`}><svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>{children}</svg></button>;
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between gap-4 py-2"><dt>{k}</dt><dd className="text-right font-semibold">{v}</dd></div>;
const Slide = ({ label, value, min = 0, max = 1, onChange }: { label: string; value: number; min?: number; max?: number; onChange: (v: number) => void }) => <label className="mt-4 block">{label}<input type="range" className="mt-1 block h-8 w-full accent-[var(--accent)]" min={min} max={max} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} /></label>;
const Tick = ({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) => <label className="mt-3 flex min-h-11 items-center justify-between gap-4">{label}<input type="checkbox" className="size-6 accent-[var(--accent)]" checked={on} onChange={(e) => onChange(e.target.checked)} /></label>;

const Choose = <T extends string>({ label, value, of, onChange }: { label: string; value: T; of: Record<T, string>; onChange: (v: T) => void }) => <label className="mt-4 flex items-center justify-between gap-4">{label}<select className={`h-11 w-36 shrink-0 rounded-lg bg-white/15 px-3 text-base ${RING}`} value={value} onChange={(e) => onChange(e.target.value as T)}>{(Object.keys(of) as T[]).map((v) => <option key={v} className="text-black" value={v}>{of[v]}</option>)}</select></label>;

/** Safari, and Mac windows built on it, hold a page near 60 frames a second whatever the screen could do. Nothing to say anywhere else. */
function limitOf(rate: number) {
  const { userAgent: is, maxTouchPoints } = navigator;
  if (rate > 66 || !/AppleWebKit/.test(is) || /Chrome|Chromium|Android/.test(is)) return "";
  return /Macintosh/.test(is) && maxTouchPoints < 2 ? "Safari limits pages to about 60 frames a second. Chrome follows the screen." : "iPhones and iPads limit web pages to about 60 frames a second.";
}

/** Escape goes back, and a gamepad works in the menus too: up and down move, A presses, B goes back. */
function useMenus(on: boolean, back: () => void) {
  useEffect(() => {
    if (!on) return;
    // The Escape that paused the game is still held when this starts, so its repeats don't count.
    const key = (e: KeyboardEvent) => { if (e.code === "Escape" && !e.repeat) back(); };
    addEventListener("keydown", key);
    let was = new Set<number>([0, 1]); // the press that led here doesn't count
    const timer = setInterval(() => {
      const pad = navigator.getGamepads?.().find((p) => p?.connected);
      if (!pad) return;
      const now = new Set(pad.buttons.flatMap((b, i) => (b.pressed ? [i] : [])));
      if (pad.axes[1] < -0.6) now.add(12);
      if (pad.axes[1] > 0.6) now.add(13);
      const fresh = (i: number) => now.has(i) && !was.has(i);
      const all = [...document.querySelectorAll<HTMLElement>("main button:not(:disabled), main input, main select")].filter((e) => e.offsetParent);
      const at = all.indexOf(document.activeElement as HTMLElement);
      if (fresh(13) || fresh(15)) all[(at + 1) % all.length]?.focus();
      if (fresh(12) || fresh(14)) all.at(at <= 0 ? -1 : at - 1)?.focus();
      if (fresh(0)) (document.activeElement as HTMLElement | null)?.click();
      if (fresh(1)) back();
      was = now;
    }, 60);
    return () => { (clearInterval(timer), removeEventListener("keydown", key)); };
  }, [on, back]);
}
