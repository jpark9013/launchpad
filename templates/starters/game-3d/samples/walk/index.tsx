import * as THREE from "three";
import { FirstPerson } from "@/engine/cameras";
import { type Actor } from "@/engine/art";
import type { Game } from "@/engine/game";
import { LIGHT } from "@/engine/stage";
import { FIRST, type Hud, HudView } from "./hud";
import { LEVELS, type Thing } from "./level";
import { type Enemy, Fight, WEAPONS } from "./sim";

const CITY = 4.6; // the city pack is a model railway: this makes a car as long as a car
const HOUSES = ["city/building-a", "city/building-b", "city/building-c", "city/building-d", "city/building-e", "city/building-f", "city/building-g", "city/building-h"];
const CARS = ["city/car-sedan", "city/car-hatchback", "city/car-taxi", "city/car-stationwagon", "city/car-police"];

export const game: Game<Hud> = {
  tagline: "Clear the block. Stay behind something.",
  controls: {
    move: "Move", look: true,
    actions: [
      { id: "fire", label: "Fire", keys: [], mouse: 0, pad: [7], touch: "main" },
      { id: "aim", label: "Aim", keys: ["KeyQ"], mouse: 2, pad: [6], touch: "side" },
      { id: "jump", label: "Jump", keys: ["Space"], pad: [0], touch: "side" },
      { id: "crouch", label: "Crouch", keys: ["KeyC", "ControlLeft"], pad: [1], touch: "side" },
      { id: "reload", label: "Reload", keys: ["KeyR"], pad: [2], touch: "side" },
      { id: "swap", label: "Swap", keys: ["KeyE"], pad: [3], touch: "side" },
      { id: "sprint", label: "Sprint", keys: ["ShiftLeft"], pad: [4] },
      { id: "one", label: "Marksman", keys: ["Digit1"] },
      { id: "two", label: "Repeater", keys: ["Digit2"] },
      { id: "three", label: "Scatter", keys: ["Digit3"] },
    ],
  },
  tips: ["A red light means someone is about to fire. Get behind something.", "Hits to the head count double.", "Out of sight for four seconds, you heal."],
  levels: LEVELS,
  models: [...HOUSES, ...CARS, "city/dumpster", "city/bush", "city/streetlight", "shooter/wall-low", "shooter/wall-high", "prototype/box-c", "shooter/blaster", "shooter/blaster-repeater", "arena/character-soldier"],
  sounds: ["shooter-blaster", "shooter-blaster-repeater", "shooter-enemy-hurt", "shooter-enemy-destroy", "shooter-weapon-change", "shooter-jump-a", "shooter-land", "impact-light-soft", "impact-heavy-soft", "mechanical-ratchet-light", "digital-blip-subtle", "notification-success-fanfare", "notification-failure-fall"],
  first: FIRST,
  Hud: HudView,

  start({ stage, physics, input, sound, art, effects, root, settings, show, finish }, number, difficulty) {
    const level = LEVELS[number], fight = new Fight(physics, level, difficulty, Date.now()), { plan, player } = fight;
    stage.setLight(LIGHT[level.light], 34);
    root.add(street(plan.things));

    const eye = new FirstPerson(stage.camera);
    eye.yaw = player.feet.z > 0 ? 0 : Math.PI;
    const hands = new THREE.Group(), guns = WEAPONS.map((w) => art.model(w.model, { scale: 0.13, shadow: false }));
    for (const g of guns) (g.rotateY(Math.PI), hands.add(g));
    (stage.scene.add(stage.camera), stage.camera.add(hands));
    const people = new Map<Enemy, { actor: Actor; glint: THREE.Mesh; from: THREE.Vector3; to: THREE.Vector3 }>();
    const was = player.eyes, is = player.eyes, centre = player.feet;
    let weapon: number | null = null, crouch = false, step = 0, back = 0, dip = 0, hits = 0, ouches = 0, side = 0;
    show({ ...FIRST, left: fight.left, hint: input.device === "touch" ? "Drag left to move, right to look" : "" });
    sound.music(level.light === "night" ? "dark" : "tense");

    return {
      centre,
      tour: { at: new THREE.Vector3(), far: 13, high: 8 },
      step(seconds) {
        eye.shake.calm = settings.calm;
        const aim = input.held("aim");
        if (input.pressed("crouch")) crouch = !crouch;
        if (input.pressed("sprint") || input.pressed("jump")) crouch = false;
        weapon = input.pressed("swap") ? (fight.weapon + 1) % WEAPONS.length : input.pressed("one") ? 0 : input.pressed("two") ? 1 : input.pressed("three") ? 2 : null;
        was.copy(is);
        for (const p of people.values()) p.from.copy(p.to);
        const go = eye.heading(input.move);
        // On touch a stick pushed all the way forward runs.
        const sprint = input.move.y > 0.5 && (input.held("sprint") || (input.device === "touch" && Math.hypot(input.move.x, input.move.y) > 0.97));
        fight.step(seconds, { ...go, sprint, crouch, jump: input.pressed("jump"), holding: input.held("jump"), aim, fire: input.held("fire"), pull: input.pressed("fire"), reload: input.pressed("reload"), weapon, forward: eye.forward });
        is.copy(player.eyes);
        centre.copy(player.feet);
        side = input.move.x;
        for (const e of fight.enemies) if (!people.has(e)) people.set(e, person(e));
        for (const [e, p] of people) p.to.copy(e.walker.feet);

        const pace = Math.hypot(player.velocity.x, player.velocity.z);
        if (player.grounded && (step += pace * seconds) > 2.3) ((step = 0), sound.play("impact-light-soft", { volume: 0.22, vary: 0.2 }));
        for (const e of fight.events) tell(e);
        show({ health: Math.ceil(fight.health), ammo: fight.ammo[fight.weapon], clip: fight.gun.clip, weapon: fight.gun.name, reloading: fight.reloading > 0, left: fight.left, aiming: aim, ...(fight.time > 4 ? { hint: "" } : {}) });
      },
      draw(alpha, seconds) {
        const pace = player.grounded ? Math.hypot(player.velocity.x, player.velocity.z) : 0, aim = input.held("aim") && !fight.reloading, look = input.takeLook(), slow = input.held("aim") ? 0.6 : 1;
        eye.look({ x: look.x * slow, y: look.y * slow }); // here and not in step, or a fast screen would see it turn in jerks
        eye.update(new THREE.Vector3().lerpVectors(was, is, alpha), seconds, { pace, side, fov: aim ? 48 : pace > 6.5 ? 82 : 75 });
        // The weapon in hand: it kicks, sways, comes up to the eye and goes down to reload.
        back *= Math.exp(-14 * seconds);
        dip += ((fight.reloading > 0 ? 0.32 : 0) - dip) * (1 - Math.exp(-12 * seconds));
        const sway = settings.calm ? 0 : Math.sin(fight.time * 7) * Math.min(1, pace / 6) * 0.008, k = 1 - Math.exp(-14 * seconds), narrow = Math.min(1, stage.camera.aspect);
        hands.position.lerp(new THREE.Vector3(aim ? 0 : 0.16 * narrow + 0.03, (aim ? -0.125 : -0.17) + Math.abs(sway) - dip, -0.42 + back), seconds ? k : 1);
        hands.position.x += sway * 0.5;
        hands.rotation.set(-dip * 1.6 + back * 0.8, 0, 0);
        guns.forEach((g, i) => (g.visible = i === fight.weapon));
        for (const [e, p] of people) {
          const o = p.actor.object;
          o.position.lerpVectors(p.from, p.to, alpha);
          o.rotation.y = e.heading + Math.PI;
          if (e.doing === "down") o.position.y -= Math.max(0, e.gone - 2.2) * 0.8;
          else {
            const v = Math.hypot(e.walker.velocity.x, e.walker.velocity.z);
            if (v > 0.5) p.actor.loop(v > 4.2 ? "sprint" : "walk", v > 4.2 ? 1 : 1.4); else p.actor.loop(e.walker.crouching ? "crouch" : "holding-both");
          }
          p.glint.visible = e.doing === "aim";
          p.glint.scale.setScalar(0.6 + Math.sin(fight.time * 30) * 0.3);
          p.actor.update(seconds);
          o.visible = e.gone < 5;
        }
      },
      dispose() { (hands.removeFromParent(), stage.camera.removeFromParent(), sound.music(null)); },
    };

    function tell(e: Fight["events"][number]) {
      if (e.type === "shot") {
        if (!e.by) {
          const from = hands.localToWorld(new THREE.Vector3(0, 0.06, -0.14));
          effects.line(from, e.to, 0xffe9a0, 0.012);
          if (e.first) (sound.play(fight.gun.sound, { volume: 0.5, pitch: fight.weapon === 2 ? 0.7 : 1 }), effects.light(from), eye.recoil(fight.gun.kick * (input.held("aim") ? 0.6 : 1), (Math.random() - 0.5) * fight.gun.kick * 0.4), (back = 0.05 + fight.gun.kick), eye.shake.add(fight.gun.kick * 2));
        } else (effects.line(e.from, e.to, 0xff6a4a, 0.02), sound.play("shooter-blaster", { at: e.from, volume: 0.6, pitch: 0.8 }), effects.light(e.from, 0xff6a4a, 14));
        if (e.hit === "wall") effects.burst(e.to, { color: [0xd9cfc0, 0x9a948a], count: 5, speed: 3, size: 0.07, life: 0.35, toward: e.normal, spread: 0.8 });
      }
      if (e.type === "hurt") (show({ hit: ++hits, head: e.head }), sound.play("shooter-enemy-hurt", { volume: 0.5, pitch: e.head ? 1.4 : 1 }), effects.burst(e.at, { color: [0xffb52e, 0xff7a3c], count: 9, speed: 4, size: 0.09, life: 0.4 }));
      if (e.type === "down") (people.get(e.enemy)?.actor.once("die", { stay: true }), sound.play("shooter-enemy-destroy", { volume: 0.6, at: e.enemy.walker.feet }));
      if (e.type === "aim") sound.play("digital-blip-subtle", { at: e.enemy.muzzle, volume: 0.9, pitch: 1.5 });
      if (e.type === "ouch") {
        const to = new THREE.Vector3().subVectors(e.from, player.eyes), angle = Math.atan2(-to.x, -to.z) - eye.yaw;
        (show({ ouch: ++ouches, from: (-angle * 180) / Math.PI }), eye.shake.add(0.5), sound.play("impact-heavy-soft", { volume: 0.7 }));
      }
      if (e.type === "reload") sound.play("mechanical-ratchet-light", { volume: 0.7 });
      if (e.type === "switch") sound.play("shooter-weapon-change", { volume: 0.5 });
      if (e.type === "jump") sound.play("shooter-jump-a", { volume: 0.25 });
      if (e.type === "land") (eye.land(e.speed), sound.play("shooter-land", { volume: Math.min(0.6, e.speed / 20) }));
      if (e.type === "wave") show({ say: e.number === 1 ? level.name : e.number === level.waves.length ? "Last wave" : `Wave ${e.number}` });
      if (e.type === "won" || e.type === "lost") {
        const won = e.type === "won";
        sound.play(won ? "notification-success-fanfare" : "notification-failure-fall", { vary: 0 });
        finish({ won, title: won ? "Block cleared" : "They got you", lines: [["Time", `${fight.time.toFixed(1)} s`], ["Down", String(fight.downed)], ["Accuracy", `${fight.shots ? Math.round((fight.hits / fight.shots) * 100) : 0}%`]] });
      }
    }
    function person(e: Enemy) {
      const actor = art.actor("arena/character-soldier", { height: 1.8 }), gun = art.model("shooter/blaster", { scale: 0.3 });
      gun.position.set(0, 0.5, 0.52);
      const glint = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff3b30, toneMapped: false }));
      (glint.position.set(0, 0.68, 0.85), (glint.visible = false), actor.object.add(gun, glint), root.add(actor.object));
      const at = e.walker.feet;
      return { actor, glint, from: at.clone(), to: at.clone() };
    }
    function street(things: Thing[]) {
      const g = new THREE.Group(), of = (kind: Thing["kind"]) => things.filter((t) => t.kind === kind);
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6d727b, roughness: 1 }));
      ground.receiveShadow = true;
      const slab = new THREE.InstancedMesh(new THREE.BoxGeometry(2.26, 0.1, 2.26), new THREE.MeshStandardMaterial({ roughness: 1 }), plan.paved.length), at = new THREE.Matrix4(), tint = new THREE.Color();
      plan.paved.forEach((p, i) => (slab.setMatrixAt(i, at.setPosition(p.x, 0, p.z)), slab.setColorAt(i, tint.setHSL(0.1, 0.06, 0.6 + ((i * 7) % 5) * 0.012))));
      slab.receiveShadow = true;
      g.add(ground, slab);
      for (const [kind, id, scale, up] of [["low", "shooter/wall-low", 1.06, 0], ["high", "shooter/wall-high", 1.55, 0], ["dumpster", "city/dumpster", 4, 0], ["bush", "city/bush", 3.4, 0], ["light", "city/streetlight", 5, 0]] as const) if (of(kind).length) g.add(art.many(id, of(kind).map((t) => ({ x: t.x, y: up, z: t.z, turn: t.turn, scale }))));
      const crates = of("crates").flatMap((t) => [{ x: t.x, z: t.z, turn: t.turn, scale: 2.05, y: 0 }, { x: t.x + 0.1, z: t.z, turn: t.turn + 0.25, scale: 1.7, y: 0.82 }]);
      if (crates.length) g.add(art.many("prototype/box-c", crates));
      CARS.forEach((id, i) => { const mine = of("car").filter((_, n) => n % CARS.length === i); if (mine.length) g.add(art.many(id, mine.map((t) => ({ x: t.x, y: 0.27, z: t.z, turn: t.turn, scale: CITY })))); });
      // Houses all round, looking in.
      const size = 2 * CITY, across = Math.ceil(plan.wide / size) + 1, deep = Math.ceil(plan.deep / size);
      const places = [...Array.from({ length: across }, (_, i) => (i - (across - 1) / 2) * size).flatMap((x) => [{ x, z: -plan.deep / 2 - size / 2, turn: 0 }, { x, z: plan.deep / 2 + size / 2, turn: Math.PI }]),
        ...Array.from({ length: deep }, (_, i) => (i - (deep - 1) / 2) * size).flatMap((z) => [{ x: -plan.wide / 2 - size / 2, z, turn: Math.PI / 2 }, { x: plan.wide / 2 + size / 2, z, turn: -Math.PI / 2 }])];
      HOUSES.forEach((id, i) => { const mine = places.filter((_, n) => (n * 5 + number * 3) % HOUSES.length === i); if (mine.length) g.add(art.many(id, mine.map((p) => ({ ...p, scale: CITY })))); });
      return g;
    }
  },
};
