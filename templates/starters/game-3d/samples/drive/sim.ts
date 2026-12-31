import * as THREE from "three";
import { Car, CAR, type CarKind, type Drive } from "../engine/car.ts";
import type { Physics } from "../engine/physics.ts";
import { Track, type TrackPlan } from "./track.ts";

/** The rules of the race, without a screen or a sound, so test/ can drive it. What happens is told through `events`. */
export const CARS: { name: string; about: string; model: string; kind: CarKind }[] = [
  { name: "Badger", about: "Holds on in every corner. Not the fastest.", model: "racing/vehicle-truck-green", kind: { ...CAR, top: 35, pull: 18, grip: 11, slide: 2.6 } },
  { name: "Comet", about: "The fastest in a straight line, and wide in the bends.", model: "racing/vehicle-truck-red", kind: { ...CAR, top: 38.5, pull: 16, grip: 8, steer: 0.56 } },
  { name: "Wasp", about: "Loves to slide, and fills its boost quickly.", model: "racing/vehicle-truck-yellow", kind: { ...CAR, top: 36, pull: 17, grip: 8.5, slide: 1.5, steer: 0.7 } },
];
const RIVALS = [{ name: "Moss", model: "racing/vehicle-truck-purple" }, { name: "Ruby", model: "racing/vehicle-truck-red" }, { name: "Pine", model: "racing/vehicle-truck-green" }];
/** How bravely the others corner, how much of their top speed they use, and how much of it they give up while far ahead of you. They drive the same cars by the same rules. */
export const RIVAL = { easy: { brave: 0.5, top: 0.55, wait: 0.55 }, normal: { brave: 0.8, top: 0.84, wait: 0.12 }, hard: { brave: 0.98, top: 0.95, wait: 0 } } as const;

export type Event = { type: "count"; left: number } | { type: "lap"; time: number; best: boolean } | { type: "boost" } | { type: "bump"; hard: number } | { type: "reset" } | { type: "done"; place: number };
export interface Racer { name: string; model: string; car: Car; /** Which point of the track it's at. */ at: number; laps: number; done: number | null; off: number; lane: number; nerve: number; lost: number; charge: number; boost: number; sliding: boolean }

export class Race {
  readonly track: Track;
  readonly racers: Racer[];
  readonly me: Racer;
  events: Event[] = [];
  /** Seconds until the start, then the seconds since. */
  count = 3.2;
  time = 0;
  lapTime = 0;
  best: number | null = null;
  over = false;
  /** This lap, ten times a second, to race against later: x, y, z, heading. */
  trace: number[] = [];
  bestTrace: number[] | null = null;
  readonly physics: Physics;
  private rival: (typeof RIVAL)[keyof typeof RIVAL];
  private random: () => number;

  constructor(physics: Physics, plan: TrackPlan, difficulty: keyof typeof RIVAL, pick: number, random: () => number = Math.random) {
    (this.physics = physics, this.rival = RIVAL[difficulty], this.random = random);
    const track = (this.track = new Track(plan)), solid = (g: THREE.BufferGeometry) => physics.shape(new THREE.Mesh(g)).setFriction(0.6);
    (solid(track.terrain()), solid(track.road()));
    const mine = CARS[pick] ?? CARS[0];
    this.racers = [{ name: "You", model: mine.model, kind: mine.kind }, ...RIVALS.map((r) => ({ ...r, kind: { ...CAR, top: 36 * this.rival.top } }))].map((r, i) => {
      // Two by two behind the line, with the player at the back.
      const row = i === 0 ? 3 : i - 1, at = track.line.length - 5 - row * 3, lane = (row % 2 ? 1 : -1) * plan.wide * 0.2;
      return { name: r.name, model: r.model, car: new Car(physics, track.at(at, lane), track.headingAt(at), r.kind), at, laps: -1, done: null, off: lane, lane, nerve: 0.94 + random() * 0.12, lost: 0, charge: 0, boost: 0, sliding: false };
    });
    this.me = this.racers[0];
    // Everyone is standing on their wheels before the first picture.
    for (let i = 0; i < 40; i++) (this.racers.forEach((r) => r.car.step(1 / 60, { gas: 0, steer: 0, hand: true })), physics.step(1 / 60));
  }
  get place() { return 1 + this.racers.filter((r) => r !== this.me && this.ahead(r, this.me)).length; }
  private ahead(a: Racer, b: Racer) { return a.done !== null || b.done !== null ? (a.done ?? Infinity) < (b.done ?? Infinity) : a.laps * 1e4 + a.at > b.laps * 1e4 + b.at; }

  step(seconds: number, want: Drive & { reset?: boolean }) {
    this.events = [];
    const waiting = this.count > 0;
    if (waiting) {
      const was = Math.ceil(this.count);
      this.count -= seconds;
      if (Math.ceil(this.count) !== was && was <= 4) this.events.push({ type: "count", left: Math.max(0, Math.ceil(this.count)) });
    } else (this.time += seconds, this.lapTime += seconds);
    const v = this.me.car.speed;
    for (const r of this.racers) {
      const d = r === this.me && !this.over ? { ...want } : this.drive(r);
      if (waiting) (d.gas = 0, d.steer = 0, d.hand = true);
      this.slide(r, d, seconds);
      r.car.ground = Math.abs(r.off) > this.track.plan.wide / 2 + 1.2 ? 0.35 : 1;
      r.car.step(seconds, { ...d, boost: r.boost > 0 ? 1 : 0 });
      this.follow(r, seconds, (r === this.me && want.reset) ?? false);
    }
    this.physics.step(seconds);
    const lost = v - this.me.car.speed;
    if (lost > 5) this.events.push({ type: "bump", hard: lost });
    if (!waiting && !this.over && Math.floor(this.lapTime * 10) * 4 >= this.trace.length) { const p = this.me.car.position; this.trace.push(p.x, p.y, p.z, this.me.car.heading); }
  }

  /** Sliding through a bend fills the boost; straightening out spends it. */
  private slide(r: Racer, d: Drive, seconds: number) {
    r.sliding = r.car.wheels > 1 && r.car.speed > 9 && Math.abs(r.car.slip) > 2.6;
    r.boost = Math.max(0, r.boost - seconds);
    if (r.sliding && d.hand) r.charge = Math.min(1, r.charge + seconds * (r.car.is.slide < 2 ? 0.95 : 0.7));
    else if (!d.hand && r.charge > 0) {
      if (r.charge > 0.3) (r.boost = 0.5 + r.charge * 1.1, r === this.me && this.events.push({ type: "boost" }));
      r.charge = 0;
    }
  }
  /** Counts laps, and puts back whoever is stuck, upside down or far away. */
  private follow(r: Racer, seconds: number, asked: boolean) {
    const n = this.track.line.length, p = r.car.position, f = this.track.find(p, r.at), was = r.at;
    (r.at = f.i, r.off = f.off);
    if (was > n * 0.8 && f.i < n * 0.2) this.lap(r);
    else if (was < n * 0.2 && f.i > n * 0.8) r.laps--; // backwards over the line
    const stuck = r.car.upright < 0.35 || f.far > 34 || p.y < this.track.line[f.i].y - 12 || (r !== this.me && this.count <= 0 && Math.abs(r.car.speed) < 1.5);
    r.lost = stuck ? r.lost + seconds : 0;
    if (asked || r.lost > 1.6) (r.car.place(this.track.at(f.i, THREE.MathUtils.clamp(f.off, -3, 3)), this.track.headingAt(f.i)), (r.lost = 0), r === this.me && this.events.push({ type: "reset" }));
  }
  private lap(r: Racer) {
    r.laps++;
    if (r === this.me && r.laps > 0 && !this.over) {
      const best = this.best === null || this.lapTime < this.best;
      if (best) (this.best = this.lapTime, this.bestTrace = this.trace);
      this.events.push({ type: "lap", time: this.lapTime, best });
    }
    if (r === this.me) (this.lapTime = 0, this.trace = []);
    if (r.laps >= this.track.plan.laps && r.done === null) {
      r.done = this.time;
      if (r === this.me) (this.over = true, this.events.push({ type: "done", place: this.place }));
    }
  }
  /** Drives along the line, slowing down in time for what's ahead and moving over for whoever is in front. */
  drive(r: Racer, brave: number = this.rival.brave * r.nerve): Drive {
    const { track } = this, { car } = r, n = track.line.length, v = Math.max(4, car.speed);
    let most = Infinity;
    for (let k = 0; k < 34; k++) {
      const bend = Math.abs(track.bend[(r.at + k) % n]);
      if (bend > 0.004) most = Math.min(most, Math.sqrt((brave * 13) ** 2 / (bend * 13) + 2 * 11 * brave * Math.max(0, k * 2 - 4)));
    }
    const lead = (r.laps - this.me.laps) * n + r.at - this.me.at;
    if (lead > 8 && !this.over) most = Math.min(most, car.is.top * (1 - this.rival.wait * Math.min(1, (lead - 8) / 24)));
    if (this.random() < 0.01) r.lane = (this.random() - 0.5) * track.plan.wide * 0.5;
    const front = this.racers.find((o) => { const gap = (o.at - r.at + n) % n; return o !== r && gap > 0 && gap < 6 && Math.abs(o.off - r.off) < 2.2; });
    if (front) r.lane = THREE.MathUtils.clamp(front.off + (front.off > 0 ? -3.4 : 3.4), -track.plan.wide * 0.36, track.plan.wide * 0.36);
    const look = Math.round(3 + v * 0.22), inside = THREE.MathUtils.clamp(track.bend[(r.at + look) % n] * 90, -1, 1) * track.plan.wide * 0.2;
    const goal = track.at(r.at + look, THREE.MathUtils.clamp(r.lane * 0.6 + inside, -track.plan.wide * 0.4, track.plan.wide * 0.4)), p = car.position;
    const turn = Math.atan2(-(goal.x - p.x), -(goal.z - p.z)) - car.heading;
    return { steer: THREE.MathUtils.clamp(-Math.atan2(Math.sin(turn), Math.cos(turn)) * 2.6, -1, 1), gas: v > most + 1.5 ? -1 : v > most ? 0 : 1 };
  }
}
