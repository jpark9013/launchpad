import * as THREE from "three";
import type { Light } from "../engine/stage.ts";

/** A track is a few points it passes through: [x, z, height] in metres, in driving order, starting on a straight. Everything else follows from them. */
export interface TrackPlan { id: string; name: string; about: string; laps: number; light: "day" | "sunset" | "night"; grass: number; wide: number; points: [number, number, number][] }
export const TRACKS: TrackPlan[] = [
  { id: "meadow", name: "Meadow Loop", about: "Wide and gentle. Learn to let the back slide.", laps: 2, light: "day", grass: 0x7fb95a, wide: 13, points: [[0, 90, 0], [0, 20, 0], [0, -60, 2], [40, -105, 4], [95, -80, 6], [100, -20, 5], [70, 20, 3], [95, 70, 2], [70, 125, 1], [20, 130, 0]] },
  { id: "ridge", name: "Ridge Run", about: "Up one side of the hill and down the other.", laps: 3, light: "sunset", grass: 0xa3a052, wide: 11.5, points: [[0, 80, 0], [0, 0, 1], [-10, -70, 6], [-60, -110, 12], [-115, -85, 17], [-105, -25, 19], [-60, -5, 16], [-65, 45, 11], [-120, 70, 8], [-125, 125, 4], [-65, 150, 1], [-15, 135, 0]] },
  { id: "serpent", name: "Night Serpent", about: "Tight, dark, and it never runs straight for long.", laps: 3, light: "night", grass: 0x3f6b52, wide: 10.5, points: [[0, 60, 0], [0, -10, 0], [20, -60, 3], [70, -70, 6], [85, -30, 8], [55, 5, 8], [75, 45, 6], [120, 40, 5], [150, -10, 7], [175, 40, 9], [160, 95, 6], [105, 105, 3], [70, 135, 2], [20, 120, 0]] },
];
export const lightOf = (t: TrackPlan, all: Record<TrackPlan["light"], Light>) => all[t.light];

const smooth = (a: number, b: number, v: number) => { const t = THREE.MathUtils.clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hills = (x: number, z: number) => Math.sin(x * 0.021 + 1.3) * Math.cos(z * 0.018) * 7 + Math.sin(x * 0.05 + z * 0.037) * 2.2;

export class Track {
  /** The middle of the road, about every two metres. */
  readonly line: THREE.Vector3[];
  /** Which way it goes there, and which way is right. */
  readonly along: THREE.Vector3[] = [];
  readonly right: THREE.Vector3[] = [];
  /** How sharply it bends, right positive: 1 / radius. */
  readonly bend: number[] = [];
  readonly length: number;
  readonly plan: TrackPlan;
  constructor(plan: TrackPlan) {
    this.plan = plan;
    const curve = new THREE.CatmullRomCurve3(plan.points.map(([x, z, h]) => new THREE.Vector3(x, h, z)), true, "centripetal");
    curve.arcLengthDivisions = 1200;
    this.length = curve.getLength();
    const n = Math.round(this.length / 2);
    this.line = curve.getSpacedPoints(n).slice(0, n);
    for (let i = 0; i < n; i++) {
      const a = new THREE.Vector3().subVectors(this.line[(i + 1) % n], this.line[(i + n - 1) % n]).normalize();
      (this.along.push(a), this.right.push(new THREE.Vector3(-a.z, 0, a.x).normalize()));
    }
    for (let i = 0; i < n; i++) {
      const a = this.along[(i + n - 3) % n], b = this.along[(i + 3) % n];
      this.bend.push(Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z) / 12);
    }
  }
  /** The nearest point of the line. `near` is where it was last, which keeps it from jumping to another part of the track. */
  find(p: { x: number; z: number }, near?: number) {
    const n = this.line.length;
    let best = 0, least = Infinity;
    for (let k = near === undefined ? 0 : near - 12; k < (near === undefined ? n : near + 13); k++) {
      const i = ((k % n) + n) % n, d = (this.line[i].x - p.x) ** 2 + (this.line[i].z - p.z) ** 2;
      if (d < least) (least = d, best = i);
    }
    const off = (p.x - this.line[best].x) * this.right[best].x + (p.z - this.line[best].z) * this.right[best].z;
    return { i: best, /** Metres right of the middle. */ off, far: Math.sqrt(least) };
  }
  headingAt(i: number) { const a = this.along[i]; return Math.atan2(-a.x, -a.z); }
  /** A place on the road: `off` metres to the right of the middle. */
  at(i: number, off = 0) { const n = this.line.length, k = ((i % n) + n) % n; return this.line[k].clone().addScaledVector(this.right[k], off); }

  /** The ground: level with the road beside it, and hills further out. */
  height(x: number, z: number) {
    let least = Infinity, h = 0;
    for (let i = 0; i < this.line.length; i += 2) { const l = this.line[i], d = (l.x - x) ** 2 + (l.z - z) ** 2; if (d < least) (least = d, h = l.y); }
    const far = Math.sqrt(least), edge = this.plan.wide / 2;
    return THREE.MathUtils.lerp(h - 0.12, hills(x, z) + h * 0.35 + smooth(60, 160, far) * 10, smooth(edge + 3, edge + 34, far));
  }
  terrain() {
    const box = new THREE.Box3().setFromPoints(this.line).expandByScalar(110), step = 5, w = Math.ceil((box.max.x - box.min.x) / step), d = Math.ceil((box.max.z - box.min.z) / step);
    const g = new THREE.PlaneGeometry(w * step, d * step, w, d).rotateX(-Math.PI / 2).translate((box.min.x + box.max.x) / 2, 0, (box.min.z + box.max.z) / 2), p = g.attributes.position;
    const colors = new Float32Array(p.count * 3), c = new THREE.Color(), base = new THREE.Color(this.plan.grass);
    for (let i = 0; i < p.count; i++) {
      p.setY(i, this.height(p.getX(i), p.getZ(i)));
      c.copy(base).offsetHSL(0, 0, (Math.sin(p.getX(i) * 0.3) * Math.cos(p.getZ(i) * 0.27) + Math.sin(p.getX(i) * 0.07)) * 0.018).toArray(colors, i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    return g;
  }
  /** The road with its lines and kerbs, as one mesh. */
  road() {
    const n = this.line.length, half = this.plan.wide / 2;
    // From left to right: [how far out, how high, what colour]. Each pair of neighbours is a strip.
    const across: [number, number, number, "road" | "line" | "kerb"][] = [[-half - 0.9, -half, 0.03, "kerb"], [-half, -half + 0.28, 0, "line"], [-half + 0.28, half - 0.28, 0, "road"], [half - 0.28, half, 0, "line"], [half, half + 0.9, 0.03, "kerb"]];
    const at: number[] = [], colors: number[] = [], faces: number[] = [], c = new THREE.Color();
    for (let i = 0; i < n; i++) for (const [a, b, up, what] of across) {
      const j = (i + 1) % n, start = at.length / 3, sharp = Math.abs(this.bend[i]) > 0.012;
      if (what === "kerb" && !sharp) continue;
      for (const [k, o] of [[i, a], [i, b], [j, a], [j, b]]) { const p = this.at(k, o); at.push(p.x, p.y + up, p.z); }
      c.set(what === "line" ? 0xe9ebee : what === "kerb" ? (Math.floor(i / 2) % 2 ? 0xd8433b : 0xf1f1f1) : i < 2 ? 0xf4f4f4 : 0x4a4f59);
      for (let k = 0; k < 4; k++) colors.push(c.r, c.g, c.b);
      faces.push(start, start + 1, start + 2, start + 1, start + 3, start + 2);
    }
    const g = new THREE.BufferGeometry();
    (g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3)), g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3)), g.setIndex(faces), g.computeVertexNormals());
    return g;
  }
}
