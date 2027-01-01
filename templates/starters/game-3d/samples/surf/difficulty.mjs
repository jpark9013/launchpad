// Rides every map with pilots of different skill, on the same keys and physics as a player. `npm run check` counts how often each finishes in time.
import { Physics } from "../engine/physics.ts";
import { LEVELS } from "../game/levels.ts";
import { Pilot, Run, seeded, SKILL } from "../game/sim.ts";

export const levels = LEVELS.map(({ id, tier }) => ({ id, tier }));
const NOTHING = { x: 0, z: 0, jump: false };

export async function play({ id, tier }, profile, seed) {
  const physics = await Physics.create(), random = seeded(seed * 31), dt = 1 / 60;
  try {
    const run = new Run(physics, LEVELS.find((l) => l.id === id), tier === "extreme" ? "hard" : tier, { rivals: 0, random });
    const pilot = profile === "idle" ? null : new Pilot(run.course, run.me, SKILL[profile], random);
    while (!run.over && !(pilot === null && run.time > 10)) run.step(dt, pilot?.step(dt) ?? NOTHING);
    return run.me.done !== null;
  } finally { physics.dispose(); }
}
