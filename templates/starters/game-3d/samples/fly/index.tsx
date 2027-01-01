import * as THREE from "three";
import { Flight } from "@/engine/cameras";
import { CLOUDS, clouds } from "@/engine/clouds";
import type { Game } from "@/engine/game";
import { free, LIGHT } from "@/engine/stage";
import { clock, FIRST, type Hud, HudView } from "./hud";
import { aircraft, beacon, runway, sea } from "./looks";
import { Trip } from "./sim";
import { MISSIONS, STRIP } from "./world";

const PLANES = [{ name: "Robin", about: "Steady, and glad to land.", paint: 0xe5533d, trim: 0xfff1d6, is: {} }, { name: "Swift", about: "Faster, and quicker to roll.", paint: 0x2f7fd6, trim: 0xffd23e, is: { cruise: 42, fast: 70, roll: 3.3 } }, { name: "Heron", about: "Slow, and turns tightly.", paint: 0x3fa66b, trim: 0xf4f4f4, is: { slow: 21, cruise: 34, fast: 55, yaw: 0.68 } }];
const HOUSES = ["medieval/building-home-a-red", "medieval/building-home-b-red", "medieval/building-church-red", "medieval/building-windmill-red", "medieval/building-market-red", "medieval/building-well-red"];
const TREES = ["medieval/tree-single-a", "medieval/tree-single-b"];
/** The land comes in squares this many metres wide, so many of them each way. */
const SIZE = 220, FAR = 6, NEAR = 3;

export const game: Game<Hud> = {
  tagline: "Small plane, big sky, mail to deliver.",
  controls: {
    move: "Steer and climb", look: false, tilt: true,
    actions: [
      { id: "fast", label: "Faster", keys: ["Space"], pad: [7], touch: "side" },
      { id: "slow", label: "Slower", keys: ["ShiftLeft", "KeyC"], pad: [6], touch: "side" },
      { id: "drop", label: "Drop", keys: ["KeyE", "Enter"], pad: [0], touch: "main" },
    ],
  },
  tips: ["The arrow over the plane points where you're needed.", "The ring on the ground shows where a parcel would land.", "To land, slow down, line up with the strip, and let the plane sink.", "Hold Faster on the strip to take off, then climb."],
  levels: MISSIONS,
  pick: { label: "Plane", options: PLANES },
  models: [...HOUSES, ...TREES, ...CLOUDS, "restaurant/crate"],
  sounds: ["racing-engine", "tone-ding-high", "whoosh-medium-soft", "impact-heavy-soft", "props-splash", "racing-skid", "notification-success-soft", "notification-success-fanfare", "notification-failure-fall", "swish-soft"],
  first: FIRST,
  Hud: HudView,

  start({ stage, input, sound, art, effects, root, settings, show, finish }, number, difficulty, pick) {
    const mission = MISSIONS[number], trip = new Trip(mission, difficulty), { plane, world } = trip, night = mission.light === "night", kind = PLANES[pick];
    Object.assign(plane.is, kind.is);
    stage.setLight({ ...LIGHT[mission.light], fog: night ? [180, 1150] : [260, 1300], ...(night ? { fill: 1.25, exposure: 1.3 } : {}) }, 90);

    const { object, prop } = aircraft(kind.paint, kind.trim), camera = new Flight(stage.camera), water = sea(night ? 0x14304f : 0x1f6fa8, night ? 0x24507a : 0x43b3c4);
    root.add(object, water.mesh);
    const land = new Map<string, THREE.Group | null>(), goal = new THREE.Group();
    root.add(goal, clouds(art, { count: 44, spread: 1700, low: 170, high: 290, size: 24, seed: number, color: night ? 0x46557c : 0xffffff }));
    for (const s of world.sites) root.add(s.kind === "strip" ? strip(s) : village(s));

    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.7, 4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd23e, toneMapped: false }));
    const spot = new THREE.Mesh(new THREE.RingGeometry(0.72, 1, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false, toneMapped: false }));
    root.add(arrow, spot);
    const boxes: THREE.Object3D[] = [], light = night ? new THREE.SpotLight(0xfff0c8, 900, 260, 0.42, 0.6, 1.5) : null;
    if (light) (light.position.set(0, -0.2, -2), light.target.position.set(0, -14, -80), object.add(light, light.target));

    const engine = sound.loop("racing-engine", { volume: 0 });
    sound.music(night ? "tense" : "calm");
    const centre = new THREE.Vector3().copy(plane.position), at = new THREE.Vector3();
    let shown = -1, tick = 0, says = 0, started = false, spin = 0, puff = 0;
    const say = (t: string) => show({ say: `${t}#${++says}` }); // the count makes the same words play again
    show({ ...FIRST, goals: mission.goals.length, planes: trip.planes, left: trip.left });
    (surroundings(99), next());

    return {
      centre,
      step(seconds) {
        if (!started) (started = true, say(mission.name));
        camera.shake.calm = settings.calm;
        const gas = (input.held("fast") ? 1 : 0) - (input.held("slow") ? 1 : 0), slow = plane.is.slow;
        // On touch the strip needs no button: it rolls by itself, and climbs when you do.
        trip.step(seconds, { x: input.move.x, y: input.move.y, gas: trip.rolling && input.device === "touch" && !gas ? 1 : gas, drop: input.pressed("drop") });
        engine.volume(trip.gone ? 0 : 0.16);
        engine.pitch(0.55 + plane.speed / plane.is.fast);
        for (const e of trip.events) {
          if (e.type === "ring") (sound.play("tone-ding-high", { vary: 0 }), effects.burst(plane.position, { color: [0xffd23e, 0xffffff], count: 40, speed: 16, size: 0.5, life: 0.7, gravity: 0 }));
          if (e.type === "fall") sound.play("whoosh-medium-soft", { volume: 0.7 });
          if (e.type === "delivered") (say("Delivered"), sound.play("notification-success-soft", { vary: 0 }), effects.burst(e.at.setY(e.at.y + 2), { color: [0xff5e5b, 0xffd23e, 0x5fd68a, 0x5ab8ff], count: 90, speed: 14, size: 0.7, life: 1.6, gravity: 9 }));
          if (e.type === "missed" && trip.goal?.do === "drop") (say("Missed the ring"), effects.burst(e.at.setY(e.at.y + 1), { color: 0xd9cfc0, count: 14, speed: 6, size: 0.8, life: 0.7, gravity: 3 }));
          if (e.type === "touch") (sound.play("racing-skid", { volume: 0.35 }), camera.shake.add(0.4), effects.burst(plane.position.clone().setY(plane.position.y - 0.8), { color: 0xe4e6ea, count: 18, speed: 5, size: 0.7, life: 0.8, gravity: -1, grow: 1.4 }));
          if (e.type === "landed") (say(e.say), sound.play("notification-success-soft", { vary: 0 }));
          if (e.type === "crash") (say(trip.planes ? "Crashed" : "That was the last plane"), sound.play(e.sea ? "props-splash" : "impact-heavy-soft"), camera.shake.add(1), effects.light(e.at, 0xffa050, 400), effects.burst(e.at, e.sea ? { color: [0xffffff, 0x9fd9ec], count: 90, speed: 20, size: 0.9, life: 1.1 } : { color: [0xff9a3c, 0xffd23e, 0x3b3b3f, 0x6b6b70], count: 90, speed: 17, size: 1.2, life: 1.2, gravity: 4 }));
          if (e.type === "back") (camera.reset(), sound.play("swish-soft"));
          if (e.type === "won") (sound.play("notification-success-fanfare", { vary: 0 }), finish({ won: true, title: "Mission done", lines: [["Time", clock(trip.time)], ["Time left", clock(trip.left)], ["Planes left", String(trip.planes)]] }));
          if (e.type === "lost") (sound.play("notification-failure-fall", { vary: 0 }), finish({ won: false, title: e.why, lines: [["Done", `${trip.next} of ${mission.goals.length}`], ["Time", clock(trip.time)]] }));
        }
        if (shown !== trip.next) next();
        if (++tick % 10 === 0) surroundings(2);
        const g = trip.goal, high = trip.high, aim = g?.do === "drop" ? trip.aim() : null, near = aim && g ? Math.hypot(aim.x - goal.position.x, aim.z - goal.position.z) : Infinity;
        spot.visible = Boolean(aim) && high > 14 && !trip.rolling && !trip.gone;
        if (aim) (spot.position.copy(aim).setY(aim.y + 1.5), spot.scale.setScalar(5));
        if (tick % 5 === 0) {
          const far = g ? Math.hypot(plane.position.x - goal.position.x, plane.position.z - goal.position.z) : 0;
          show({ left: Math.max(0, trip.left), far: Math.round(far / 10) * 10, done: trip.next, planes: trip.planes, speed: Math.round(plane.speed * 3.6), high: Math.max(0, Math.round(high - 1)), low: high < 16 && !world.strip(plane.position.x, plane.position.z) && g?.do !== "land", ready: near < trip.help.drop * 0.85 && !trip.gone,
            hint: trip.rolling && g && plane.speed < 40 && !(g.do === "land" && world.strip(plane.position.x, plane.position.z)?.id === g.at) ? (plane.speed < slow ? (input.device === "touch" ? "Rolling" : input.device === "pad" ? "Hold RT to take off" : "Hold Space to take off") : "Climb") : g?.do === "land" && far < 650 && plane.speed > slow + 7 && !trip.rolling ? "Hold Slower to land" : "" });
        }
        if ((puff += seconds) > 0.03 && !trip.gone && plane.speed > plane.is.cruise + 6) {
          puff = 0;
          for (const x of [-4.6, 4.6]) effects.burst(new THREE.Vector3(x, 0.1, 0.4).applyQuaternion(plane.turn).add(plane.position), { color: 0xffffff, count: 1, speed: 0.2, size: 0.2, life: 0.6, gravity: 0 });
        }
        while (boxes.length < trip.parcels.length) { const b = art.model("restaurant/crate", { scale: 0.9 }); (boxes.push(b), root.add(b)); }
        while (boxes.length > trip.parcels.length) boxes.pop()!.removeFromParent();
        centre.copy(plane.position);
      },
      draw(alpha, seconds) {
        plane.show(object, alpha);
        object.visible = !trip.gone && !(trip.over && trip.planes <= 0);
        prop.rotation.z = spin += seconds * (12 + plane.speed);
        camera.update(object, seconds, plane.speed);
        (water.mesh.position.set(object.position.x, 0, object.position.z), (water.time.value += seconds));
        // The arrow stays level over the plane, so that up and down can be read from it.
        const g = trip.goal;
        arrow.visible = object.visible && Boolean(g);
        (arrow.position.copy(object.position).setY(object.position.y + 3.1), arrow.lookAt(at.copy(arrow.position).multiplyScalar(2).sub(at.copy(goal.position).setY(goal.position.y + (g?.do === "ring" ? 0 : 20)))));
        trip.parcels.forEach((p, i) => (boxes[i].position.lerpVectors(p.was, p.at, alpha), (boxes[i].rotation.x += seconds * 2)));
        for (const o of goal.children) if (o.userData.turns) o.rotation.z += seconds * 0.6;
      },
      dispose() { (engine.stop(), sound.music(null)); },
    };

    /** Puts up what marks the next goal. */
    function next() {
      shown = trip.next;
      for (const o of [...goal.children]) free(o);
      const g = trip.goal;
      if (!g) return;
      (goal.position.copy(trip.where(g)), goal.rotation.set(0, 0, 0));
      show({ todo: g.do === "ring" ? "Fly through the ring" : `${g.do === "drop" ? "Drop the mail at" : "Land at"} ${world.site(g.at).name}` });
      if (g.do === "ring") {
        const wide = trip.help.ring - 3, ring = new THREE.Mesh(new THREE.TorusGeometry(wide, 0.9, 6, 28), new THREE.MeshBasicMaterial({ color: 0xffd23e, toneMapped: false, fog: false })), inner = new THREE.Mesh(new THREE.TorusGeometry(wide - 2.4, 0.22, 4, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false }));
        (inner.userData.turns = true, goal.add(ring, inner), (goal.rotation.y = trip.facing(trip.next)));
      } else {
        const color = g.do === "drop" ? 0xffd23e : 0x7de3ff, light = beacon(color), circle = new THREE.Mesh(new THREE.RingGeometry(trip.help.drop - 2, trip.help.drop, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthTest: false, toneMapped: false }));
        (light.scale.set(g.do === "drop" ? 7 : 5, 1, g.do === "drop" ? 7 : 5), goal.add(light));
        if (g.do === "drop") (circle.position.setY(2), goal.add(circle));
      }
    }
    /** Makes the squares of land that came into view, a few at a time, and frees those left behind. */
    function surroundings(most: number) {
      const cx = Math.floor(plane.position.x / SIZE), cz = Math.floor(plane.position.z / SIZE), want: [number, number, number][] = [];
      for (let x = -FAR; x <= FAR; x++) for (let z = -FAR; z <= FAR; z++) if (Math.hypot(x, z) <= FAR + 0.3) want.push([cx + x, cz + z, Math.hypot(x, z)]);
      for (const [x, z] of want.filter(([x, z]) => !land.has(`${x},${z}`)).sort((a, b) => a[2] - b[2]).slice(0, most)) {
        const g = world.patch(x, z, SIZE, 22), all = new THREE.Group();
        if (g) {
          const m = new THREE.Mesh(g, ground);
          (m.receiveShadow = true, all.add(m));
          TREES.forEach((id, i) => { const mine = world.trees(x, z, SIZE).filter((_, n) => n % TREES.length === i); if (mine.length) { const t = art.many(id, mine); ((t.name = "trees"), all.add(t)); } });
          all.traverse((o) => { o.matrixAutoUpdate = false; }); // it never moves, and there are hundreds
          root.add(all);
        }
        land.set(`${x},${z}`, g ? all : null);
      }
      for (const [k, g] of land) {
        const [x, z] = k.split(",").map(Number), far = Math.hypot(x - cx, z - cz);
        for (const t of g?.children ?? []) if (t.name === "trees") t.visible = far <= NEAR + stage.quality;
        if (far <= FAR + 1.5) continue;
        for (const o of g?.children ?? []) if (o instanceof THREE.Mesh) o.geometry.dispose(); // trees share theirs
        (g?.removeFromParent(), land.delete(k));
      }
    }
    function strip(s: (typeof world.sites)[number]) {
      const g = new THREE.Group();
      (g.add(runway(STRIP)), g.position.set(s.x, s.y + 0.05, s.z), (g.rotation.y = s.turn));
      HOUSES.slice(0, 3).forEach((id, i) => { const h = art.model(id, { scale: 9 }); (h.position.set(30 + i * 3, -0.2, -34 + i * 26), (h.rotation.y = -Math.PI / 2), g.add(h)); });
      return g;
    }
    function village(s: (typeof world.sites)[number]) {
      const g = new THREE.Group();
      HOUSES.forEach((id, i) => {
        const mine = Array.from({ length: i < 2 ? 7 : 1 }, (_, n) => { const a = (n * 6 + i) * 2.4 + s.x, r = i === 2 ? 0 : 17 + ((n * 13 + i * 7) % 30); return { x: s.x + Math.cos(a) * r, y: s.y - 0.2, z: s.z + Math.sin(a) * r, turn: -a + Math.PI / 2, scale: 8.5 }; });
        g.add(art.many(id, mine));
      });
      return g;
    }
  },
};
const ground = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true });
