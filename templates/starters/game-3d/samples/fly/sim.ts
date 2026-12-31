import * as THREE from "three";
import { PLANE, Plane } from "../engine/plane.ts";
import { type Goal, type Mission, World } from "./world.ts";

/** The rules of a flight, without a screen or a sound, so test/ can fly it. What happens is told through `events`. */
export const HELP = {
  easy: { time: 2.7, planes: 5, ring: 24, drop: 48, sink: 13, wind: 0.4, guide: 1 },
  normal: { time: 1.8, planes: 3, ring: 19, drop: 36, sink: 10, wind: 1, guide: 0.6 },
  hard: { time: 1.42, planes: 2, ring: 15, drop: 28, sink: 7.5, wind: 1, guide: 0 },
} as const;
export interface Intent { /** Right and up positive. */ x: number; y: number; /** -1 slows, 1 speeds up. */ gas: number; drop: boolean }
export type Event = { type: "ring" } | { type: "fall" } | { type: "delivered"; at: THREE.Vector3 } | { type: "missed"; at: THREE.Vector3 } | { type: "touch" } | { type: "landed"; say: string } | { type: "takeoff" } | { type: "crash"; at: THREE.Vector3; sea: boolean } | { type: "back" } | { type: "won" } | { type: "lost"; why: string };
export interface Parcel { at: THREE.Vector3; was: THREE.Vector3; go: THREE.Vector3 }

export class Trip {
  readonly world: World;
  readonly plane = new Plane({ ...PLANE });
  readonly help: (typeof HELP)[keyof typeof HELP];
  readonly mission: Mission;
  events: Event[] = [];
  parcels: Parcel[] = [];
  /** Which goal is next. */
  next = 0;
  /** Seconds left, and seconds flown. */
  left: number;
  time = 0;
  planes: number;
  over = false;
  /** Wheels on a strip. */
  rolling = true;
  /** Seconds until the next plane is ready after a crash. */
  gone = 0;
  private stopped = 0;
  private cool = 0;
  private gust = new THREE.Vector3();
  private random: () => number;

  constructor(mission: Mission, difficulty: keyof typeof HELP, random: () => number = Math.random) {
    (this.mission = mission, this.help = HELP[difficulty], this.random = random, this.planes = HELP[difficulty].planes);
    this.world = new World(mission);
    const home = this.world.sites[0];
    this.plane.place(this.onStrip(home, -100), home.turn);
    this.plane.speed = 0;
    let far = 0, from = new THREE.Vector3(home.x, 0, home.z);
    for (const g of mission.goals) { const to = this.where(g); (far += Math.hypot(to.x - from.x, to.z - from.z) + (g.do === "land" ? 520 : 60), (from = to)); }
    this.left = Math.ceil((far / PLANE.cruise) * this.help.time);
  }
  get goal(): Goal | undefined { return this.mission.goals[this.next]; }
  where(g: Goal) {
    if (g.do === "ring") return new THREE.Vector3(g.at[0], this.world.floor(...g.at) + g.up, g.at[1]);
    const s = this.world.site(g.at);
    return new THREE.Vector3(s.x, s.y, s.z);
  }
  /** Rings face the way you come from and the way you go next. */
  facing(i: number) {
    const all = this.mission.goals, a = i ? this.where(all[i - 1]) : new THREE.Vector3(this.world.sites[0].x, 0, this.world.sites[0].z), b = this.where(all[Math.min(all.length - 1, i + 1)]);
    return Math.atan2(-(b.x - a.x), -(b.z - a.z));
  }
  private onStrip(s: { x: number; y: number; z: number; turn: number }, along: number) { return new THREE.Vector3(s.x - Math.sin(s.turn) * along, s.y + 1, s.z - Math.cos(s.turn) * along); }
  /** Metres over whatever is below. */
  get high() { const p = this.plane.position; return p.y - this.world.floor(p.x, p.z); }
  /** Where a parcel would land if it were dropped now. */
  aim() {
    const p = this.plane.position.clone(), v = this.plane.forward.multiplyScalar(this.plane.speed);
    for (let t = 0; t < 12 && p.y > this.world.floor(p.x, p.z); t += 0.05) (p.addScaledVector(v, 0.05), (v.y -= 14 * 0.05));
    return p.setY(this.world.floor(p.x, p.z));
  }

  step(seconds: number, want: Intent) {
    this.events = [];
    this.parcels = this.parcels.filter((b) => this.fall(b, seconds));
    if (this.over) return void (this.gone || this.fly(seconds, { x: 0, y: 0, gas: 0, drop: false }));
    (this.time += seconds, this.left -= seconds, this.cool -= seconds);
    if (this.left <= 0) return this.end("Out of time");
    if (this.gone > 0) { this.gone -= seconds; if (this.gone <= 0) this.back(); return; }
    this.fly(seconds, want);
    if (this.gone || this.over) return;
    const { goal, plane } = this;
    if (goal?.do === "ring" && this.where(goal).distanceTo(plane.position) < this.help.ring) (this.events.push({ type: "ring" }), this.done());
    if (want.drop && this.cool <= 0 && !this.rolling) (this.parcels.push({ at: plane.position.clone(), was: plane.position.clone(), go: plane.forward.multiplyScalar(plane.speed) }), (this.cool = 0.8), this.events.push({ type: "fall" }));
  }

  private fly(seconds: number, want: Intent) {
    const { plane, world } = this, p = plane.position;
    if (this.rolling) return this.roll(seconds, want);
    // The wind comes and goes, and pushes the plane rather than turning it.
    const w = this.mission.wind * this.help.wind;
    if (w) this.gust.lerp(new THREE.Vector3((this.random() - 0.5) * 60, (this.random() - 0.5) * 26, (this.random() - 0.5) * 60), 1 - Math.exp(-1.2 * seconds));
    const strip = world.strip(p.x, p.z), high = this.high;
    if (this.goal?.do === "land" && want.gas <= 0) want = this.guide(want);
    // Close over a strip the last metres are gentle by themselves.
    const y = strip && high < 7 && want.gas <= 0 && plane.forward.y < -0.1 ? Math.max(want.y, 0.55) : want.y;
    plane.step(seconds, { x: want.x, y, gas: want.gas });
    if (w) p.addScaledVector(this.gust, w * seconds);
    if (p.y > 420) p.y = 420;
    if (this.high > 1) return;
    const sink = -plane.forward.y * plane.speed;
    if (strip && sink < this.help.sink && Math.abs(plane.bank) < 0.6) {
      (this.rolling = true, this.stopped = 0, p.setY(strip.y + 1), this.events.push({ type: "touch" }));
      this.level(1);
      return;
    }
    this.crash();
  }
  /** Roughly lined up with the strip and not speeding, the plane finds the middle and the slope down by itself, as much as the difficulty allows. */
  private guide(want: Intent): Intent {
    const { plane, help } = this, s = this.world.site((this.goal as { at: string }).at), f = plane.forward, dx = plane.position.x - s.x, dz = plane.position.z - s.z;
    const ways = f.x * -Math.sin(s.turn) + f.z * -Math.cos(s.turn) > 0 ? 1 : -1, heading = s.turn + (ways < 0 ? Math.PI : 0);
    const before = -(dx * -Math.sin(heading) + dz * -Math.cos(heading)), side = dx * Math.cos(heading) - dz * Math.sin(heading), turn = heading - Math.atan2(-f.x, -f.z), off = -Math.atan2(Math.sin(turn), Math.cos(turn));
    if (!help.guide || before < -110 || before > 620 || Math.abs(side) > 110 || Math.abs(off) > 0.7) return want;
    const lean = THREE.MathUtils.clamp((off - Math.atan2(side, 90)) * 1.7, -0.7, 0.7), climb = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1));
    const slope = THREE.MathUtils.clamp((s.y + THREE.MathUtils.clamp((before - 60) * 0.125, 0, 70) - plane.position.y) / 45, -0.17, 0.1) - (before > 60 ? 0.125 : 0.05);
    const hands = (v: number, by: number) => THREE.MathUtils.clamp(v * (1 - help.guide * 0.5) + THREE.MathUtils.clamp(by, -1, 1) * help.guide, -1, 1);
    return { ...want, x: hands(want.x, (lean - plane.bank) * 2.2), y: hands(want.y, (slope - climb) * 3) };
  }
  /** On the wheels: it brakes by itself where it's meant to stop, and lifts off once it's fast enough. */
  private roll(seconds: number, want: Intent) {
    const { plane, goal, world } = this, p = plane.position, strip = world.strip(p.x, p.z), here = goal?.do === "land" && strip?.id === goal.at;
    plane.speed = THREE.MathUtils.clamp(plane.speed + (here ? -11 : want.gas < 0 ? -13 : 11) * seconds, 0, plane.is.fast);
    plane.turn.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -want.x * Math.min(1, plane.speed / 12) * 0.7 * seconds));
    this.level(1 - Math.exp(-8 * seconds));
    plane.roll(seconds);
    if (!strip) return this.high > 1.6 || plane.speed > plane.is.slow * 0.8 ? void (this.rolling = false) : this.crash();
    p.setY(strip.y + 1);
    if (here) {
      if (plane.speed > 0.5) return;
      if ((this.stopped += seconds) < 1) return;
      (this.events.push({ type: "landed", say: goal.say ?? "Landed" }), this.done());
      if (!this.over) this.turnRound(strip); // ready to go, with the whole strip ahead
    } else if (plane.speed > plane.is.slow && (want.y > 0.1 || plane.speed > plane.is.cruise)) (this.rolling = false, plane.turn.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.12)), (p.y += 0.3), this.events.push({ type: "takeoff" }));
  }
  private turnRound(s: { x: number; y: number; z: number; turn: number }) {
    const to = this.goal ? this.where(this.goal) : new THREE.Vector3(), way = Math.sign((to.x - s.x) * -Math.sin(s.turn) + (to.z - s.z) * -Math.cos(s.turn)) || 1;
    this.plane.place(this.onStrip(s, -100 * way), s.turn + (way < 0 ? Math.PI : 0));
    this.plane.speed = 0;
  }
  private level(part: number) {
    const f = this.plane.forward;
    this.plane.turn.slerp(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-f.x, -f.z)), part);
  }
  private crash() {
    const p = this.plane.position;
    (this.planes--, this.events.push({ type: "crash", at: p.clone(), sea: this.world.height(p.x, p.z) < 0 }));
    this.gone = 1.6;
    if (this.planes <= 0) this.end("No planes left");
  }
  /** A new plane, high up on the way to the goal. */
  private back() {
    const to = this.goal ? this.where(this.goal) : new THREE.Vector3(), p = this.plane.position, away = new THREE.Vector3(p.x - to.x, 0, p.z - to.z), far = Math.max(420, away.length());
    away.normalize().multiplyScalar(far).add(to);
    let top = 0;
    for (let i = 0; i <= 10; i++) top = Math.max(top, this.world.floor(THREE.MathUtils.lerp(away.x, to.x, i / 10), THREE.MathUtils.lerp(away.z, to.z, i / 10)));
    (this.gone = 0, this.rolling = false, this.gust.set(0, 0, 0));
    this.plane.place(away.setY(top + 45), Math.atan2(-(to.x - away.x), -(to.z - away.z)));
    this.events.push({ type: "back" });
  }
  private fall(b: Parcel, seconds: number) {
    (b.was.copy(b.at), b.at.addScaledVector(b.go, seconds), (b.go.y -= 14 * seconds));
    if (b.at.y > this.world.floor(b.at.x, b.at.z)) return true;
    const { goal } = this, to = goal?.do === "drop" ? this.where(goal) : null, hit = to && Math.hypot(b.at.x - to.x, b.at.z - to.z) < this.help.drop;
    this.events.push({ type: hit ? "delivered" : "missed", at: b.at.clone() });
    if (hit && !this.over) this.done();
    return false;
  }
  private done() { if (++this.next >= this.mission.goals.length) ((this.over = true), this.events.push({ type: "won" })); }
  private end(why: string) { ((this.over = true), this.events.push({ type: "lost", why })); }
}
