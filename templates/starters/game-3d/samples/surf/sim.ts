import * as THREE from "three";
import type { Physics } from "../engine/physics.ts";
import { Strafer } from "../engine/strafe.ts";
import { Course, type Level, LOOK } from "./course.ts";

/** The rules of a run, without a screen or a sound, so test/ can ride it. What happens is told through `events`. */
export interface Want { x: number; z: number; jump: boolean }
export type Event = { type: "stage"; number: number; time: number } | { type: "fell"; why: string } | { type: "back" } | { type: "gate"; speed: number } | { type: "jump" } | { type: "land"; hard: number } | { type: "done"; time: number; place: number } | { type: "late" };
/** How long a stone carries someone who stays on it, in seconds. */
const STAY = 0.8;
/** Between falling and standing at the start of the stage again. */
const AGAIN = 0.45;
/** What each difficulty changes: how wide things are, how many times `par` you have, and who you race. */
export const RULES = { easy: { wide: 1.3, time: 7, rivals: "casual" }, normal: { wide: 1, time: 4, rivals: "regular" }, hard: { wide: 0.92, time: 2.6, rivals: "expert" } } as const;
export const seeded = (s: number) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** Someone on the map, whoever steers them. */
export class Rider {
  readonly body: Strafer;
  readonly name: string;
  /** Where on the line, and which stage. */
  index = 0;
  stage = 0;
  falls = 0;
  done: number | null = null;
  /** Seconds until they stand again, or 0. */
  out = 0;
  why = "";
  /** The stone they last stood on, in this row. */
  stone = -1;
  private stood = 0;
  private course: Course;
  constructor(physics: Physics, course: Course, name: string) { (this.course = course, this.name = name, this.body = new Strafer(physics, course.rests[0].at)); }

  get section() { return this.course.sections[this.course.line[this.index].section]; }
  get heading() { return this.course.rests[this.stage].heading; }
  again() { const r = this.course.rests[this.stage]; (this.body.place(r.at), (this.index = r.index), (this.out = 0), (this.stood = 0), (this.stone = -1)); }

  /** Returns why they fell, if they did. */
  step(seconds: number, want: Want): string {
    const { body, course } = this, was = this.index;
    body.step(seconds, want);
    const feet = body.feet, i = (this.index = course.find(feet, was)), p = course.line[i], s = this.section;
    const gate = this.course.sections[this.course.line[was].section];
    if (gate.gate && gate !== s && i > was && body.speed < gate.gate) return `Too slow for the gate: ${Math.round(body.speed * 3.6)} of ${Math.round(gate.gate * 3.6)} km/h`;
    if (feet.y < p.at.y - Math.max(5, s.high * 0.5 + 3.5) || Math.hypot(feet.x - p.at.x, feet.z - p.at.z) > 26) return "Missed it";
    if (s.kind === "stones" && body.grounded) {
      const on = s.stones.findIndex((q) => Math.abs(q.x - feet.x) < s.size && Math.abs(q.z - feet.z) < s.size);
      (this.stood = on === this.stone ? this.stood + seconds : 0, (this.stone = Math.max(on, this.stone)));
      if (this.stood > STAY) return "Stones only carry you for a moment";
    }
    if (s.kind !== "stones") this.stone = -1;
    const next = course.rests[this.stage + 1];
    if (next && body.grounded && i >= next.index) (this.stage++, (this.index = Math.max(i, next.index)));
    return "";
  }
}

/** How someone rides: seconds to react, how long they stay with a decision, and how far off their aim and their line are. */
export interface Skill { late: number; beat: number; shake: number; stray: number }
export const SKILL = { casual: { late: 0.13, beat: 0.1, shake: 0.1, stray: 1.9 }, regular: { late: 0.1, beat: 0.07, shake: 0.09, stray: 1.6 }, expert: { late: 0.035, beat: 0.02, shake: 0.02, stray: 0.4 } } satisfies Record<string, Skill>;

/** With `swing` it's a strafe to that side of wherever it's going, which the hand follows by itself. */
type Plan = Want & { swing?: number };

/** Rides the map with the same keys and the same physics as a player. It's told nothing a player can't see: where the line goes next, and how fast it's moving. */
export class Pilot {
  private queue: Plan[] = [];
  private now: Plan = { x: 0, z: 0, jump: false };
  private hold = 0;
  private off = 0;
  private drift = 0;
  private swing = 1;
  private course: Course;
  private rider: Rider;
  private skill: Skill;
  private random: () => number;
  constructor(course: Course, rider: Rider, skill: Skill, random: () => number) { (this.course = course, this.rider = rider, this.skill = skill, this.random = random); }

  /** What its hands do in this step: what it saw a moment ago, a little off. */
  step(seconds: number): Want {
    const { late, beat, shake, stray } = this.skill, { random } = this;
    if (this.rider.out) { (this.queue.length = 0, this.hold = 0); return { x: 0, z: 0, jump: false }; }
    this.drift += ((random() - 0.5) * 2 * stray * 4 - this.drift) * seconds * 1.6;
    if ((this.hold -= seconds) <= 0) {
      (this.hold = beat * (0.6 + random() * 0.8), this.off = (random() - 0.5) * 2 * shake);
      const w = this.see(), c = Math.cos(this.off), s = Math.sin(this.off);
      this.now = { ...w, x: w.x * c - w.z * s, z: w.x * s + w.z * c };
    }
    this.queue.push(this.now);
    if (this.queue.length <= late / seconds) return { x: 0, z: 0, jump: false };
    const now = this.queue.shift()!, v = this.rider.body.velocity, k = (now.swing ?? 0) / (this.rider.body.speed || 1), c = Math.cos(this.off / 2), s = Math.sin(this.off / 2);
    return now.swing ? { x: (-v.z * c - v.x * s) * k, z: (v.x * c - v.z * s) * k, jump: now.jump } : now;
  }

  /** Where it will be by the time its hands have answered. */
  private ahead() { const { body } = this.rider; return body.grounded || body.surfing ? body.feet : body.feet.addScaledVector(body.velocity, this.skill.late); }

  /** And how fast, with the turns its hands are already making. */
  private going() {
    const v = this.rider.body.velocity.clone(), by = (this.queue.reduce((sum, q) => sum + (q.swing ?? 0), 0) * this.rider.body.is.cap) / (this.rider.body.speed || 1);
    return this.rider.body.grounded ? v : v.applyAxisAngle(UP, -by);
  }

  /** What would be right at this moment. */
  private see(): Plan {
    const { body, index, section: s } = this.rider, { line } = this.course, v = this.going(), speed = body.speed, feet = this.ahead();
    if (s.kind === "stones" || (s.kind === "rest" && index >= s.to - 1 && this.course.sections[line[index].section + 1]?.kind === "stones" && !body.grounded)) return this.hop();
    if (s.kind === "rest" && !body.grounded) return { x: 0, z: 0, jump: false };
    if (body.grounded) {
      const s = this.course.sections[line[index].section + (this.rider.section.kind === "fly" ? 1 : 0)] ?? this.rider.section;
      const p = line[Math.min(line.length - 1, index + 2)], end = line[s.to].at, d = new THREE.Vector3().subVectors(index >= s.to - 2 ? end : p.at, feet).setY(0), left = (end.x - feet.x) * p.way.x + (end.z - feet.z) * p.way.z;
      if (left < 2) d.copy(p.way);
      return { ...norm(d.x, d.z), jump: left < 0.8 + this.skill.late * speed && left > -2 && index < line.length - 3 };
    }
    const ahead = index + 2 + Math.round((speed * 0.3) / 2), q = line[Math.min(line.length - 1, ahead)];
    if (speed < 1) return { ...norm(q.at.x - feet.x, q.at.z - feet.z), jump: false };
    /** The way it wants to go, and so where it looks. */
    let look: { x: number; z: number };
    if (s.kind === "ramp" && body.surfing) {
      // Height on the ramp comes from how far out it is: look in to climb, away to sink.
      const p = line[Math.min(line.length - 1, index + 1)], out = { x: -p.way.z, z: p.way.x }, off = (feet.x - p.at.x) * out.x + (feet.z - p.at.z) * out.z - this.drift, back = THREE.MathUtils.clamp(-off * 2.6, -7, 7) / speed;
      const on = line[Math.min(line.length - 1, index + 1 + Math.round((speed * 0.12) / 2))].way;
      look = norm(on.x + out.x * back, on.z + out.z * back);
    } else look = norm(q.at.x - q.way.z * this.drift - feet.x, q.at.z + q.way.x * this.drift - feet.z); // where it should be a moment from now
    /** How much speed is missing to the right of there. */
    const need = v.x * look.z - v.z * look.x;
    if (body.surfing) return { x: look.z * s.side, z: -look.x * s.side, jump: false };
    return { x: 0, z: 0, swing: Math.abs(need) < 0.4 ? 0 : this.turn(need), jump: false };
  }

  /** How hard to turn so that it comes out right by the time it looks again. */
  private turn(need: number) { return THREE.MathUtils.clamp((need * 0.7) / (this.rider.body.is.cap * 60 * (this.skill.beat + 0.01)), -1, 1); }
  /** Left, then right: that's where speed comes from. Slow hands do it more gently. */
  private sway() { return (this.swing = -this.swing) * Math.min(1, 0.04 / this.skill.beat); }

  /** From stone to stone: as fast as the next one is far, which takes strafing from side to side. */
  private hop(): Plan {
    const { body, index, stone } = this.rider, v = this.going(), feet = this.ahead(), s = this.course.sections.find((x) => x.kind === "stones" && x.to >= index)!;
    const next = s.stones[stone + 1] ?? this.course.line[Math.min(this.course.line.length - 1, s.to + 3)].at;
    const g = LOOK.gravity, up = body.grounded ? Math.sqrt(2 * g * body.is.jump) : v.y - g * this.skill.late, time = Math.max(0.08, (up + Math.sqrt(Math.max(0, up * up + 2 * g * (feet.y - next.y)))) / g);
    const way = this.course.line[index].way, near = s.size * 0.2; // the nearer half of it will do
    const wx = (next.x - way.x * near + this.drift * 0.4 - feet.x) / time, wz = (next.z - way.z * near + this.drift * 0.4 - feet.z) / time, speed = body.speed, wish = Math.hypot(wx, wz), look = norm(wx, wz);
    if (body.grounded || speed < 1) return { ...look, jump: true };
    // Just before landing there's nothing left to put right, only speed to keep for the next one.
    if (time < 0.16 + this.skill.beat) return { x: 0, z: 0, swing: this.sway(), jump: true };
    // Too fast is put right with a light touch backwards, and only ever a little.
    if ((speed - wish) * time > s.size * 0.4) { const k = Math.min(0.1, ((speed - wish) * 0.6) / (body.is.push * (this.skill.late + this.skill.beat))) / speed; return { x: -v.x * k, z: -v.z * k, jump: true }; }
    const need = v.x * look.z - v.z * look.x;
    if (Math.abs(need) > 0.5) return { x: 0, z: 0, swing: (this.swing = Math.sign(need)) * Math.abs(this.turn(need)), jump: true };
    // Faster only comes from the side: a little to the left, a little to the right.
    return { x: 0, z: 0, swing: wish > speed + 0.3 ? this.sway() : 0, jump: true };
  }
}
const UP = new THREE.Vector3(0, 1, 0);
const norm = (x: number, z: number) => { const l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; };

/** A run on one map: you, and whoever rides along. Riders pass through each other, as they would on two servers. */
export class Run {
  readonly course: Course;
  readonly me: Rider;
  readonly rivals: { rider: Rider; pilot: Pilot }[];
  readonly limit: number;
  events: Event[] = [];
  time = 0;
  over = false;
  /** Every stage's time so far. */
  splits: number[] = [];
  /** Twenty times a second: x, y, z and heading, to ride against later. */
  trace: number[] = [];
  /** In practice nothing counts, and there's no limit. */
  readonly practice: boolean;
  private saved: { at: THREE.Vector3; velocity: THREE.Vector3; index: number; stage: number } | null = null;

  constructor(physics: Physics, level: Level, difficulty: keyof typeof RULES, { rivals = 3, practice = false, random = Math.random }: { rivals?: number; practice?: boolean; random?: () => number } = {}) {
    const rules = RULES[difficulty], course = (this.course = new Course(level, rules.wide));
    (this.practice = practice, this.limit = practice ? Infinity : level.par * rules.time);
    physics.world.gravity = { x: 0, y: -LOOK.gravity, z: 0 };
    physics.shape(new THREE.Mesh(course.ramps()));
    for (const b of course.boxes) physics.box(b.at, b.size, b.turn);
    physics.step(1 / 60); // nothing moves by itself here, so once is enough for the casts to see it all
    this.me = new Rider(physics, course, "You");
    this.rivals = ["Wren", "Otto", "Mika"].slice(0, practice ? 0 : rivals).map((name, i) => {
      const rider = new Rider(physics, course, name), k = 1 + (i - 1) * 0.3, s = SKILL[rules.rivals];
      return { rider, pilot: new Pilot(course, rider, { late: s.late * k, beat: s.beat * k, shake: s.shake * k, stray: s.stray * k }, random) };
    });
  }
  /** How many are ahead, and one. */
  get place() { return 1 + this.rivals.filter(({ rider: r }) => (r.done ?? Infinity) < (this.me.done ?? Infinity) || (r.done === null && this.me.done === null && r.index > this.me.index)).length; }

  step(seconds: number, want: Want & { save?: boolean; load?: boolean; restart?: boolean }) {
    this.events = [];
    if (this.over) return;
    this.time += seconds;
    const { me } = this, was = me.stage;
    if (this.practice && want.save && !me.out) this.saved = { at: me.body.feet, velocity: me.body.velocity.clone(), index: me.index, stage: me.stage };
    if (this.practice && want.load && this.saved) { const s = this.saved; (me.body.place(s.at, s.velocity), (me.index = s.index), (me.stage = s.stage), (me.out = 0), this.events.push({ type: "back" })); }
    else if (want.restart && !me.out) (me.again(), this.events.push({ type: "back" }));
    const gate = me.section.gate;
    this.ride(me, seconds, want);
    if (me.body.jumped) this.events.push({ type: "jump" });
    if (me.body.landed > 2) this.events.push({ type: "land", hard: me.body.landed });
    if (gate && !me.section.gate && !me.out) this.events.push({ type: "gate", speed: me.body.speed });
    if (me.stage > was) (this.splits.push(this.time), this.events.push({ type: "stage", number: me.stage, time: this.time }));
    for (const { rider, pilot } of this.rivals) if (rider.done === null) this.ride(rider, seconds, pilot.step(seconds));
    if (this.trace.length < 20 * 4 * 240 && Math.floor(this.time * 20) * 4 >= this.trace.length) this.trace.push(...me.body.feet.toArray(), Math.atan2(-me.body.velocity.x, -me.body.velocity.z));
    if (me.done !== null) ((this.over = true), this.events.push({ type: "done", time: me.done, place: this.place }));
    else if (this.time > this.limit) ((this.over = true), this.events.push({ type: "late" }));
  }
  private ride(r: Rider, seconds: number, want: Want) {
    if (r.out) {
      r.body.step(seconds, { x: 0, z: 0 });
      if ((r.out -= seconds) <= 0) (r.again(), r === this.me && this.events.push({ type: "back" }));
      return;
    }
    const why = r.step(seconds, want);
    if (why) (r.falls++, (r.out = AGAIN), (r.why = why), r === this.me && this.events.push({ type: "fell", why }));
    else if (r.stage === this.course.rests.length - 1 && r.done === null) r.done = this.time;
  }
}
