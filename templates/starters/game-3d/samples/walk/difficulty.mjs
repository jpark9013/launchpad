// Plays the real fight with players of different skill. `npm run check` counts how often each clears a level at the first try.
import * as THREE from "three";
import { Physics } from "../engine/physics.ts";
import { LEVELS } from "../game/level.ts";
import { Fight, seeded } from "../game/sim.ts";

/** Seconds to react, radians of unsteady aim, how fast it turns, and the health it goes to hide at. */
const PLAYERS = {
  idle: null,
  casual: { react: 0.55, shake: 0.075, turn: 3.2, careful: 0, strafe: 0.2 },
  regular: { react: 0.34, shake: 0.04, turn: 5.5, careful: 40, strafe: 0.6 },
  expert: { react: 0.2, shake: 0.014, turn: 10, careful: 60, strafe: 1 },
};
const RULES = { easy: "easy", normal: "normal", hard: "hard" };
export const levels = [{ id: "corner", tier: "easy" }, { id: "market", tier: "normal" }, { id: "blackout", tier: "hard" }];

export async function play(level, profile, seed) {
  const physics = await Physics.create(), fight = new Fight(physics, LEVELS.find((l) => l.id === level.id), RULES[level.tier], seed);
  const p = PLAYERS[profile], random = seeded(seed * 97 + 5), dt = 1 / 30;
  let yaw = 0, pitch = 0, target = null, seen = 0, way = [], think = 0, side = 1, hiding = false;
  const off = { x: 0, y: 0 };
  try {
    for (let t = 0; t < 110 && !fight.over; t += dt) {
      const want = { x: 0, z: 0, sprint: false, crouch: false, jump: false, holding: false, aim: false, fire: false, pull: false, reload: false, weapon: null, forward: { x: 0, y: 0, z: -1 } };
      if (p) {
        const { player } = fight, eyes = player.eyes, alive = fight.enemies.filter((e) => e.health > 0);
        const visible = alive.filter((e) => physics.sees(eyes, e.walker.eyes)).sort((a, b) => a.walker.eyes.distanceTo(eyes) - b.walker.eyes.distanceTo(eyes));
        if (visible[0] !== target) (target = visible[0] ?? null, seen = 0);
        seen += dt;
        think -= dt;
        if (think <= 0) {
          (think = 0.5 + random() * 0.5, side = random() < 0.5 ? -1 : 1);
          (off.x = (random() - 0.5) * 2 * p.shake, off.y = (random() - 0.5) * 2 * p.shake);
          hiding = fight.health < p.careful || (hiding && fight.health < 85);
          const spot = hiding ? fight.hides().filter((h) => alive.every((e) => !physics.sees(h.clone().setY(0.9), e.walker.eyes))).sort((a, b) => a.distanceTo(player.feet) - b.distanceTo(player.feet))[0] : null;
          const near = alive.toSorted((a, b) => a.walker.feet.distanceTo(player.feet) - b.walker.feet.distanceTo(player.feet))[0];
          way = spot ? fight.path(player.feet, spot) : near && !target ? fight.path(player.feet, near.walker.feet) : [];
        }
        while (way[0] && way[0].clone().setY(0).distanceTo(player.feet.setY(0)) < 0.6) way.shift();
        if (way[0]) { const d = way[0].clone().sub(player.feet).setY(0).normalize(); (want.x = d.x, want.z = d.z, want.sprint = hiding); }
        else if (target && !hiding) { const d = target.walker.feet.sub(player.feet).setY(0).normalize(); (want.x = -d.z * side * p.strafe, want.z = d.x * side * p.strafe); }
        want.crouch = hiding && !way.length;
        const look = target ? target.walker.eyes.add(new THREE.Vector3(0, profile === "expert" ? -0.05 : -0.45, 0)).sub(eyes) : way[0] ? way[0].clone().sub(player.feet) : null;
        if (look) {
          const y = Math.atan2(-look.x, -look.z) + off.x, up = Math.atan2(look.y, Math.hypot(look.x, look.z)) + off.y, most = p.turn * dt;
          const turn = Math.atan2(Math.sin(y - yaw), Math.cos(y - yaw));
          (yaw += THREE.MathUtils.clamp(turn, -most, most), pitch += THREE.MathUtils.clamp(up - pitch, -most, most));
          if (target && seen > p.react && Math.abs(turn) < 0.09) (want.fire = true, want.pull = Math.round(t / dt) % (profile === "casual" ? 14 : 9) === 0);
        }
        want.weapon = profile === "casual" ? 1 : 0;
        want.forward = { x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) };
      }
      fight.step(dt, want);
    }
    return fight.over && fight.health > 0;
  } finally { physics.dispose(); }
}
