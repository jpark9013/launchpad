import * as THREE from "three";
import type { Physics } from "../engine/physics.ts";
import { Strafer } from "../engine/strafe.ts";
import { ARCH, Course, LEDGE, type Level, LOOK, type Section } from "./course.ts";

/** The rules of a run, without a screen or a sound, so test/ can ride it. What happens is told through `events`. */
export interface Want { x: number; z: number; jump: boolean; /** Which way they look, in radians round the up axis. Left out, along their path. */ yaw?: number }
export type Event = { type: "stage"; number: number; time: number } | { type: "fell"; why: string } | { type: "back" } | { type: "gate"; speed: number } | { type: "thrown" } | { type: "jump" } | { type: "land"; hard: number } | { type: "done"; time: number; place: number } | { type: "late" };
/** How long a stone carries someone who stays on it, in seconds. */
const STAY = 0.8;
/** Between falling and standing at the start of the stage again. */
const AGAIN = 0.45;
/** What each difficulty changes: how wide things are, how many times `par` you have, and who you race. */
export const RULES = { easy: { wide: 1.3, time: 7, rivals: "steady" }, normal: { wide: 1, time: 4, rivals: "quick" }, hard: { wide: 0.92, time: 2.6, rivals: "flying" } } as const;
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
  /** Which way they face, now and one step ago. It follows where they look, as fast as a body turns. */
  yaw = 0;
  yawWas = 0;
  /** Whether a pad just threw them. */
  thrown = false;
  private turning = 0;
  private stood = 0;
  private course: Course;
  private lane: number;
  /** `lane` is how far to the side they start, in metres, so that nobody stands inside anyone else. */
  constructor(physics: Physics, course: Course, name: string, lane = 0) { (this.course = course, this.name = name, this.lane = lane, this.body = new Strafer(physics, course.rests[0].at), this.again()); }

  get section() { return this.course.sections[this.course.line[this.index].section]; }
  get heading() { return this.course.rests[this.stage].heading; }
  again() {
    const r = this.course.rests[this.stage], aside = (this.lane * r.wide) / LOOK.restWide;
    (AT.copy(r.at), (AT.x += Math.cos(r.heading) * aside), (AT.z -= Math.sin(r.heading) * aside), this.body.place(AT));
    (this.index = r.index, this.out = 0, this.stood = 0, this.stone = -1, this.yaw = this.yawWas = r.heading, this.turning = 0);
  }

  /** Returns why they fell, if they did. */
  step(seconds: number, want: Want): string {
    const { body, course } = this, was = this.index;
    body.step(seconds, want);
    this.face(seconds, want.yaw ?? (body.speed > 0.5 ? Math.atan2(-body.velocity.x, -body.velocity.z) : this.yaw));
    this.thrown = false;
    const { feet } = body, i = (this.index = Math.max(course.find(feet, was), course.rests[this.stage].index)), p = course.line[i], s = this.section;
    const gate = course.sections[course.line[was].section];
    if (gate.gate && gate !== s && i > was && body.speed < gate.gate) return `Too slow for the gate: ${Math.round(body.speed * 3.6)} of ${Math.round(gate.gate * 3.6)} km/h`;
    const r = course.rests[this.stage], high = r.push && i < r.met ? Math.min(p.at.y, r.at.y) : p.at.y; // a ledge can lie far below the path that flies past it
    if (feet.y < high - Math.max(9, s.high * 0.5 + 3.5) || Math.hypot(feet.x - p.at.x, feet.z - p.at.z) > 26) return "Missed it";
    if (s.kind === "stones" && body.grounded) {
      let on = s.stones.length - 1;
      while (on >= 0 && (Math.abs(s.stones[on].x - feet.x) >= s.size || Math.abs(s.stones[on].z - feet.z) >= s.size)) on--;
      (this.stood = on >= 0 && on === this.stone ? this.stood + seconds : 0, (this.stone = Math.max(on, this.stone)));
      if (this.stood > STAY) return "Stones only carry you for a moment";
    }
    if (s.kind !== "stones") this.stone = -1;
    if (r.push && body.grounded && Math.abs(feet.y - r.at.y) < 0.3 && (feet.x - r.at.x) * r.way.x + (feet.z - r.at.z) * r.way.z > r.long - 1 - LEDGE.pad) (body.velocity.copy(r.push), (this.thrown = true));
    const next = course.rests[this.stage + 1];
    // A platform counts once it's stood on, an arch once it's flown through.
    if (next && i >= next.index && (next.push ? Math.abs(feet.y - p.at.y) < ARCH.high - 1 && Math.hypot(feet.x - p.at.x, feet.z - p.at.z) < ARCH.half : body.grounded)) (this.stage++, (this.index = Math.max(i, next.index)));
    return "";
  }
  /** At the finish they let go, and friction stops them. */
  rest(seconds: number) { if (this.body.velocity.lengthSq() > 1e-4 || !this.body.at.equals(this.body.was)) (this.body.step(seconds, STILL), this.face(seconds, this.yaw)); }
  private face(seconds: number, to: number) {
    const off = Math.atan2(Math.sin(to - this.yaw), Math.cos(to - this.yaw));
    (this.yawWas = this.yaw, this.turning += (off * 190 - this.turning * 25) * seconds, this.yaw += this.turning * seconds);
  }
}
const AT = new THREE.Vector3(), STILL = { x: 0, z: 0 };

/** How someone rides: seconds to react, how long they stay with a decision, and how far off their aim and their line are. */
export interface Skill {
  late: number; beat: number; shake: number; stray: number;
  /** Seconds they stand before they go, which part of a clean run's speed is enough for them, and seconds they strafe to one side before the other. */
  wait?: number; pace?: number; weave?: number;
}
/** The hands that test/ tries every map with. They're made to fail where a player of that skill would, so never race against them: a rival that keeps falling is no rival. */
export const SKILL = { casual: { late: 0.13, beat: 0.1, shake: 0.1, stray: 1.9 }, regular: { late: 0.1, beat: 0.07, shake: 0.09, stray: 1.6 }, expert: { late: 0.035, beat: 0.02, shake: 0.02, stray: 0.4 } } satisfies Record<string, Skill>;
/** Who you race. They all know the map and ride it clean. What sets them apart is when they leave, how much speed they ask for, and how tidy their line is. */
export const RIVALS = {
  steady: { late: 0.03, beat: 0.02, shake: 0.015, stray: 0.4, wait: 0.2, pace: 0.92, weave: 0.14 },
  quick: { late: 0.03, beat: 0.018, shake: 0.015, stray: 0.3, wait: 0.1, pace: 0.96, weave: 0.12 },
  flying: { late: 0.025, beat: 0.017, shake: 0.01, stray: 0.2, wait: 0.05, pace: 1, weave: 0.1 },
} satisfies Record<(typeof RULES)[keyof typeof RULES]["rivals"], Skill>;

/** With `swing` it's a strafe to that side of wherever it's going, which the hand follows by itself. */
interface Plan extends Want { swing: number; yaw: number }
const plan = (): Plan => ({ x: 0, z: 0, jump: false, swing: 0, yaw: 0 });
/** More steps than anyone's reaction takes. */
const MOST = 32;

/**
 * Rides the map with the same keys and the same physics as a player. It's told nothing a player can't see: where the line goes next, and how fast it's moving.
 * Everything it works with is made once, because a few of these think on every step.
 */
export class Pilot {
  /** What its hands still have to do, oldest first, going round. */
  private queue = Array.from({ length: MOST }, plan);
  private first = 0;
  private waiting = 0;
  private now = plan();
  private hands = plan();
  private hold = 0;
  private off = 0;
  private drift = 0;
  private swing = 1;
  private swung = 0;
  private stood = 0;
  /** Seconds since it last touched a ramp. */
  private flown = 1;
  /** Where its feet will be by the time its hands have answered, and how fast, with the turns they're already making. */
  private at = new THREE.Vector3();
  private v = new THREE.Vector3();
  private course: Course;
  private rider: Rider;
  private skill: Skill;
  private random: () => number;
  constructor(course: Course, rider: Rider, skill: Skill, random: () => number) { (this.course = course, this.rider = rider, this.skill = skill, this.random = random); }

  /** What its hands do in this step: what it saw a moment ago, a little off. */
  step(seconds: number): Want {
    const { late, beat, shake, stray, wait = 0 } = this.skill, { random, rider, now, hands } = this, { body } = rider;
    (hands.x = hands.z = 0, hands.jump = false, hands.yaw = rider.yaw);
    if (rider.out) { (this.waiting = 0, this.hold = 0); return hands; }
    if (rider.stage === 0 && (this.stood += seconds) < wait) return hands;
    this.drift += ((random() - 0.5) * 2 * stray * 4 - this.drift) * seconds * 1.6;
    (this.swung += seconds, this.flown = body.surfing ? 0 : this.flown + seconds);
    if ((this.hold -= seconds) <= 0) {
      (this.hold = beat * (0.6 + random() * 0.8), this.off = (random() - 0.5) * 2 * shake);
      this.look();
      (now.x = now.z = now.swing = 0, now.jump = false, this.see());
      const { x, z } = now, c = Math.cos(this.off), s = Math.sin(this.off);
      (now.x = x * c - z * s, now.z = x * s + z * c);
    }
    Object.assign(this.queue[(this.first + this.waiting++) % MOST], now);
    if (this.waiting <= late / seconds) return hands;
    const next = this.queue[this.first], { velocity: v } = body;
    (this.first = (this.first + 1) % MOST, this.waiting--);
    (hands.jump = next.jump, hands.yaw = next.yaw);
    if (!next.swing) return (hands.x = next.x, hands.z = next.z, hands);
    const k = next.swing / (body.speed || 1), c = Math.cos(this.off / 2), s = Math.sin(this.off / 2);
    return (hands.x = (-v.z * c - v.x * s) * k, hands.z = (v.x * c - v.z * s) * k, hands);
  }

  private look() {
    const { body } = this.rider, { at, v } = this;
    (at.copy(body.feet), v.copy(body.velocity));
    if (!body.grounded && !body.surfing) at.addScaledVector(v, this.skill.late);
    if (body.grounded) return;
    let by = 0;
    for (let i = 0; i < this.waiting; i++) by += this.queue[(this.first + i) % MOST].swing;
    v.applyAxisAngle(UP, (-by * body.is.cap) / (body.speed || 1));
  }
  /** Holds toward x and z, as far as the stick goes. */
  private toward(x: number, z: number, jump = false) { const l = Math.hypot(x, z) || 1; (this.now.x = x / l, this.now.z = z / l, this.now.jump = jump, this.now.yaw = Math.atan2(-x, -z)); }
  /** Strafes to a side, right positive, looking that way a little ahead of the path. */
  private strafe(swing: number, jump = false) { (this.now.swing = swing, this.now.jump = jump, this.now.yaw = Math.atan2(-this.v.x, -this.v.z) - Math.sign(swing) * Math.min(0.3, 0.1 + Math.abs(swing) * 0.2)); }

  /** What would be right at this moment. */
  private see() {
    const { rider, at, v, course: { line, sections, rests } } = this, { body, index, section: s } = rider, { speed } = body, n = line[index].section, last = line.length - 1;
    const row = s.kind === "stones" ? s : s.kind === "rest" && sections[n + 1]?.kind === "stones" ? sections[n + 1] : null;
    const r = rests[rider.stage];
    if (body.grounded && r.push && Math.abs(at.y - r.at.y) < 0.3) { const far = r.long - 1; return this.toward(r.at.x + r.way.x * far - at.x, r.at.z + r.way.z * far - at.z); } // on a ledge the pad does the rest
    if (row) return this.hop(row, s.kind === "rest" ? s : null);
    if (s.kind === "rest" && !body.grounded) return void (this.now.yaw = Math.atan2(-v.x, -v.z));
    if (body.grounded) {
      const p = line[Math.min(last, index + 2)], end = line[(sections[n + (s.kind === "fly" ? 1 : 0)] ?? s).to].at, left = (end.x - at.x) * p.way.x + (end.z - at.z) * p.way.z, to = index >= s.to - 2 ? end : p.at;
      return this.toward(left < 2 ? p.way.x : to.x - at.x, left < 2 ? p.way.z : to.z - at.z, left < 0.8 + this.skill.late * speed && left > -2 && index < last - 2);
    }
    const q = line[Math.min(last, index + 2 + Math.round((speed * 0.3) / 2))];
    if (speed < 1) return this.toward(q.at.x - at.x, q.at.z - at.z);
    /** The way it wants to go, and so where it looks. */
    let x = q.at.x - q.way.z * this.drift - at.x, z = q.at.z + q.way.x * this.drift - at.z; // where it should be a moment from now
    const on = body.surfing || (s.kind === "ramp" && this.flown < 0.12); // a bump isn't the end of the ramp
    if (s.kind === "ramp" && on) {
      // Height on the ramp comes from how far out it is: look in to climb, away to sink.
      const p = line[Math.min(last, index + 1)], { way } = line[Math.min(last, index + 1 + Math.round((speed * 0.12) / 2))], most = Math.min(7, speed * 0.25, 1 + (((s.to - index) * 2) / speed) * 12); // no climbing to a standstill, or off the end
      const off = (at.x - p.at.x) * -p.way.z + (at.z - p.at.z) * p.way.x - this.drift, back = (-s.side * THREE.MathUtils.clamp(off * s.side * 2.6, -11, most)) / speed;
      (x = way.x - way.z * back, z = way.z + way.x * back);
    }
    const l = Math.hypot(x, z) || 1;
    (x /= l, z /= l);
    if (on) return (this.toward(-z * -s.side, x * -s.side), void (this.now.yaw = Math.atan2(-x, -z)));
    /** How much speed is missing to the right of there. */
    const need = v.x * z - v.z * x;
    if (Math.abs(need) > 0.4) return this.strafe(this.turn(need));
    // Much too fast lands too far along, so the back key takes a little of it.
    const over = speed - line[index].pace * (this.skill.pace ?? 1.04);
    if (over > 0 && speed > 12 && s.kind === "fly") { const k = Math.min(0.15, (over * 0.3) / (body.is.push * (this.skill.late + this.skill.beat))) / speed; (this.now.x = -v.x * k, this.now.z = -v.z * k); }
    this.now.yaw = Math.atan2(-x, -z);
  }

  /** How hard to turn so that it comes out right by the time it looks again. */
  private turn(need: number) { return THREE.MathUtils.clamp((need * 0.7) / (this.rider.body.is.cap * 60 * (this.skill.beat + 0.01)), -1, 1); }
  /** Left, then right: that's where speed comes from. Slow hands do it more gently. */
  private sway() {
    if (this.swung >= (this.skill.weave ?? 0)) (this.swing = -Math.sign(this.swing), this.swung = 0);
    return this.swing * Math.min(1, 0.04 / this.skill.beat);
  }

  /** From stone to stone, and across the platforms between them: as fast as the next one is far, which takes strafing from side to side. */
  private hop(row: Section, flat: Section | null) {
    const { at, v, drift, skill, course: { line, rests } } = this, { body, index, stone, stage } = this.rider, { speed } = body;
    const next = row.stones[(flat ? -1 : stone) + 1] ?? line[Math.min(line.length - 1, row.to + 3)].at, { way } = line[index], near = row.size * 0.2; // the nearer half of it will do
    const x = next.x - way.x * near + drift * 0.4 - at.x, z = next.z - way.z * near + drift * 0.4 - at.z, far = Math.hypot(x, z) || 1;
    const g = LOOK.gravity, jump = Math.sqrt(2 * g * body.is.jump), whole = (2 * jump) / g, up = body.grounded ? jump : v.y - g * skill.late;
    const until = (y: number) => Math.max(0.08, (up + Math.sqrt(Math.max(0, up * up + 2 * g * (at.y - y)))) / g);
    let time = until(next.y), wish = far / time, again = true;
    if (flat) {
      if (speed < body.is.run * 0.9) return this.toward(x, z); // a few steps first
      const edge = line[flat.to].at, gap = Math.hypot(next.x - edge.x, next.z - edge.z), long = speed * whole * 1.03, land = until(rests[stage].at.y), left = far - speed * land;
      /** Whether a hop from this far before the stone comes down on the platform or on the stone, and not in between. Otherwise a few more steps are better. */
      const fits = (from: number) => long < from - gap - 0.2 || (long - from > row.size * -0.1 && long - from < row.size * 0.45);
      if (body.grounded) { if (!fits(far)) return this.toward(x, z); }
      else if (left > gap + 0.2) (time = land, wish = line[row.from].speed + 0.4, again = fits(left));
    }
    if (body.grounded || speed < 1) return this.toward(x, z, true);
    // Just before landing there's nothing left to put right, only speed to keep for the next one.
    if (time < 0.16 + skill.beat) return this.strafe(this.sway(), again);
    // Too fast is put right with a light touch backwards, and only ever a little.
    if ((speed - wish) * time > row.size * 0.4) { const k = Math.min(0.1, ((speed - wish) * 0.6) / (body.is.push * (skill.late + skill.beat))) / speed; return void (this.now.x = -v.x * k, this.now.z = -v.z * k, this.now.jump = again, this.now.yaw = Math.atan2(-v.x, -v.z)); }
    const need = (v.x * z - v.z * x) / far;
    if (Math.abs(need) > 0.5) return ((this.swing = Math.sign(need)), this.strafe(this.turn(need), again));
    // Faster only comes from the side: a little to the left, a little to the right.
    if (wish > speed + 0.3) return this.strafe(this.sway(), again);
    (this.now.jump = again, this.now.yaw = Math.atan2(-x, -z));
  }
}
const UP = new THREE.Vector3(0, 1, 0);

/** Metres to the side of you that each rival starts. */
const LANES = [-1.5, 1.5, -3];
/** Seconds that each leaves after the one before. It keeps them from hopping through each other, as the slower ones leave later. */
const GAP = 0.3;
/** A run on one map: you, and whoever rides along. Riders pass through each other, as they would on two servers. */
export class Run {
  readonly course: Course;
  readonly me: Rider;
  readonly rivals: { rider: Rider; pilot: Pilot }[];
  readonly limit: number;
  readonly events: Event[] = [];
  time = 0;
  over = false;
  /** Every stage's time so far. */
  splits: number[] = [];
  /** Twenty times a second, to ride against later: x, y, z, heading, and 0 on the ground, 1 in the air or on a ramp 2 and which way its face looks, in radians. */
  trace: number[] = [];
  /** In practice nothing counts, and there's no limit. */
  readonly practice: boolean;
  private saved: { at: THREE.Vector3; velocity: THREE.Vector3; index: number; stage: number } | null = null;

  constructor(physics: Physics, level: Level, difficulty: keyof typeof RULES, { rivals = 3, practice = false, random = Math.random }: { rivals?: number; practice?: boolean; random?: () => number } = {}) {
    const rules = RULES[difficulty], course = (this.course = new Course(level, rules.wide));
    (this.practice = practice, this.limit = practice ? Infinity : level.par * rules.time * (level.tier === "extreme" ? 0.67 : 1)); // the last one leaves no time for many tries
    physics.world.gravity = { x: 0, y: -LOOK.gravity, z: 0 };
    physics.shape(new THREE.Mesh(course.ramps()));
    for (const b of course.boxes) physics.box(b.at, b.size, b.turn);
    physics.step(1 / 60); // nothing moves by itself here, so once is enough for the casts to see it all
    this.me = new Rider(physics, course, "You");
    this.rivals = ["Wren", "Otto", "Mika"].slice(0, practice ? 0 : rivals).map((name, i) => {
      const rider = new Rider(physics, course, name, LANES[i]), s: Required<Skill> = RIVALS[rules.rivals];
      return { rider, pilot: new Pilot(course, rider, { ...s, wait: s.wait + i * GAP, pace: s.pace * (1 - i * 0.02), stray: s.stray * (1 + i * 0.25) }, random) };
    });
  }
  /** How many are ahead, and one. */
  get place() { return 1 + this.rivals.filter(({ rider: r }) => (r.done ?? Infinity) < (this.me.done ?? Infinity) || (r.done === null && this.me.done === null && r.index > this.me.index)).length; }

  step(seconds: number, want: Want & { save?: boolean; load?: boolean; restart?: boolean }) {
    this.events.length = 0;
    if (this.over) return;
    this.time += seconds;
    const { me } = this, was = me.stage;
    if (this.practice && want.save && !me.out) this.saved = { at: me.body.feet.clone(), velocity: me.body.velocity.clone(), index: me.index, stage: me.stage };
    if (this.practice && want.load && this.saved) { const s = this.saved; (me.body.place(s.at, s.velocity), (me.index = s.index), (me.stage = s.stage), (me.out = 0), this.events.push({ type: "back" })); }
    else if (want.restart && !me.out) (me.again(), this.events.push({ type: "back" }));
    const gate = me.section.gate;
    this.ride(me, seconds, want);
    if (me.thrown) this.events.push({ type: "thrown" });
    if (me.body.jumped) this.events.push({ type: "jump" });
    if (me.body.landed > 2) this.events.push({ type: "land", hard: me.body.landed });
    if (gate && !me.section.gate && !me.out) this.events.push({ type: "gate", speed: me.body.speed });
    if (me.stage > was) (this.splits.push(this.time), this.events.push({ type: "stage", number: me.stage, time: this.time }));
    for (const { rider, pilot } of this.rivals) if (rider.done === null) this.ride(rider, seconds, pilot.step(seconds)); else rider.rest(seconds);
    if (this.trace.length < 20 * 5 * 240 && Math.floor(this.time * 20) * 5 >= this.trace.length) {
      const { feet, face, surfing, grounded } = me.body;
      this.trace.push(feet.x, feet.y, feet.z, me.yaw, surfing ? 2 + ((Math.atan2(face.x, face.z) + Math.PI * 2) % (Math.PI * 2)) : grounded ? 0 : 1);
    }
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
