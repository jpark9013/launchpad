import * as THREE from "three";
import { loadLocal, saveLocal } from "@/common/local-store";
import { Chase } from "@/engine/cameras";
import { CLOUDS, clouds } from "@/engine/clouds";
import type { Game } from "@/engine/game";
import { LIGHT } from "@/engine/stage";
import { clock, FIRST, type Hud, HudView } from "./hud";
import { CARS, Race, type Racer } from "./sim";
import { lightOf, TRACKS } from "./track";

const WHEELS = ["wheel-front-left", "wheel-front-right", "wheel-back-left", "wheel-back-right"];

export const game: Game<Hud> = {
  tagline: "Slide through the bends, let go, and fly.",
  controls: {
    move: "Steer", look: false,
    actions: [
      { id: "slide", label: "Slide", keys: ["Space"], pad: [0, 5], touch: "main" },
      { id: "gas", label: "Gas", keys: ["KeyX"], pad: [7] },
      { id: "brake", label: "Brake", keys: ["KeyB"], pad: [6], touch: "side" },
      { id: "reset", label: "Back on track", keys: ["KeyR"], pad: [3], touch: "side" },
    ],
  },
  tips: ["Hold Slide in a bend to fill the boost. Let go to use it.", "On a phone the car drives by itself: you steer, slide and brake.", "The pale car is your own best lap."],
  levels: TRACKS,
  pick: { label: "Car", options: CARS },
  models: [...CARS.map((c) => c.model), "racing/vehicle-truck-purple", "racing/vehicle-truck-red", "racing/vehicle-truck-yellow", "racing/vehicle-truck-green", "arena/tree", "medieval/rock-single-c", ...CLOUDS],
  sounds: ["racing-engine", "racing-skid", "racing-impact", "tone-ding-mid", "tone-ding-high", "whoosh-fast-hard", "notification-success-fanfare", "notification-success-soft", "swish-soft"],
  first: FIRST,
  Hud: HudView,

  start({ stage, physics, input, sound, art, effects, root, settings, show, finish }, number, difficulty, pick) {
    const plan = TRACKS[number], race = new Race(physics, plan, difficulty, pick), { track, me } = race;
    stage.setLight(lightOf(plan, LIGHT), 55);
    const paint = (g: THREE.BufferGeometry, rough: number) => { const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough })); m.receiveShadow = true; return m; };
    root.add(paint(track.terrain(), 1), paint(track.road(), 0.85), scenery());

    const cars = race.racers.map((r) => dress(r)), chase = new Chase(stage.camera, null, { back: 7.2, up: 2.9, ahead: 5, fov: 60, follow: 5, returns: true });
    // Your best lap, driving along as a pale car.
    const key = `best:${plan.id}`, kept = loadLocal<{ time: number; trace: number[] } | null>(key, null), ghost = art.model(CARS[pick].model, { shadow: false });
    let trace = kept?.trace ?? null;
    if (kept) race.best = kept.time;
    ghost.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, depthWrite: false }); });
    root.add(ghost);

    const xs = track.line.map((p) => p.x), zs = track.line.map((p) => p.z), low = [Math.min(...xs) - 12, Math.min(...zs) - 12], wide = Math.max(Math.max(...xs) - low[0], Math.max(...zs) - low[1]) + 12;
    show({ ...FIRST, laps: plan.laps, best: kept ? clock(kept.time) : "", box: `${low[0]} ${low[1]} ${wide} ${wide}`, map: `M${track.line.filter((_, i) => i % 3 === 0).map((p) => `${p.x.toFixed(0)} ${p.z.toFixed(0)}`).join("L")}Z` });
    const engine = sound.loop("racing-engine", { volume: 0 }), skid = sound.loop("racing-skid", { volume: 0 });
    sound.music("drive");
    let started = false, tick = 0, puff = 0;
    const centre = me.car.position;

    return {
      centre,
      tour: { at: track.at(track.line.length - 6), far: 15, high: 5 },
      step(seconds) {
        if (!started) (started = true, engine.volume(0.22));
        const touch = input.device === "touch", y = input.move.y;
        const gas = input.held("brake") ? -1 : input.held("gas") ? 1 : touch ? 1 : y;
        race.step(seconds, { gas, steer: input.move.x, hand: input.held("slide"), reset: input.pressed("reset") });
        chase.shake.calm = settings.calm;
        const { car } = me, rev = Math.abs(car.speed) / car.is.top;
        engine.pitch(0.55 + ((rev * 3.2) % 1) * 0.45 + rev * 0.75 + (me.boost > 0 ? 0.25 : 0));
        skid.volume(me.sliding ? Math.min(0.5, Math.abs(car.slip) * 0.06) : 0);
        for (const e of race.events) {
          if (e.type === "count") (show({ big: e.left ? String(e.left) : "Go!" }), sound.play(e.left ? "tone-ding-mid" : "tone-ding-high", { vary: 0 }));
          if (e.type === "lap") {
            show({ say: e.best ? `Best lap! ${clock(e.time)}` : `Lap ${clock(e.time)}` });
            sound.play("notification-success-soft", { vary: 0 });
            if (e.best && race.bestTrace) (saveLocal(key, { time: e.time, trace: race.bestTrace.map((v) => Math.round(v * 100) / 100) }), (trace = race.bestTrace));
          }
          if (e.type === "boost") (sound.play("whoosh-fast-hard", { volume: 0.7 }), chase.shake.add(0.35));
          if (e.type === "bump") (sound.play("racing-impact", { volume: Math.min(1, e.hard / 14) }), chase.shake.add(Math.min(0.8, e.hard / 16)), effects.burst(car.position.add(new THREE.Vector3(0, 0.6, 0)), { color: [0xffd98a, 0xffffff], count: 12, speed: 6 }));
          if (e.type === "reset") (chase.reset(), sound.play("swish-soft"));
          if (e.type === "done") {
            const won = e.place === 1;
            sound.play("notification-success-fanfare", { vary: 0 });
            if (won) effects.burst(car.position.add(new THREE.Vector3(0, 3, 0)), { color: [0xff5e5b, 0xffd23e, 0x5fd68a, 0x5ab8ff], count: 120, speed: 10, size: 0.22, life: 2.2, gravity: 6 });
            finish({ won, title: won ? "You won!" : `${["", "", "Second", "Third", "Fourth"][e.place]} place`, lines: [["Time", clock(race.time)], ["Best lap", race.best ? clock(race.best) : "None"]], ...(race.best !== null && (!kept || race.best < kept.time) ? { record: "Fastest lap yet" } : {}) });
          }
        }
        if (++tick % 4 === 0) show({ speed: Math.round(Math.abs(car.speed) * 3.6), lap: Math.min(plan.laps, Math.max(1, me.laps + 1)), place: race.place, time: clock(race.time), best: race.best ? clock(race.best) : "", charge: Math.round(me.charge * 50) / 50, boosting: me.boost > 0, dots: race.racers.map((r) => { const p = r.car.position; return `${p.x.toFixed(0)},${p.z.toFixed(0)}`; }).join(" ") });
        if ((puff += seconds) > 0.05) {
          puff = 0;
          for (const r of race.racers) for (const x of [-0.6, 0.6]) {
            if (!r.car.wheels || (!r.sliding && r.boost <= 0 && r.car.ground === 1)) continue;
            const at = new THREE.Vector3(x, 0, 1.1).applyAxisAngle(new THREE.Vector3(0, 1, 0), r.car.heading).add(r.car.position);
            if (r.sliding && r.car.ground === 1) effects.mark(at.clone().setY(at.y + 0.03), r.car.heading, 0.26, Math.max(0.5, r.car.speed * 0.075));
            if (r.boost > 0) effects.burst(at.setY(at.y + 0.4), { color: [0x7de3ff, 0xffffff], count: 3, speed: 3, size: 0.2, life: 0.25, gravity: 0 });
            else if (r.car.speed > 6) effects.burst(at.setY(at.y + 0.15), { color: r.car.ground < 1 ? plan.grass : r.charge > 0.3 ? 0xffc65c : 0xd9dde3, count: 2, speed: 1.6, size: 0.42, life: 0.6, gravity: -1.5, grow: 1.6 });
          }
        }
        centre.copy(car.position);
      },
      draw(alpha, seconds) {
        physics.blend(alpha);
        race.racers.forEach((r, i) => r.car.dress(cars[i].wheels, cars[i].rest));
        const { object } = cars[0], way = new THREE.Vector3(0, 0, -1).applyQuaternion(object.quaternion);
        // It looks a little toward where the car is really going, which makes a slide readable.
        chase.update(object.position.clone().setY(object.position.y - 0.7), Math.atan2(-way.x, -way.z) - THREE.MathUtils.clamp(me.car.slip * 0.022, -0.35, 0.35), seconds, me.car.speed + (me.boost > 0 ? 14 : 0));
        const at = race.lapTime * 10, i = Math.floor(at) * 4;
        ghost.visible = Boolean(trace && me.laps >= 0 && race.count <= 0 && i + 7 < trace.length);
        if (trace && ghost.visible) {
          const f = at % 1, t = trace, turn = Math.atan2(Math.sin(t[i + 7] - t[i + 3]), Math.cos(t[i + 7] - t[i + 3]));
          (ghost.position.set(t[i] + (t[i + 4] - t[i]) * f, t[i + 1] + (t[i + 5] - t[i + 1]) * f, t[i + 2] + (t[i + 6] - t[i + 2]) * f), (ghost.rotation.y = t[i + 3] + turn * f + Math.PI));
        }
      },
      dispose() { (engine.stop(), skid.stop(), sound.music(null)); },
    };

    function dress(r: Racer) {
      const object = new THREE.Group(), model = art.model(r.model);
      (model.rotateY(Math.PI), model.position.setY(-0.4 - 0.32), object.add(model), root.add(object));
      const wheels = WHEELS.map((w) => model.getObjectByName(w) ?? undefined);
      physics.attach(r.car.body, object);
      return { object, wheels, rest: wheels.map((w) => w?.position.y ?? 0) };
    }
    function scenery() {
      const g = new THREE.Group(), trees: Parameters<typeof art.many>[1] = [], rocks: typeof trees = [], box = new THREE.Box3().setFromPoints(track.line).expandByScalar(85);
      let s = number + 7;
      const random = () => (s = (s * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 900; i++) {
        const x = THREE.MathUtils.lerp(box.min.x, box.max.x, random()), z = THREE.MathUtils.lerp(box.min.z, box.max.z, random()), { far } = track.find({ x, z });
        if (far < plan.wide / 2 + 6) continue;
        (random() < 0.86 ? trees : rocks).push({ x, z, y: track.height(x, z) - 0.15, turn: random() * 6, scale: 2.2 + random() * 1.9 });
      }
      g.add(art.many("arena/tree", trees), art.many("medieval/rock-single-c", rocks.map((r) => ({ ...r, scale: r.scale! * 2 }))));
      if (plan.light !== "night") g.add(clouds(art, { seed: number, spread: 420 }));
      const arch = gate();
      (arch.position.copy(track.at(0)), (arch.rotation.y = track.headingAt(0)), g.add(arch));
      return g;
    }
    function gate() {
      const g = new THREE.Group(), side = plan.wide / 2 + 1.6, post = new THREE.MeshStandardMaterial({ color: 0xf4f4f4 }), flag = new THREE.MeshStandardMaterial({ color: 0xffb52e });
      const add = (w: number, h: number, d: number, x: number, y: number, m: THREE.Material) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); (b.position.set(x, y, 0), (b.castShadow = true), g.add(b)); };
      (add(0.6, 6.4, 0.6, -side, 3.2, post), add(0.6, 6.4, 0.6, side, 3.2, post), add(side * 2 + 0.6, 1.3, 0.7, 0, 6.2, flag));
      for (let i = 0; i < 16; i++) add(side / 8, 0.32, 0.74, -side + (side / 8) * (i + 0.5), 5.7 + (i % 2) * 0.32, i % 2 ? post : new THREE.MeshStandardMaterial({ color: 0x15171c }));
      return g;
    }
  },
};
