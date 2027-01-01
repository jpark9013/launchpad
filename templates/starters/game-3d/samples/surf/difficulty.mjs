// Rides every map with pilots of different skill, on the same keys and physics as a player. `npm run check` counts how often each finishes in time.
// Below it rides with the rivals, who have to do far better than those: whoever races you knows the map.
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

/** Every rival on every map and difficulty, three times over. They finish, and hardly ever fall. */
async function rivals() {
  const report = [], wrong = [];
  for (const level of LEVELS) {
    const rides = [];
    for (const difficulty of ["easy", "normal", "hard"]) for (let seed = 1; seed <= 3; seed++) {
      const physics = await Physics.create(), run = new Run(physics, level, difficulty, { random: seeded(seed * 31) });
      while (!run.over && run.rivals.some((r) => r.rider.done === null)) run.step(1 / 60, NOTHING);
      for (const { rider } of run.rivals) rides.push({ done: rider.done !== null, stage: rider.stage, falls: rider.falls });
      physics.dispose();
    }
    const falls = rides.map((r) => r.falls).sort((a, b) => a - b), finished = rides.filter((r) => r.done).length, clean = falls.filter((n) => n <= 2).length, median = falls[falls.length >> 1];
    report.push({ id: level.id, rides: rides.length, finished, median, most: falls.at(-1), "2 or fewer": clean });
    if (level.tier === "extreme" ? !finished || rides.some((r) => !r.stage) : finished < rides.length || median > 0 || clean < rides.length * 0.9) wrong.push(level.id);
  }
  console.log("Rivals, and how often they fall");
  console.table(report);
  if (wrong.length) throw new Error(`Rivals don't ride ${wrong.join(", ")} well enough to race against. Look where they fall: one spot is a mistake in the map, many are in RIVALS or the Pilot.`);
}
// The check plays the levels in several processes, which have SHARE set. Once is enough for this.
if (!process.env.SHARE) await rivals();
