import * as THREE from "three";
import type { LIGHT } from "../engine/stage.ts";

/** Somewhere the mission goes. `at` is [x, z] in metres. The land rises to meet strips and villages, so they can go anywhere. */
export interface Site { id: string; name: string; at: [number, number]; kind: "strip" | "village"; /** Which way a strip points, in degrees. */ heading?: number; up?: number }
export type Goal = { do: "ring"; at: [number, number]; /** Metres over the ground or sea there. */ up: number } | { do: "drop"; at: string } | { do: "land"; at: string; say?: string };
/** A mission: where things are, and what to do there, in order. It starts at the first strip. */
export interface Mission { id: string; name: string; about: string; light: keyof typeof LIGHT; seed: number; wind: number; sites: Site[]; goals: Goal[] }
export const MISSIONS: Mission[] = [
  {
    id: "post", name: "Morning Post", about: "Drop the mail at three villages, then land at home.", light: "day", seed: 3, wind: 0,
    sites: [{ id: "home", name: "Home", at: [0, 0], kind: "strip", heading: 0 }, { id: "fern", name: "Fernside", at: [120, -950], kind: "village" }, { id: "gull", name: "Gull Bay", at: [850, -1300], kind: "village" }, { id: "oak", name: "Oakholm", at: [1050, -350], kind: "village" }],
    goals: [{ do: "drop", at: "fern" }, { do: "drop", at: "gull" }, { do: "drop", at: "oak" }, { do: "land", at: "home" }],
  },
  {
    id: "rings", name: "Ridge Race", about: "Ten rings through the hills, against the clock.", light: "sunset", seed: 8, wind: 0.5,
    sites: [{ id: "home", name: "Home", at: [0, 0], kind: "strip", heading: 0 }],
    goals: [...([[0, -700, 40], [160, -1050, 55], [460, -1250, 32], [800, -1180, 60], [1020, -900, 30], [980, -560, 45], [720, -330, 28], [420, -420, 60], [220, -180, 34], [160, 260, 45]] as const).map(([x, z, up]) => ({ do: "ring" as const, at: [x, z] as [number, number], up })), { do: "land", at: "home" }],
  },
  {
    id: "rescue", name: "Last Light", about: "Two crews are stranded and the wind is up. Land, pick them up, bring them home.", light: "night", seed: 5, wind: 1.25,
    sites: [{ id: "home", name: "Home", at: [0, 0], kind: "strip", heading: 0 }, { id: "north", name: "North Rock", at: [-300, -1350], kind: "strip", heading: 25 }, { id: "east", name: "East Light", at: [900, -900], kind: "strip", heading: -70 }],
    goals: [{ do: "land", at: "north", say: "Crew aboard" }, { do: "ring", at: [350, -1250], up: 60 }, { do: "land", at: "east", say: "Everyone's aboard" }, { do: "land", at: "home" }],
  },
];
/** Half of a strip's width and length. */
export const STRIP = { wide: 10, long: 130 };
const smooth = (a: number, b: number, v: number) => { const t = THREE.MathUtils.clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Endless islands. The same seed always makes the same ones, so nothing has to be stored. */
export class World {
  readonly sites: (Site & { x: number; y: number; z: number; turn: number })[];
  private seed: number;
  constructor(mission: Mission) {
    this.seed = mission.seed * 1013;
    this.sites = mission.sites.map((s) => ({ ...s, x: s.at[0], z: s.at[1], y: s.up ?? (s.kind === "strip" ? 7 : 9), turn: ((s.heading ?? 0) * Math.PI) / 180 }));
  }
  site(id: string) { return this.sites.find((s) => s.id === id)!; }
  random(x: number, z: number) { let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ this.seed; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
  private noise(x: number, z: number) {
    const i = Math.floor(x), j = Math.floor(z), u = smooth(0, 1, x - i), v = smooth(0, 1, z - j), mix = THREE.MathUtils.lerp;
    return mix(mix(this.random(i, j), this.random(i + 1, j), u), mix(this.random(i, j + 1), this.random(i + 1, j + 1), u), v);
  }
  /** How high the land is. Under 0 is sea. */
  height(x: number, z: number) {
    const n = this.noise(x / 420, z / 420) * 0.62 + this.noise(x / 170 + 9, z / 170) * 0.27 + this.noise(x / 55, z / 55 + 4) * 0.11, land = n - 0.47;
    let h = land < 0 ? land * 90 : land * 85 + Math.max(0, land - 0.09) ** 1.5 * 520;
    for (const s of this.sites) {
      // Along a strip the flat part is long, and round a village it's a circle.
      const dx = x - s.x, dz = z - s.z, along = Math.abs(dx * -Math.sin(s.turn) + dz * -Math.cos(s.turn)), far = s.kind === "strip" ? Math.hypot(Math.max(0, along - STRIP.long), dx * Math.cos(s.turn) - dz * Math.sin(s.turn)) : Math.hypot(dx, dz);
      const near = 1 - smooth(s.kind === "strip" ? 34 : 60, s.kind === "strip" ? 190 : 230, far);
      if (near > 0) h = THREE.MathUtils.lerp(Math.min(h, THREE.MathUtils.lerp(h, 40, near)), s.y, near);
    }
    return h;
  }
  /** What something can hit: the land, or the sea. */
  floor(x: number, z: number) { return Math.max(0, this.height(x, z)); }
  /** The strip under a point, if there is one. */
  strip(x: number, z: number) {
    return this.sites.find((s) => { const dx = x - s.x, dz = z - s.z; return s.kind === "strip" && Math.abs(dx * -Math.sin(s.turn) + dz * -Math.cos(s.turn)) < STRIP.long + 8 && Math.abs(dx * Math.cos(s.turn) - dz * Math.sin(s.turn)) < STRIP.wide + 5; });
  }

  /** One square of land, coloured by how high and how steep it is. Null where there's only sea. */
  patch(cx: number, cz: number, size: number, parts: number) {
    const g = new THREE.PlaneGeometry(size, size, parts, parts).rotateX(-Math.PI / 2).translate((cx + 0.5) * size, 0, (cz + 0.5) * size), p = g.attributes.position, colors = new Float32Array(p.count * 3), c = new THREE.Color();
    let top = -Infinity;
    for (let i = 0; i < p.count; i++) { const h = this.height(p.getX(i), p.getZ(i)); (p.setY(i, h), (top = Math.max(top, h))); }
    if (top < -4) return (g.dispose(), null);
    g.computeVertexNormals();
    for (let i = 0; i < p.count; i++) {
      const h = p.getY(i), x = p.getX(i), z = p.getZ(i), steep = 1 - g.attributes.normal.getY(i), dry = this.noise(x / 90 + 40, z / 90);
      if (h < 2.6) c.set(h < -1 ? 0x8fae9c : 0xe8d7a4);
      else if (h > 78) c.set(0xf4f7fa);
      else if (steep > 0.2 || h > 62) c.set(0x8c8a83);
      else c.set(0x79b356).lerp(new THREE.Color(0xa9b559), dry * 0.75);
      c.offsetHSL(0, 0, (this.random(x, z) - 0.5) * 0.025).toArray(colors, i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return g;
  }
  /** Where trees stand in that square. */
  trees(cx: number, cz: number, size: number, most = 46) {
    const all: { x: number; y: number; z: number; turn: number; scale: number }[] = [];
    for (let i = 0; i < most; i++) {
      const x = (cx + this.random(cx * 91 + i, cz * 57 + 3)) * size, z = (cz + this.random(cx * 37 + i, cz * 83 + 7)) * size, y = this.height(x, z);
      if (y < 4 || y > 58 || this.noise(x / 120 + 70, z / 120) < 0.42) continue;
      if (this.sites.some((s) => Math.hypot(s.x - x, s.z - z) < (s.kind === "strip" ? 170 : 62))) continue;
      all.push({ x, y: y - 0.3, z, turn: i, scale: 4.2 + this.random(i, cx) * 3.4 });
    }
    return all;
  }
}
