import * as THREE from "three";
import { type Strafe, STRAFE } from "../engine/strafe.ts";

/**
 * A map is a list of beats. Nobody types in coordinates: every ramp is put where a rider who keeps their speed arrives,
 * pitched the way they're falling, so a map that reads well also rides well. test/difficulty.mjs then rides it for real.
 */
export type Beat =
  /** A ramp to slide along. `turn` in degrees, left positive. `side` is which side of the ridge you ride: -1 left, 1 right. `leave` is how many degrees it points up at its end. */
  | { do: "ramp"; long: number; side: -1 | 1; turn?: number; leave?: number; wide?: number; steep?: number; /** Slower than this many metres a second at its end, and you're sent back. */ gate?: number }
  /** Seconds in the air, and how many metres to the side the next thing is. A ramp always lies so that you fly against its face, never over its ridge. */
  | { do: "fly"; time: number; shift?: number }
  /** Stones to hop along. `pace` is the speed in metres a second that the last gap asks for, and `turn` bends the row. */
  | { do: "stones"; count: number; pace: number; size: number; turn?: number }
  /** Somewhere to stand. Falls after it begin again here. */
  | { do: "rest"; long?: number };
export interface Level { id: string; name: string; about: string; tier: "easy" | "normal" | "hard" | "extreme"; light: "day" | "morning" | "sunset" | "overcast" | "night"; paint: [face: number, edge: number, stand: number]; /** Seconds a very good run takes. */ par: number; beats: Beat[] }

export interface Point { /** Where the feet of a rider on the ideal line are. */ at: THREE.Vector3; /** Level, one long. */ way: THREE.Vector3; section: number; /** The speed it was laid out for. */ speed: number }
export interface Section { kind: Beat["do"]; from: number; to: number; side: number; wide: number; high: number; gate: number; /** Along the top, for ramps. */ ridge: THREE.Vector3[]; /** Centres of their tops. */ stones: THREE.Vector3[]; size: number; heading: number }
export interface Box { at: THREE.Vector3; size: THREE.Vector3; turn: number; kind: "rest" | "stone" | "pier" | "gate" }

const GRAVITY = 20.3, RAD = Math.PI / 180, STEP = 2;
const UP = new THREE.Vector3(0, 1, 0);
/** How far down the face the line runs, from the ridge at 0 to the lower edge at 1. */
const RIDE = 0.48;
/** The part of a drop that ends up as speed. Steering costs the rest. */
const KEPT = 0.46;
/** Flights are laid out for someone this much slower than planned. Whoever is faster lands further along. */
const SLOWER = 0.88;
const ease = (t: number) => t * t * (3 - 2 * t);
export const LOOK = { gravity: GRAVITY, restWide: 9, restThick: 1.2, stoneThick: 0.7 };

export class Course {
  readonly line: Point[] = [];
  readonly sections: Section[] = [];
  readonly boxes: Box[] = [];
  /** Where each stage begins: the index of its point on the line, and which way it faces. */
  readonly rests: { at: THREE.Vector3; index: number; heading: number; long: number }[] = [];
  /** The sea lies this low. */
  floor = 0;
  readonly level: Level;

  /** `generous` makes everything that has to be hit wider. */
  constructor(level: Level, generous = 1, is: Strafe = STRAFE) {
    this.level = level;
    const at = new THREE.Vector3(), way = new THREE.Vector3(0, 0, -1), right = new THREE.Vector3(1, 0, 0), hop = Math.sqrt(2 * GRAVITY * is.jump), long = (2 * hop) / GRAVITY;
    let heading = 0, pitch = 0, speed = is.run;
    const face = (h: number) => (heading = h, way.set(-Math.sin(h), 0, -Math.cos(h)), right.set(Math.cos(h), 0, -Math.sin(h)));
    const mark = () => this.line.push({ at: at.clone(), way: way.clone(), section: this.sections.length - 1, speed });
    const begin = (kind: Beat["do"], more: Partial<Section> = {}) => { const s: Section = { kind, from: this.line.length, to: this.line.length, side: 0, wide: 0, high: 0, gate: 0, ridge: [], stones: [], size: 0, heading, ...more }; this.sections.push(s); return s; };
    const fly = (time: number, shift: number) => {
      const level = speed * Math.cos(pitch) * SLOWER, up = speed * Math.sin(pitch), from = at.clone(), n = Math.max(2, Math.ceil((level * time) / STEP));
      for (let i = 1; i <= n; i++) {
        const t = (i / n) * time;
        at.copy(from).addScaledVector(way, level * t).addScaledVector(right, shift * ease(i / n)).setY(from.y + up * t - (GRAVITY * t * t) / 2);
        mark();
      }
      const down = up - GRAVITY * time;
      (pitch = Math.atan2(down, level), speed = Math.hypot(level / SLOWER, down));
    };
    const jump = () => (pitch = Math.atan2(hop, is.run), speed = Math.hypot(hop, is.run));

    for (const [n, b] of level.beats.entries()) {
      if (b.do === "rest") {
        const first = !this.rests.length, before = first ? 2 : Math.min(14, speed * 0.28), size = Math.max(b.long ?? 26, first ? 0 : speed * 0.85), s = begin("rest");
        // A little low and early, so that arriving slower than planned still ends on it.
        if (!first) at.y -= 1.5;
        const middle = at.clone().addScaledVector(way, size / 2 - before);
        this.boxes.push({ at: middle.clone().setY(at.y - LOOK.restThick / 2), size: new THREE.Vector3(LOOK.restWide, LOOK.restThick, size), turn: heading, kind: "rest" });
        speed = is.run;
        this.rests.push({ at: at.clone().addScaledVector(way, first ? 1 : 2), index: this.line.length, heading, long: size });
        for (let d = 0; d < size - before - 1; d += STEP) (mark(), at.addScaledVector(way, STEP));
        at.copy(middle).addScaledVector(way, size / 2 - 0.4);
        (mark(), jump(), (s.to = this.line.length - 1));
      } else if (b.do === "fly") {
        const s = begin("fly"), next = level.beats[n + 1], shift = b.shift ?? 0;
        (fly(b.time, next?.do === "ramp" ? -next.side * Math.abs(shift) : shift), (s.to = this.line.length - 1));
      } else if (b.do === "stones") {
        // Every hop takes as long, so the gaps grow with the speed.
        const s = begin("stones", { size: b.size * generous });
        let pace = is.run;
        for (let i = 0; i <= b.count; i++) {
          pace = THREE.MathUtils.lerp(is.run, b.pace, Math.min(1, i / Math.max(1, b.count - 1)));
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
        const wide = (b.wide ?? 7) * generous, steep = Math.tan((b.steep ?? 53) * RAD), side = b.side, leave = (b.leave ?? -4) * RAD, enter = Math.max(-36 * RAD, Math.min(leave, pitch * 0.88));
        const s = begin("ramp", { side, wide, high: wide * steep, gate: b.gate ?? 0 }), sunk = is.radius * (Math.hypot(1, steep) - 1);
        speed *= Math.cos(pitch - enter) * 0.94;
        const put = (p: THREE.Vector3) => s.ridge.push(p.clone().addScaledVector(right, -side * RIDE * wide).setY(p.y - sunk + RIDE * wide * steep));
        // It begins a little early, for whoever is slower than planned, and after a platform right under its edge, for whoever only walks off.
        const edge = this.sections.at(-3)?.kind === "rest" ? this.line[this.sections.at(-3)!.to].at : null;
        const early = edge ? Math.hypot(at.x - edge.x, at.z - edge.z) - 0.7 : Math.min(8, speed * 0.28), back = this.line[this.line.length - 1 - Math.round(early / STEP)].at;
        put(at.clone().addScaledVector(way, -early).setY(Math.min(at.y - early * Math.tan(enter), (edge ? edge.y - 0.4 : back.y) - 1.2)));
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
    const add = (p: THREE.Vector3, top: number, wide: number, turn: number) => this.boxes.push({ at: new THREE.Vector3(p.x, (top + this.floor - 4) / 2, p.z), size: new THREE.Vector3(wide, top - this.floor + 4, wide), turn, kind: "pier" });
    for (const b of this.boxes.filter((b) => b.kind === "rest" || b.kind === "stone")) {
      if (b.kind === "stone") add(b.at, b.at.y - b.size.y / 2, Math.min(0.9, b.size.x * 0.4), b.turn);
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
  find(p: THREE.Vector3, near: number): number {
    let best = near, least = Infinity;
    for (let i = Math.max(0, near - 3); i < Math.min(this.line.length, near + 14); i++) {
      const q = this.line[i].at, d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
      if (d < least) (least = d, best = i);
    }
    return best;
  }
}
