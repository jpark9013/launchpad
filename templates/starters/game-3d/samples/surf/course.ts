import * as THREE from "three";
import { type Strafe, STRAFE } from "../engine/strafe.ts";

/**
 * A map is a list of beats. Nobody types in coordinates: every ramp is put where a rider who keeps their speed arrives,
 * pitched the way they're falling, so a map that reads well also rides well. test/difficulty.mjs then rides it for real.
 */
export type Beat =
  /** A ramp to slide along. `turn` in degrees, left positive. `side` is which side of the ridge you ride: -1 left, 1 right. At 40 m/s a bend may turn half a degree each metre away from the ridge, or the face drops away from under the rider, and two thirds toward it, or they're pressed over the top. `leave` is how many degrees it points up at its end. */
  | { do: "ramp"; long: number; side: -1 | 1; turn?: number; leave?: number; wide?: number; steep?: number; /** Slower than this many metres a second at its end, and you're sent back. */ gate?: number }
  /**
   * Seconds in the air, and how many metres to the side the next thing is. A ramp always lies so that you fly against its face, never over its ridge.
   * With `check` it goes straight through an arch, and a stage begins there. Nobody stops for it. Whoever falls later stands on a ledge beside the path, and the pad at its edge throws them onto the same ramp as fast as a clean run arrives: from a stand they'd miss every flight after it.
   */
  | { do: "fly"; time: number; shift?: number; check?: boolean }
  /** Stones to hop along. `pace` is the speed in metres a second that the last gap asks for, `from` what the first one does, and `turn` bends the row. */
  | { do: "stones"; count: number; pace: number; from?: number; size: number; turn?: number }
  /** A platform. Falls after it begin again here. Only the start and the finish are for standing: between rows of stones it's crossed hopping, and between ramps nothing should be. */
  | { do: "rest"; long?: number };
export interface Level { id: string; name: string; about: string; tier: "easy" | "normal" | "hard" | "extreme"; light: "day" | "morning" | "sunset" | "overcast" | "night"; paint: [face: number, edge: number, stand: number]; /** Seconds a very good run takes. */ par: number; beats: Beat[] }

export interface Point { /** Where the feet of a rider on the ideal line are. */ at: THREE.Vector3; /** Level, one long. */ way: THREE.Vector3; section: number; /** The speed it was laid out for, and how much of it is over the ground. */ speed: number; pace: number }
export interface Section { kind: Beat["do"]; from: number; to: number; side: number; wide: number; high: number; gate: number; /** Along the top, for ramps. */ ridge: THREE.Vector3[]; /** Centres of their tops. */ stones: THREE.Vector3[]; size: number; heading: number }
export interface Box { at: THREE.Vector3; size: THREE.Vector3; turn: number; kind: "rest" | "stone" | "ledge" | "pier" | "gate" | "arch" }
/** Where a stage begins. */
export interface Rest { at: THREE.Vector3; /** Its point on the line. */ index: number; /** Which way to face there. */ heading: number; /** Which way it lies, level and one long. */ way: THREE.Vector3; long: number; wide: number; /** What the pad at its front edge throws you at, when it's a ledge. Such a stage is flown into. */ push: THREE.Vector3 | null; /** The point of the line where the ramp is met. */ met: number }

const GRAVITY = 20.3, RAD = Math.PI / 180, STEP = 2;
const UP = new THREE.Vector3(0, 1, 0);
/** How far down the face the line runs, from the ridge at 0 to the lower edge at 1. */
const RIDE = 0.48;
/** The part of a drop that ends up as speed, and the part of speed a landing leaves. Measured on good riders; steering costs the rest. */
const KEPT = 0.65, LANDED = 0.88;
/** Ramps lie lower than where a clean run arrives by what this many seconds of it are, so that whoever is slower still lands on top instead of flying into the front. */
const LOW = 0.07;
/** Flights are laid out for someone this much slower than planned. Whoever is faster lands further along. */
const SLOWER = 0.92;
/** The ledge beside an arch: how far to the side of the path its middle is, its size, and how long the pad at its front is. The throw takes up to this many seconds and begins this fast upwards. */
export const LEDGE = { aside: 3.8, long: 5, wide: 3.2, pad: 2, time: 0.75, up: 3 };
/** What a stage's arch leaves open: metres to each post, and above the path. */
export const ARCH = { half: 7, high: 8 };
const ease = (t: number) => t * t * (3 - 2 * t);
export const LOOK = { gravity: GRAVITY, restWide: 9, restThick: 1.2, stoneThick: 0.7 };

export class Course {
  readonly line: Point[] = [];
  readonly sections: Section[] = [];
  readonly boxes: Box[] = [];
  readonly rests: Rest[] = [];
  /** The sea lies this low. */
  floor = 0;
  readonly level: Level;

  /** `generous` makes everything that has to be hit wider. */
  constructor(level: Level, generous = 1, is: Strafe = STRAFE) {
    this.level = level;
    const at = new THREE.Vector3(), way = new THREE.Vector3(0, 0, -1), right = new THREE.Vector3(1, 0, 0), hop = Math.sqrt(2 * GRAVITY * is.jump), long = (2 * hop) / GRAVITY;
    let heading = 0, pitch = 0, speed = is.run, falls = 0;
    const face = (h: number) => (heading = h, way.set(-Math.sin(h), 0, -Math.cos(h)), right.set(Math.cos(h), 0, -Math.sin(h)));
    const mark = () => this.line.push({ at: at.clone(), way: way.clone(), section: this.sections.length - 1, speed, pace: speed * Math.cos(pitch) });
    const begin = (kind: Beat["do"], more: Partial<Section> = {}) => { const s: Section = { kind, from: this.line.length, to: this.line.length, side: 0, wide: 0, high: 0, gate: 0, ridge: [], stones: [], size: 0, heading, ...more }; this.sections.push(s); return s; };
    const fly = (time: number, shift: number) => {
      const fast = speed * Math.cos(pitch), level = fast * SLOWER, up = speed * Math.sin(pitch), from = at.clone(), n = Math.max(2, Math.ceil((level * time) / STEP));
      for (let i = 1; i <= n; i++) {
        const t = (i / n) * time;
        at.copy(from).addScaledVector(way, level * t).addScaledVector(right, shift * ease(i / n)).setY(from.y + up * t - (GRAVITY * t * t) / 2);
        (mark(), (this.line.at(-1)!.pace = fast));
      }
      const down = up - GRAVITY * time;
      (pitch = Math.atan2(down, level), speed = Math.hypot(fast, down));
    };
    const jump = () => (pitch = Math.atan2(hop, is.run), speed = Math.hypot(hop, is.run));

    for (const [n, b] of level.beats.entries()) {
      if (b.do === "rest") {
        const first = !this.rests.length, before = first ? 2 : speed * 0.3, size = Math.max(b.long ?? 26, first ? 0 : speed * 1.5), s = begin("rest");
        // A little low and early, so that arriving slower than planned still ends on it.
        if (!first) at.y -= 1.5;
        const middle = at.clone().addScaledVector(way, size / 2 - before);
        this.boxes.push({ at: middle.clone().setY(at.y - LOOK.restThick / 2), size: new THREE.Vector3(LOOK.restWide, LOOK.restThick, size), turn: heading, kind: "rest" });
        speed = is.run;
        this.rests.push({ at: at.clone().addScaledVector(way, first ? 1 : 2), index: this.line.length, heading, way: way.clone(), long: size, wide: LOOK.restWide, push: null, met: this.line.length });
        for (let d = 0; d < size - before - 1; d += STEP) (mark(), at.addScaledVector(way, STEP));
        at.copy(middle).addScaledVector(way, size / 2 - 0.4);
        (mark(), jump(), (s.to = this.line.length - 1));
      } else if (b.do === "fly") {
        const s = begin("fly"), next = level.beats[n + 1], shift = b.check ? 0 : (b.shift ?? 0);
        (fly(b.time, next?.do === "ramp" ? -next.side * Math.abs(shift) : shift), (s.to = this.line.length - 1));
        if (b.check && next?.do === "ramp") {
          // It lies on the side that the face looks to, so the throw goes against it too.
          const { aside } = LEDGE, time = this.sections.at(-2)?.kind === "ramp" ? Math.min(LEDGE.time, b.time - 0.35) : LEDGE.time, level = speed * Math.cos(pitch), far = level * time, up = (GRAVITY * time * time) / 2 - LEDGE.up * time;
          const beside = (back: number, side: number, high: number) => at.clone().addScaledVector(way, -back).addScaledVector(right, next.side * side).setY(at.y + high), edge = far - LEDGE.pad / 2;
          this.boxes.push({ at: beside(edge + LEDGE.long / 2, aside, up - LOOK.restThick / 2), size: new THREE.Vector3(LEDGE.wide, LOOK.restThick, LEDGE.long), turn: heading, kind: "ledge" });
          falls = GRAVITY * time - LEDGE.up;
          let index = s.to;
          while (index > s.from && this.line[index].at.distanceTo(at) < edge + LEDGE.long) index--;
          const push = way.clone().multiplyScalar(level).addScaledVector(right, (-next.side * aside) / time).setY(LEDGE.up);
          this.rests.push({ at: beside(edge + LEDGE.long - 1, aside, up), index, heading: Math.atan2(-push.x, -push.z), way: way.clone(), long: LEDGE.long, wide: LEDGE.wide, push, met: s.to });
        }
      } else if (b.do === "stones") {
        // Every hop takes as long, so the gaps grow with the speed.
        const s = begin("stones", { size: b.size * generous });
        let pace = b.from ?? is.run;
        for (let i = 0; i <= b.count; i++) {
          pace = THREE.MathUtils.lerp(b.from ?? is.run, b.pace, Math.min(1, i / Math.max(1, b.count - 1)));
          const from = at.clone(), gap = pace * long * 0.96, n = Math.ceil(gap / STEP);
          for (let k = 1; k <= n; k++) { const t = (k / n) * long; (at.copy(from).addScaledVector(way, (gap * k) / n).setY(from.y + hop * t - (GRAVITY * t * t) / 2), (speed = pace), mark()); }
          at.y = from.y;
          if (i === b.count) break; // the last hop leads off the row
          s.stones.push(at.clone());
          this.boxes.push({ at: at.clone().setY(at.y - LOOK.stoneThick / 2), size: new THREE.Vector3(s.size, LOOK.stoneThick, s.size), turn: heading, kind: "stone" });
          face(heading + ((b.turn ?? 0) * RAD) / b.count);
        }
        (speed = Math.hypot(pace, hop), pitch = Math.atan2(-hop, pace), (s.to = this.line.length - 1));
      } else {
        const edge = this.sections.at(-2)?.kind === "rest" ? this.line[this.sections.at(-2)!.to].at : null;
        const wide = (b.wide ?? 7) * generous, steep = Math.tan((b.steep ?? 53) * RAD), side = b.side, leave = (b.leave ?? -4) * RAD, enter = Math.max(-36 * RAD, Math.min(leave, pitch * 0.88));
        const s = begin("ramp", { side, wide, high: wide * steep, gate: b.gate ?? 0 }), sunk = is.radius * (Math.hypot(1, steep) - 1);
        speed *= Math.cos(pitch - enter) * LANDED;
        const put = (p: THREE.Vector3) => s.ridge.push(p.clone().addScaledVector(right, -side * RIDE * wide).setY(p.y - sunk + RIDE * wide * steep));
        // It begins a little early, for whoever is slower than planned, and after a platform right under its edge, for whoever only walks off. It never bulges there, or a landing would glance off.
        const { push, met } = this.rests.at(-1)!, early = edge ? Math.hypot(at.x - edge.x, at.z - edge.z) - 0.7 : Math.min(8, speed * 0.28);
        let over = edge ? edge.y - 0.4 : this.line[this.line.length - 1 - Math.round(early / STEP)].at.y;
        if (push && met === s.from - 1) { const t = early / Math.hypot(push.x, push.z); over = Math.min(over, this.rests.at(-1)!.at.y, at.y + falls * t - (GRAVITY * t * t) / 2); } // whoever is thrown from the ledge comes in flatter
        if (!edge) at.y -= speed * LOW * generous ** 3;
        put(at.clone().addScaledVector(way, -early).setY(Math.min(at.y - early * Math.tan(enter), over - 1.2)));
        const n = Math.ceil(b.long / STEP), by = b.long / n;
        for (let i = 0; i <= n; i++) {
          (put(at), mark());
          if (i === n) break;
          pitch = THREE.MathUtils.lerp(enter, leave, ease((i + 0.5) / n));
          face(heading + ((b.turn ?? 0) * RAD) / n);
          at.addScaledVector(way, by * Math.cos(pitch)).setY(at.y + by * Math.sin(pitch));
          speed = Math.sqrt(Math.max(9, speed * speed - 2 * GRAVITY * by * Math.sin(pitch) * KEPT));
        }
        s.to = this.line.length - 1;
      }
    }
    this.floor = Math.floor(Math.min(...this.line.map((p) => p.at.y))) - 34;
    this.piers();
  }

  /** Which way the line runs at a point, in radians round the up axis. 0 looks along -z. */
  heading(i: number) { const { way } = this.line[i]; return Math.atan2(-way.x, -way.z); }

  /** What holds it all up, every so often, from the sea to the underside. And the gates, on posts that stand in the sea too. */
  private piers() {
    for (const s of this.sections) if (s.gate) {
      const top = s.ridge.at(-1)!, turn = this.heading(s.to), out = new THREE.Vector3(Math.cos(turn), 0, -Math.sin(turn)), high = top.y + 7;
      for (const side of [-1, 1]) this.boxes.push({ at: top.clone().addScaledVector(out, side * (s.wide + 1)).setY((high + this.floor - 4) / 2), size: new THREE.Vector3(0.7, high - this.floor + 4, 0.7), turn, kind: "gate" });
      this.boxes.push({ at: top.clone().setY(high - 0.6), size: new THREE.Vector3(s.wide * 2 + 1.3, 1.2, 0.5), turn, kind: "gate" });
    }
    for (const r of this.rests) if (r.push) {
      const p = this.line[r.index].at, turn = this.heading(r.index), out = new THREE.Vector3(Math.cos(turn), 0, -Math.sin(turn)), high = p.y + ARCH.high;
      for (const side of [-1, 1]) this.boxes.push({ at: p.clone().addScaledVector(out, side * ARCH.half).setY((high + this.floor - 4) / 2), size: new THREE.Vector3(0.6, high - this.floor + 4, 0.6), turn, kind: "arch" });
      this.boxes.push({ at: p.clone().setY(high), size: new THREE.Vector3(ARCH.half * 2 + 0.6, 0.9, 0.5), turn, kind: "arch" });
    }
    const add = (p: THREE.Vector3, top: number, wide: number, turn: number) => this.boxes.push({ at: new THREE.Vector3(p.x, (top + this.floor - 4) / 2, p.z), size: new THREE.Vector3(wide, top - this.floor + 4, wide), turn, kind: "pier" });
    for (const b of this.boxes.filter((b) => /^(rest|stone|ledge)$/.test(b.kind))) {
      if (b.kind !== "rest") add(b.at, b.at.y - b.size.y / 2, Math.min(0.9, b.size.x * 0.4), b.turn);
      else for (const end of [-1, 1]) add(b.at.clone().add(new THREE.Vector3(0, 0, (end * b.size.z) / 3).applyAxisAngle(UP, b.turn)), b.at.y - b.size.y / 2, 1.8, b.turn);
    }
    for (const s of this.sections) for (let i = 4; i < s.ridge.length - 2; i += 14) add(s.ridge[i], Math.min(s.ridge[i].y, s.ridge[i + 1].y, s.ridge[i - 1].y) - s.high * 0.96, 2, this.heading(Math.min(s.from + i, s.to)));
  }

  /** The ramps as one shape, for the eye and for the physics alike. `lie` says for every corner how many metres along the ramp and how far down its face it is, and how long the face is. Below 0 is the underside. */
  ramps(): THREE.BufferGeometry {
    const at: number[] = [], lie: number[] = [], faces: number[] = [], r = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (const s of this.sections) {
      if (s.kind !== "ramp") continue;
      const rows = s.ridge.map((p, i) => {
        const q = s.ridge[Math.min(i + 1, s.ridge.length - 1)], o = s.ridge[Math.max(i - 1, 0)];
        r.subVectors(q, o).setY(0).normalize().set(-r.z, 0, r.x);
        return [p.clone().addScaledVector(r, -s.wide).setY(p.y - s.high), p.clone(), p.clone().addScaledVector(r, s.wide).setY(p.y - s.high)];
      });
      const slant = Math.hypot(s.wide, s.high), quad = (p: THREE.Vector3[], t: number[][]) => {
        // No shared corners, so every face is lit flat and keeps its own paint.
        const i = at.length / 3;
        for (const [k, v] of p.entries()) (at.push(v.x, v.y, v.z), lie.push(...t[k], slant));
        faces.push(i, i + 1, i + 2); if (p.length > 3) faces.push(i, i + 2, i + 3);
      };
      let run = 0;
      for (let i = 0; i + 1 < rows.length; i++) {
        const [l0, t0, r0] = rows[i], [l1, t1, r1] = rows[i + 1], d = run + t0.distanceTo(t1);
        quad([t0, t1, l1, l0], [[run, 0], [d, 0], [d, slant], [run, slant]]);
        quad([t1, t0, r0, r1], [[d, 0], [run, 0], [run, slant], [d, slant]]);
        quad([l0, l1, r1, r0], [[run, -9], [d, -9], [d, -9], [run, -9]]);
        run = d;
      }
      (a.copy(rows[0][0]), b.copy(rows[0][1]), c.copy(rows[0][2]));
      quad([a, b, c], [[0, -9], [0, -9], [0, -9]]);
      const [l, t, e] = rows.at(-1)!;
      quad([e, t, l], [[0, -9], [0, -9], [0, -9]]);
    }
    const g = new THREE.BufferGeometry();
    (g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3)), g.setAttribute("lie", new THREE.Float32BufferAttribute(lie, 3)), g.setIndex(faces), g.computeVertexNormals());
    return g;
  }

  /** The point of the line beside someone. `near` is where they were last, so it can't jump to another part of the map. */
  find(p: { x: number; z: number }, near: number): number {
    let best = near, least = Infinity;
    for (let i = Math.max(0, near - 3); i < Math.min(this.line.length, near + 14); i++) {
      const q = this.line[i].at, d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
      if (d < least) (least = d, best = i);
    }
    return best;
  }
}
