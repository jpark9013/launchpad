import * as THREE from "three";
import { loadLocal, saveLocal } from "@/common/local-store";
import { FirstPerson } from "@/engine/cameras";
import { CLOUDS, clouds } from "@/engine/clouds";
import type { Game } from "@/engine/game";
import { LIGHT } from "@/engine/stage";
import { type Box, LEDGE } from "./course";
import { type Does, Figure } from "./figure";
import { clock, FIRST, type Hud, HudView } from "./hud";
import { LEVELS } from "./levels";
import { Run, seeded } from "./sim";

const EYES = 1.62, RIDER = "arena/character-soldier";
const UP = new THREE.Vector3(0, 1, 0);

export const game: Game<Hud> = {
  tagline: "Slide the ramps, hop the stones, and never lose speed.",
  controls: {
    move: "Steer", look: true,
    actions: [
      { id: "jump", label: "Jump", keys: ["Space"], pad: [0, 7], touch: "main" },
      { id: "restart", label: "Stage again", keys: ["KeyR"], pad: [3], touch: "side" },
      { id: "save", label: "Keep this spot (practice)", keys: ["KeyQ"], pad: [2] },
      { id: "load", label: "Back to that spot (practice)", keys: ["KeyE"], pad: [1] },
    ],
  },
  tips: [
    "On a ramp, hold the key that points into it and look along it. Look up the ramp to climb, away from it to sink.",
    "In the air, hold left or right and turn the same way, smoothly. That bends your flight and makes you faster.",
    "Forward does nothing in the air, and back is a brake.",
    "Hold jump to hop again at once. Every moment on the ground costs speed.",
    "Fly through the arches: a fall after one puts you on the ledge beside it, and its arrows throw you back onto the ramp.",
  ],
  levels: LEVELS,
  open: true,
  pick: { label: "Run", options: [{ name: "Race", about: "Against the clock, three rivals and your own best." }, { name: "Practice", about: "No clock. Keep a spot and go back to it as often as you like." }] },
  models: [RIDER, "arena/tree", ...CLOUDS],
  sounds: ["shooter-jump-a", "shooter-land", "tone-ding-high", "whoosh-fast-medium", "faller-1s-soft", "swish-soft", "notification-success-fanfare", "notification-failure-fall"],
  first: FIRST,
  Hud: HudView,

  start({ stage, physics, input, sound, art, effects, root, settings, show, finish }, number, difficulty, pick) {
    const level = LEVELS[number], practice = pick === 1, run = new Run(physics, level, difficulty, { practice }), { course, me } = run, [face, edge, stand] = level.paint;
    const light = LIGHT[level.light];
    stage.setLight({ ...light, ground: light.horizon, fog: [160, 900] }, 42); // the sea fades into the sky

    root.add(ramps(), ...boxes(), flags(), sea(), ...stacks());
    const top = course.line[0].at.y, sky = clouds(art, { seed: number, spread: 520, low: top - 90, high: top + 70, color: level.light === "night" ? 0x6f7fa8 : 0xffffff });
    (sky.position.copy(course.line[course.line.length >> 1].at).setY(0), root.add(sky));

    const eye = new FirstPerson(stage.camera), at = new THREE.Vector3(), looks = new THREE.Vector3(), eyes = new THREE.Vector3();
    const facing = () => ((eye.yaw = me.heading), (eye.pitch = -0.12));
    facing();
    const rivals = run.rivals.map(({ rider }) => ({ rider, figure: person() }));
    // Your best run, riding along as a pale figure.
    // A new number whenever the maps or what a trace holds change, or it would ride through thin air.
    const key = `best2:${level.id}:${difficulty}`, kept = loadLocal<{ time: number; trace: number[]; splits: number[] } | null>(key, null), ghost = kept && !practice ? person(true) : null;
    const wind = sound.loop("wind", { volume: 0 });
    sound.music(level.light === "night" || level.tier === "extreme" ? "tense" : "drive");
    show({ ...FIRST, stages: course.rests.length - 1, racers: practice ? 1 : run.rivals.length + 1, practice, hint: level.about });
    let tick = 0, spark = 0, fastest = 0;

    return {
      centre: me.body.at,
      tour: { at: course.line[Math.min(26, course.line.length - 1)].at, far: 46, high: 16 },
      step(seconds) {
        eye.shake.calm = settings.calm;
        const { body } = me, stick = input.device !== "keys";
        // With a thumb on the stick the view turns along in the air, which is half of a good strafe.
        if (stick && !body.grounded && !body.surfing) eye.yaw -= input.move.x * 1.5 * seconds;
        const go = eye.heading({ x: input.move.x, y: body.grounded ? input.move.y : Math.min(0, input.move.y) });
        run.step(seconds, { ...go, yaw: eye.yaw, jump: input.held("jump"), save: input.pressed("save"), load: input.pressed("load"), restart: input.pressed("restart") });
        fastest = Math.max(fastest, body.speed);
        if (practice && input.pressed("save")) show({ say: "Spot kept" });
        else if (!practice && (input.pressed("save") || input.pressed("load"))) show({ say: "Spots are for practice runs" });
        wind.volume(Math.min(0.55, (body.velocity.length() / 45) ** 2));
        wind.pitch(0.7 + Math.min(1.1, body.velocity.length() / 40));
        for (const e of run.events) {
          if (e.type === "jump") sound.play("shooter-jump-a", { volume: 0.25 });
          if (e.type === "land") (eye.land(e.hard * 0.5), sound.play("shooter-land", { volume: Math.min(0.6, e.hard / 25) }));
          if (e.type === "thrown") sound.play("whoosh-fast-medium", { volume: 0.4 });
          if (e.type === "gate") sound.play("whoosh-fast-medium", { volume: 0.6 });
          if (e.type === "fell") (show({ say: e.why }), sound.play("faller-1s-soft", { volume: 0.5 }));
          if (e.type === "back") (facing(), sound.play("swish-soft", { volume: 0.5 }));
          if (e.type === "stage") {
            const best = kept?.splits[e.number - 1], off = best === undefined ? null : e.time - best;
            (show({ stage: Math.min(course.rests.length - 1, e.number + 1), split: off === null || practice ? "" : `${off < 0 ? "-" : "+"}${Math.abs(off).toFixed(2)}` }), sound.play("tone-ding-high", { vary: 0 }));
          }
          if (e.type === "done" || e.type === "late") {
            const done = e.type === "done", best = done && !practice && (!kept || e.time < kept.time);
            if (best) saveLocal(key, { time: e.time, splits: run.splits, trace: run.trace.map((v) => Math.round(v * 100) / 100) });
            (wind.volume(0), sound.play(done ? "notification-success-fanfare" : "notification-failure-fall", { vary: 0 }));
            finish({
              won: done && !practice, title: practice ? "End of the map" : !done ? "Out of time" : e.place === 1 ? "First down!" : `${["", "", "Second", "Third", "Fourth"][e.place]} down`,
              lines: [...(practice ? [] : [["Time", clock(run.time)], ["Your best", best ? clock(run.time) : kept ? clock(kept.time) : "None yet"]] as [string, string][]), ["Falls", String(me.falls)], ["Top speed", `${Math.round(fastest * 3.6)} km/h`]],
              ...(best && kept ? { record: `${(kept.time - e.time).toFixed(2)} s faster than before` } : {}),
            });
          }
        }
        if (body.surfing && (spark += seconds * body.speed) > 1.6) (spark = 0, effects.burst(at.copy(body.feet).addScaledVector(body.face, -0.1), { color: [edge, 0xffffff], count: 2, speed: 2.5, size: 0.07, life: 0.35, toward: body.face, spread: 0.7 }));
        if (++tick % 4 === 0) show({ speed: Math.round(body.speed * 3.6), time: clock(run.time), place: run.place, gate: Math.round(me.section.gate * 3.6), ...(run.time > 7 ? { hint: "" } : {}) });
      },
      draw(alpha, seconds) {
        eye.look(input.takeLook());
        const { body } = me, over = body.surfing ? body.face.x * Math.cos(eye.yaw) - body.face.z * Math.sin(eye.yaw) : 0;
        eyes.lerpVectors(body.was, body.at, alpha).y += EYES - body.is.height / 2;
        eye.update(eyes, seconds, { side: over * 5, steps: false, fov: settings.calm ? 80 : 78 + Math.min(22, body.speed * 0.5) });
        for (const { rider, figure } of rivals) {
          const b = rider.body, turn = Math.atan2(Math.sin(rider.yaw - rider.yawWas), Math.cos(rider.yaw - rider.yawWas));
          at.lerpVectors(b.was, b.at, alpha).y -= b.is.height / 2;
          figure.object.visible = !rider.out && at.distanceTo(eyes) > 1.6; // nobody wants to look at the inside of a head
          // They only run to get going. Past the finish they slide out.
          const ground = rider.done !== null ? (b.speed > 1.5 ? "crouch" : "idle") : b.speed < 0.5 ? "idle" : rider.stage ? "walk" : "sprint";
          figure.update(at, rider.yawWas + turn * alpha, b.surfing ? "ramp" : b.grounded ? "stand" : "air", b.face, ground, seconds);
        }
        if (ghost && kept) {
          const time = run.time * 20, i = Math.floor(time) * 5, t = kept.trace, { object } = ghost;
          if ((object.visible = i + 9 < t.length)) {
            // A fall is a jump back, not a flight.
            const part = Math.hypot(t[i + 5] - t[i], t[i + 6] - t[i + 1], t[i + 7] - t[i + 2]) > 6 ? 0 : time % 1, turn = t[i + 8] - t[i + 3], how = t[i + 4], does: Does = how >= 2 ? "ramp" : how ? "air" : "stand";
            at.set(t[i] + (t[i + 5] - t[i]) * part, t[i + 1] + (t[i + 6] - t[i + 1]) * part, t[i + 2] + (t[i + 7] - t[i + 2]) * part);
            object.visible = at.distanceTo(eyes) > 1.6;
            ghost.update(at, t[i + 3] + Math.atan2(Math.sin(turn), Math.cos(turn)) * part, does, looks.set(Math.sin(how - 2) * 0.8, 0.6, Math.cos(how - 2) * 0.8), "sprint", seconds);
          }
        }
      },
      dispose() { (wind.stop(), sound.music(null)); },
    };

    function person(pale = false) {
      const actor = art.actor(RIDER, { height: 1.8 });
      if (pale) actor.object.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) ((m.material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false })), (m.castShadow = false)); });
      root.add(actor.object);
      return new Figure(actor);
    }

    /* ---------- The map ---------- */

    function ramps() {
      const paint = new THREE.MeshStandardMaterial({ roughness: 0.55 });
      paint.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, { face: { value: new THREE.Color(face) }, edge: { value: new THREE.Color(edge) } });
        s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 lie; varying vec3 vLie;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvLie = lie;");
        // Ribs for speed, a bright rim top and bottom to read the ramp from afar, and arrows the way it runs.
        s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
          varying vec3 vLie; uniform vec3 face, edge;
          float rib(float x, float wide) { float d = abs(fract(x - 0.5) - 0.5), soft = fwidth(x); return (1.0 - smoothstep(wide, wide + soft, d)) * (1.0 - smoothstep(0.25, 0.7, soft)); }`)
          .replace("#include <color_fragment>", `
          vec3 c = face;
          if (vLie.y < 0.0) c *= 0.42;
          else {
            float low = vLie.z - vLie.y, rim = min(vLie.y, low), soft = fwidth(vLie.y) + 0.001;
            c *= 1.0 - 0.16 * rib(vLie.x / 2.0, 0.03) - 0.12 * rib(vLie.y / 1.5, 0.03);
            c = mix(c, edge, 0.55 * rib((vLie.x + abs(vLie.y - vLie.z * 0.5) * 0.8) / 14.0, 0.035) * step(1.0, rim));
            c = mix(c, edge, 1.0 - smoothstep(0.28, 0.28 + soft, rim));
          }
          diffuseColor.rgb = c;`);
      };
      const m = new THREE.Mesh(course.ramps(), paint);
      (m.castShadow = m.receiveShadow = true);
      return m;
    }
    function boxes() {
      const at = new THREE.Matrix4(), turn = new THREE.Quaternion(), pale = new THREE.Color(face).lerp(new THREE.Color(stand), 0.45);
      const many = (list: Box[], color: THREE.ColorRepresentation, change: (b: Box) => { size: THREE.Vector3; up: number } = (b) => ({ size: b.size, up: 0 })) => {
        const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color, roughness: 0.8 }), list.length);
        list.forEach((b, i) => { const { size, up } = change(b); m.setMatrixAt(i, at.compose(b.at.clone().setY(b.at.y + up), turn.setFromAxisAngle(UP, b.turn), size)); });
        (m.castShadow = m.receiveShadow = true, m.computeBoundingSphere());
        return m;
      };
      const of = (...kinds: Box["kind"][]) => course.boxes.filter((b) => kinds.includes(b.kind)), flat = of("rest", "stone", "ledge");
      return [
        many(of("pier"), pale), many(of("gate"), edge), many(of("arch"), stand), many(flat, edge), arrows(),
        // The part to land on, with the rim showing around it.
        many(flat, stand, (b) => { const rim = b.kind === "rest" ? 0.5 : 0.24; return { size: new THREE.Vector3(b.size.x - rim, 0.06, b.size.z - rim), up: b.size.y / 2 }; }),
      ];
    }
    /** What throws you back onto the ramp, at the front of every ledge. */
    function arrows() {
      const shape = new THREE.Shape([[-1, 0], [0, 0.7], [1, 0], [1, 0.4], [0, 1.1], [-1, 0.4]].map(([x, y]) => new THREE.Vector2(x, y))), ledges = course.rests.filter((r) => r.push), m = new THREE.Matrix4(), p = new THREE.Vector3();
      const all = new THREE.InstancedMesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: edge, emissive: edge, emissiveIntensity: 0.35, roughness: 0.6 }), ledges.length * 2);
      ledges.forEach((r, i) => [0, 1].forEach((k) => all.setMatrixAt(i * 2 + k, m.makeRotationY(Math.atan2(-r.way.x, -r.way.z)).setPosition(p.copy(r.at).addScaledVector(r.way, r.long - 1 - LEDGE.pad + 0.1 + k * 0.85).setY(r.at.y + 0.05)))));
      (all.receiveShadow = true, all.computeBoundingSphere());
      return all;
    }
    /** Two flags where each stage begins, standing on the platform. */
    function flags() {
      const g = new THREE.Group(), post = new THREE.MeshStandardMaterial({ color: 0xf2f2ee }), cloth = new THREE.MeshStandardMaterial({ color: edge, side: THREE.DoubleSide });
      const pole = new THREE.CylinderGeometry(0.06, 0.08, 3.6, 8).translate(0, 1.8, 0), sheet = new THREE.PlaneGeometry(1.1, 0.7).translate(0.58, 3.2, 0), all = course.rests.flatMap((r, n) => [-1, 1].map((side) => ({ r, side, last: n === course.rests.length - 1 })));
      const poles = new THREE.InstancedMesh(pole, post, all.length), sheets = new THREE.InstancedMesh(sheet, cloth, all.length), m = new THREE.Matrix4();
      all.forEach(({ r, side }, i) => {
        const p = new THREE.Vector3(side * (r.wide / 2 - 0.3), 0, 0).applyAxisAngle(UP, Math.atan2(-r.way.x, -r.way.z)).add(r.at);
        m.makeRotationY(Math.atan2(-r.way.x, -r.way.z) + (side < 0 ? Math.PI : 0)).setPosition(p);
        (poles.setMatrixAt(i, m), sheets.setMatrixAt(i, m));
      });
      (poles.castShadow = sheets.castShadow = true, poles.computeBoundingSphere(), sheets.computeBoundingSphere(), g.add(poles, sheets));
      return g;
    }
    function sea() {
      const dark = level.light === "night", m = new THREE.Mesh(new THREE.CircleGeometry(1900, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: dark ? 0x14233f : level.light === "overcast" ? 0x50707c : 0x2f7f9e, roughness: 0.28, metalness: 0.1 }));
      m.position.copy(course.line[course.line.length >> 1].at).setY(course.floor);
      return m;
    }
    /** Rocks that stand in the sea beside the course, with trees on top: without them there'd be no telling how high and fast it is. */
    function stacks() {
      const random = seeded(number * 97 + 5), places: { at: THREE.Vector3; wide: number }[] = [];
      for (let i = 0; i < course.line.length; i += 9) for (const side of [-1, 1]) {
        const p = course.line[i], far = 34 + random() * 95, at = p.at.clone().add(new THREE.Vector3(-p.way.z * side * far, 0, p.way.x * side * far)), wide = 7 + random() * 11;
        if (course.line.some((q) => Math.hypot(q.at.x - at.x, q.at.z - at.z) < wide * 1.3 + 14) || places.some((q) => Math.hypot(q.at.x - at.x, q.at.z - at.z) < (q.wide + wide) * 1.25)) continue;
        places.push({ at: at.setY(Math.max(course.floor + 12, p.at.y - 4 - random() ** 2 * 120)), wide });
      }
      const rock = new THREE.CylinderGeometry(0.86, 1.2, 1, 11, 7).translate(0, -0.5, 0).toNonIndexed(), spot = rock.getAttribute("position"), colors: number[] = [], grass = new THREE.Color(level.light === "night" ? 0x33506a : 0x6d9a55), stone = new THREE.Color(level.light === "night" ? 0x3c4a66 : 0x9b8d7e), c = new THREE.Color();
      for (let i = 0; i < spot.count; i++) {
        const x = spot.getX(i), y = spot.getY(i), z = spot.getZ(i), round = Math.atan2(z, x), k = y > -0.001 ? 1 : 1 + 0.13 * Math.sin(round * 3 + y * 23) + 0.08 * Math.sin(round * 5 - y * 41);
        spot.setXYZ(i, x * k, y, z * k);
        const up = Math.floor(i / 3) * 3; // one colour for a whole face
        c.copy([0, 1, 2].every((n) => spot.getY(up + n) > -0.001) ? grass : stone).offsetHSL(0, 0, Math.sin(y * 19) * 0.03);
        colors.push(c.r, c.g, c.b);
      }
      (rock.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3)), rock.computeVertexNormals());
      const all = new THREE.InstancedMesh(rock, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }), places.length), m = new THREE.Matrix4(), turn = new THREE.Quaternion();
      places.forEach((p, i) => all.setMatrixAt(i, m.compose(p.at, turn.setFromAxisAngle(UP, i * 1.7), new THREE.Vector3(p.wide, p.at.y - course.floor + 6, p.wide))));
      all.computeBoundingSphere();
      const trees = places.flatMap((p) => Array.from({ length: Math.round(p.wide * 0.7) }, (_, i) => { const a = i * 2.4, far = p.wide * 0.66 * Math.sqrt((i + 0.5) / (p.wide * 0.7)); return { x: p.at.x + Math.cos(a) * far, y: p.at.y - 0.1, z: p.at.z + Math.sin(a) * far, turn: a, scale: 2 + random() * 2.2 }; }));
      // Where the water breaks on them.
      const foam = new THREE.InstancedMesh(new THREE.CircleGeometry(1.5, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: level.light === "night" ? 0.1 : 0.32, depthWrite: false }), places.length);
      places.forEach((p, i) => foam.setMatrixAt(i, m.compose(new THREE.Vector3(p.at.x, course.floor + 0.3, p.at.z), turn.identity(), new THREE.Vector3(p.wide, 1, p.wide))));
      foam.computeBoundingSphere();
      return [all, foam, art.many("arena/tree", trees, false)];
    }
  },
};
