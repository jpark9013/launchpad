// Races the real cars with drivers of different skill. `npm run check` counts how often each wins at the first try.
import { Physics } from "../engine/physics.ts";
import { Race } from "../game/sim.ts";
import { TRACKS } from "../game/track.ts";

/** How bravely it corners, how far its steering is off, and how late it reacts, in seconds. */
const DRIVERS = { idle: null, casual: { brave: 0.72, shake: 0.26, late: 0.2 }, regular: { brave: 0.98, shake: 0.14, late: 0.14 }, expert: { brave: 1.16, shake: 0.03, late: 0.05 } };
export const levels = [{ id: "meadow", tier: "easy" }, { id: "ridge", tier: "normal" }, { id: "serpent", tier: "hard" }];
const seeded = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export async function play(level, profile, seed) {
  const physics = await Physics.create(), random = seeded(seed * 31), race = new Race(physics, TRACKS.find((t) => t.id === level.id), level.tier, seed % 3, random);
  const d = DRIVERS[profile], dt = 1 / 60, late = [];
  let off = 0;
  try {
    for (let t = 0; t < 240 && !race.over; t += dt) {
      if (d) {
        off += ((random() - 0.5) * 2 * d.shake - off) * 0.06;
        late.push(race.drive(race.me, d.brave));
      }
      const now = late.length > (d?.late ?? 0) / dt ? late.shift() : null;
      race.step(dt, now ? { ...now, steer: now.steer + off * 3 } : { gas: 0, steer: 0 });
      if (!d && t > 20) return false;
      if (race.racers.some((r) => r !== race.me && r.done !== null)) return false;
    }
    return race.over && race.place === 1;
  } finally { physics.dispose(); }
}
