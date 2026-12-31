// Flies the real missions with pilots of different skill. `npm run check` counts how often each finishes at the first try.
import * as THREE from "three";
import { Trip } from "../game/sim.ts";
import { MISSIONS } from "../game/world.ts";

/** How hard it leans, how far its hands are off, how late it reacts in seconds, how close it dares to the ground, and how often it uses full speed. */
const PILOTS = { idle: null, casual: { lean: 0.6, shake: 0.5, late: 0.3, over: 38, fast: 0 }, regular: { lean: 0.8, shake: 0.24, late: 0.17, over: 26, fast: 0.4 }, expert: { lean: 1, shake: 0.05, late: 0.06, over: 18, fast: 0.9 } };
export const levels = [{ id: "post", tier: "easy" }, { id: "rings", tier: "normal" }, { id: "rescue", tier: "hard" }];
const seeded = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const { clamp } = THREE.MathUtils;

/** What a pilot with perfect hands would do now. It keeps its own notes in `mind`. */
export function pilot(trip, p, mind) {
  const { plane, goal, world } = trip, at = plane.position;
  if (!goal) return { x: 0, y: 0, gas: 0, drop: false };
  if (mind.goal !== trip.next || trip.gone) (mind.goal = trip.next, mind.leg = 0);
  if (trip.rolling) return { x: 0, y: plane.speed > plane.is.slow + 2 ? 1 : 0, gas: 1, drop: false };
  let to = trip.where(goal), gas = p.fast, slope = null;
  if (goal.do === "land") {
    // Out to a point on the strip's own line, then down along it.
    const s = world.site(goal.at), way = new THREE.Vector3(-Math.sin(s.turn), 0, -Math.cos(s.turn));
    if (mind.leg === 0) (mind.from = Math.sign(new THREE.Vector3().subVectors(at, to).dot(way)) || 1, mind.leg = 1);
    const along = new THREE.Vector3().subVectors(at, to).dot(way) * mind.from, side = Math.abs(new THREE.Vector3().subVectors(at, to).cross(way).y);
    const gate = to.clone().addScaledVector(way, mind.from * 480).setY(to.y + 62);
    if (mind.leg === 1 && Math.hypot(at.x - gate.x, at.z - gate.z) < 90) mind.leg = 2;
    if (mind.leg === 2 && (along < -40 && trip.high > 5 || (along < 200 && side > 45))) (mind.leg = 1, mind.from *= along < 0 ? -1 : 1);
    if (mind.leg === 1) (to = gate, gas = Math.min(0, p.fast));
    else (gas = -1, slope = clamp((to.y + clamp((along - 60) * 0.125, 0, 62) - at.y) / 45, -0.16, 0.1) - (along > 60 ? 0.125 : 0.05), to = to.clone().addScaledVector(way, mind.from * (along - 75)));
  } else if (goal.do === "drop") to = to.clone().setY(to.y + 40);
  if (slope === null) for (let k = 40; k < 330; k += 45) { const f = plane.forward; to.y = Math.max(to.y, world.floor(at.x + f.x * k, at.z + f.z * k) + p.over); }
  const turn = Math.atan2(-(to.x - at.x), -(to.z - at.z)) - Math.atan2(-plane.forward.x, -plane.forward.z), off = -Math.atan2(Math.sin(turn), Math.cos(turn));
  const flat = Math.max(30, Math.hypot(to.x - at.x, to.z - at.z)), climb = Math.asin(clamp(plane.forward.y, -1, 1)), want = slope ?? clamp(Math.atan2(to.y - at.y, Math.min(flat, 150)), -0.5, 0.6);
  // Too close to turn into: straight on, then round again.
  if (slope === null && flat < 170 && Math.abs(off) > 0.8) mind.wide = true;
  if (flat > 260 || Math.abs(off) < 0.3) mind.wide = false;
  const bank = mind.wide ? 0 : clamp(off * 1.7, -p.lean, p.lean);
  const aim = goal.do === "drop" ? trip.aim() : null;
  return { x: clamp((bank - plane.bank) * 2.2, -1, 1), y: clamp((want - climb) * 3 + Math.abs(plane.bank) * 0.25, -1, 1), gas, drop: Boolean(aim && Math.hypot(aim.x - to.x, aim.z - to.z) < trip.help.drop * 0.6) };
}

export async function play(level, profile, seed) {
  const random = seeded(seed * 71), trip = new Trip(MISSIONS.find((m) => m.id === level.id), level.tier, random), p = PILOTS[profile], dt = 1 / 30, late = [], mind = {}, off = { x: 0, y: 0 };
  while (!trip.over) {
    let want = { x: 0, y: 0, gas: 0, drop: false };
    if (p) {
      late.push(pilot(trip, p, mind));
      for (const k of ["x", "y"]) off[k] += ((random() - 0.5) * 2 * p.shake - off[k]) * 0.1;
      const now = late.length > p.late / dt ? late.shift() : null;
      if (now) want = { ...now, x: clamp(now.x + off.x * 2, -1, 1), y: clamp(now.y + off.y * 2, -1, 1) };
    }
    trip.step(dt, want);
  }
  play.last = trip;
  return trip.events.some((e) => e.type === "won");
}
