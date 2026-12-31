import * as THREE from "three";
import { LAYER, type Physics, type Vec } from "../engine/physics.ts";
import { WALK, Walker } from "../engine/walker.ts";
import { CELL, type Level, type Plan, read } from "./level.ts";

/** The rules of the fight, without a screen or a sound, so test/ can play them. What happens is told through `events`. */
export interface Weapon { name: string; model: string; sound: string; /** Shots from one pull. */ pellets: number; damage: number; /** Seconds between shots. */ every: number; auto: boolean; clip: number; reload: number; /** Radians, standing still. */ spread: number; kick: number; range: number }
export const WEAPONS: Weapon[] = [
  { name: "Marksman", model: "shooter/blaster", sound: "shooter-blaster", pellets: 1, damage: 40, every: 0.27, auto: false, clip: 10, reload: 1.15, spread: 0.003, kick: 0.03, range: 120 },
  { name: "Repeater", model: "shooter/blaster-repeater", sound: "shooter-blaster-repeater", pellets: 1, damage: 15, every: 0.09, auto: true, clip: 34, reload: 1.7, spread: 0.014, kick: 0.011, range: 80 },
  { name: "Scatter", model: "shooter/blaster", sound: "shooter-blaster", pellets: 9, damage: 13, every: 0.8, auto: false, clip: 5, reload: 1.9, spread: 0.055, kick: 0.085, range: 26 },
];
export const TOUGH = {
  easy: { damage: 7, aim: 0.95, miss: 0.075, health: 70, heal: 3 },
  normal: { damage: 10, aim: 0.7, miss: 0.05, health: 90, heal: 4 },
  hard: { damage: 19, aim: 0.42, miss: 0.026, health: 120, heal: 7 },
} as const;

export interface Intent { x: number; z: number; sprint: boolean; crouch: boolean; jump: boolean; holding: boolean; aim: boolean; fire: boolean; pull: boolean; reload: boolean; weapon: number | null; /** Where the eyes point. */ forward: Vec }
export type Event =
  | { type: "shot"; by: Enemy | null; from: THREE.Vector3; to: THREE.Vector3; hit: "wall" | "enemy" | "player" | "none"; normal?: THREE.Vector3; first: boolean }
  | { type: "hurt"; enemy: Enemy; head: boolean; at: THREE.Vector3 }
  | { type: "down"; enemy: Enemy } | { type: "ouch"; from: THREE.Vector3 } | { type: "aim"; enemy: Enemy }
  | { type: "empty" } | { type: "reload" } | { type: "switch" } | { type: "wave"; number: number } | { type: "land"; speed: number } | { type: "jump" } | { type: "won" } | { type: "lost" };

const around = (v: THREE.Vector3, by: number, random: () => number) => v.clone().add(new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(by * 2)).normalize();
/** Always the same numbers for the same seed, so a test can be repeated. */
export function seeded(seed: number) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export class Fight {
  readonly plan: Plan;
  readonly player: Walker;
  readonly enemies: Enemy[] = [];
  events: Event[] = [];
  health = 100;
  weapon = 0;
  ammo = WEAPONS.map((w) => w.clip);
  /** Seconds left of a reload. */
  reloading = 0;
  wave = 0;
  time = 0;
  shots = 0;
  hits = 0;
  downed = 0;
  over = false;
  readonly physics: Physics;
  readonly tough: (typeof TOUGH)[keyof typeof TOUGH];
  readonly random: () => number;
  private level: Level;
  private cool = 0;
  private safe = 9;

  constructor(physics: Physics, level: Level, difficulty: keyof typeof TOUGH, seed = 1) {
    (this.physics = physics, this.level = level, this.tough = TOUGH[difficulty], this.random = seeded(seed));
    this.plan = read(level);
    const { wide, deep, things, player } = this.plan;
    physics.box({ x: 0, y: -0.5, z: 0 }, { x: wide + 40, y: 1, z: deep + 40 });
    for (const [x, z, w, d] of [[0, -deep / 2 - 1, wide + 4, 2], [0, deep / 2 + 1, wide + 4, 2], [-wide / 2 - 1, 0, 2, deep + 4], [wide / 2 + 1, 0, 2, deep + 4]]) physics.box({ x, y: 6, z }, { x: w, y: 12, z: d });
    for (const t of things) if (t.solid) physics.box({ x: t.x, y: t.solid.y / 2, z: t.z }, t.solid, t.kind === "crates" ? t.turn : 0);
    this.player = new Walker(physics, { x: player.x, y: 0.05, z: player.z });
    this.player.own(this);
    physics.world.step(); // so that the first rays already see the walls
    this.nextWave();
  }
  get left() { return this.enemies.filter((e) => e.health > 0).length + this.level.waves.slice(this.wave).reduce((a, b) => a + b, 0); }
  get gun() { return WEAPONS[this.weapon]; }

  step(seconds: number, want: Intent) {
    this.events = [];
    if (this.over) want = { ...want, x: 0, z: 0, fire: false, pull: false, jump: false };
    this.time += seconds;
    this.cool -= seconds;
    this.safe += seconds;
    if (this.safe > 4 && this.health > 0) this.health = Math.min(100, this.health + this.tough.heal * 4 * seconds);

    const { player } = this;
    player.step(seconds, { ...want, sprint: want.sprint && !want.aim && !want.fire });
    if (want.jump && player.velocity.y > 1) this.events.push({ type: "jump" });
    if (player.landed > 4) this.events.push({ type: "land", speed: player.landed });

    if (want.weapon !== null && want.weapon !== this.weapon) (this.weapon = want.weapon, this.reloading = 0, this.cool = 0.32, this.events.push({ type: "switch" }));
    const { gun } = this;
    if (this.reloading > 0 && (this.reloading -= seconds) <= 0) (this.reloading = 0, this.ammo[this.weapon] = gun.clip);
    const ask = gun.auto ? want.fire : want.pull;
    if (!this.reloading && this.ammo[this.weapon] < gun.clip && (want.reload || (this.ammo[this.weapon] === 0 && this.cool <= 0))) (this.reloading = gun.reload, this.events.push({ type: "reload" }));
    else if (ask && this.cool <= 0 && !this.reloading && this.ammo[this.weapon] > 0) this.shoot(want);

    for (const e of this.enemies) e.step(seconds);
    this.physics.step(seconds);
    if (!this.over && this.health > 0 && this.enemies.every((e) => e.health <= 0)) {
      if (this.wave < this.level.waves.length) this.nextWave();
      else (this.over = true, this.events.push({ type: "won" }));
    }
  }

  private shoot(want: Intent) {
    const { gun, player } = this, from = player.eyes, moving = Math.min(1, Math.hypot(player.velocity.x, player.velocity.z) / 6);
    this.ammo[this.weapon]--;
    this.cool = gun.every;
    this.shots++;
    let landed = false;
    for (let i = 0; i < gun.pellets; i++) {
      const way = around(new THREE.Vector3().copy(want.forward), gun.spread * (want.aim ? 0.35 : 1 + moving * 1.6) * (player.crouching ? 0.7 : 1), this.random);
      const hit = this.physics.ray(from, way, gun.range, { not: player.body });
      const enemy = hit?.owner instanceof Enemy && hit.owner.health > 0 ? hit.owner : null;
      this.events.push({ type: "shot", by: null, from, to: hit?.point ?? from.clone().addScaledVector(way, gun.range), hit: enemy ? "enemy" : hit ? "wall" : "none", normal: hit?.normal, first: i === 0 });
      if (enemy && hit) (landed = true, enemy.hurt(gun.damage, hit.point));
    }
    if (landed) this.hits++;
  }
  /** Something from an enemy found its mark. */
  ouch(damage: number, from: THREE.Vector3) {
    if (this.over) return;
    this.health = Math.max(0, this.health - damage);
    this.safe = 0;
    this.events.push({ type: "ouch", from });
    if (this.health <= 0) (this.over = true, this.events.push({ type: "lost" }));
  }
  private nextWave() {
    const count = this.level.waves[this.wave++], p = this.player.feet;
    // They come in where the player isn't.
    const spots = this.plan.enemies.map((s) => ({ s, far: Math.hypot(s.x - p.x, s.z - p.z) })).sort((a, b) => b.far - a.far);
    for (let i = 0; i < count; i++) {
      const { s } = spots[i % Math.max(1, Math.min(spots.length, 4))], shift = Math.floor(i / 4) * 1.2;
      this.enemies.push(new Enemy(this, { x: s.x + shift, y: 0.05, z: s.z + shift }, i));
    }
    this.events.push({ type: "wave", number: this.wave });
  }

  /* ---------- Finding the way ---------- */
  private cellOf(p: Vec) { const c = Math.round(p.x / CELL + (this.plan.columns - 1) / 2), rows = this.plan.blocked.length / this.plan.columns, r = Math.round(p.z / CELL + (rows - 1) / 2); return { c: THREE.MathUtils.clamp(c, 0, this.plan.columns - 1), r: THREE.MathUtils.clamp(r, 0, rows - 1) }; }
  private middle(c: number, r: number) { return new THREE.Vector3((c - (this.plan.columns - 1) / 2) * CELL, 0, (r - (this.plan.blocked.length / this.plan.columns - 1) / 2) * CELL); }
  private open(c: number, r: number) { return c >= 0 && r >= 0 && c < this.plan.columns && r < this.plan.blocked.length / this.plan.columns && !this.plan.blocked[r * this.plan.columns + c]; }
  /** Squares next to something to hide behind. */
  readonly hides = (() => {
    const out: THREE.Vector3[] = [], plan = () => this.plan;
    return () => {
      if (!out.length) for (let i = 0; i < plan().blocked.length; i++) {
        const c = i % plan().columns, r = Math.floor(i / plan().columns);
        if (this.open(c, r) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([x, y]) => plan().blocked[(r + y) * plan().columns + c + x] && c + x >= 0 && c + x < plan().columns)) out.push(this.middle(c, r));
      }
      return out;
    };
  })();
  /** Corners to walk past from one place to another (A*). `avoid` makes squares the player sees cost more, which is what a flank is. */
  path(from: Vec, to: Vec, avoid = 0): THREE.Vector3[] {
    const { columns, blocked } = this.plan, a = this.cellOf(from), b = this.cellOf(to), start = a.r * columns + a.c, goal = b.r * columns + b.c;
    const cost = new Map([[start, 0]]), back = new Map<number, number>(), open = new Set([start]), eyes = this.player.eyes;
    const seen = new Map<number, boolean>();
    const guess = (i: number) => Math.hypot((i % columns) - b.c, Math.floor(i / columns) - b.r);
    while (open.size) {
      let i = -1, least = Infinity;
      for (const o of open) { const f = cost.get(o)! + guess(o); if (f < least) (least = f, i = o); }
      if (i === goal) break;
      open.delete(i);
      const c = i % columns, r = Math.floor(i / columns);
      for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const n = (r + y) * columns + c + x;
        if (!this.open(c + x, r + y) || (x && y && (blocked[r * columns + c + x] || blocked[(r + y) * columns + c]))) continue;
        if (avoid && !seen.has(n)) seen.set(n, this.physics.sees(eyes, this.middle(c + x, r + y).setY(1.4)));
        const g = cost.get(i)! + Math.hypot(x, y) + (seen.get(n) ? avoid : 0);
        if (g < (cost.get(n) ?? Infinity)) (cost.set(n, g), back.set(n, i), open.add(n));
      }
    }
    const way: THREE.Vector3[] = [];
    for (let i: number | undefined = goal; i !== undefined && i !== start; i = back.get(i)) way.unshift(this.middle(i % columns, Math.floor(i / columns)));
    return back.has(goal) ? way : [];
  }
}

/** A guard: goes to cover, looks out, aims for long enough to be noticed, fires, and goes somewhere better. Every second one tries to come from the side. */
export class Enemy {
  health: number;
  readonly walker: Walker;
  /** Round the up axis; 0 looks along -z. */
  heading = 0;
  doing: "move" | "hide" | "aim" | "fire" | "down" = "move";
  readonly flanks: boolean;
  /** Seconds since it went down. */
  gone = 0;
  private fight: Fight;
  private way: THREE.Vector3[] = [];
  private spot: THREE.Vector3 | null = null;
  private wait = 0;
  private rounds = 0;
  private peeks = 0;
  private stuck = 0;
  constructor(fight: Fight, at: Vec, number: number) {
    (this.fight = fight, this.health = fight.tough.health, this.flanks = number % 2 === 1);
    this.walker = new Walker(fight.physics, at, { ...WALK, speed: 3.7, sprint: 5.6, crouch: 2.4, radius: 0.38, height: 1.75 }, LAYER.enemy);
    this.walker.own(this);
    this.wait = number * 0.4;
  }
  get muzzle() { return this.walker.eyes.addScaledVector(new THREE.Vector3(-Math.sin(this.heading), 0, -Math.cos(this.heading)), 0.6).add(new THREE.Vector3(0, -0.3, 0)); }

  hurt(damage: number, at: THREE.Vector3) {
    const head = at.y > this.walker.feet.y + this.walker.tall - 0.48;
    this.health -= damage * (head ? 2.2 : 1);
    this.fight.events.push({ type: "hurt", enemy: this, head, at });
    if (this.health <= 0) {
      (this.doing = "down", this.fight.downed++, this.fight.events.push({ type: "down", enemy: this }));
      this.walker.body.collider(0).setEnabled(false);
    } else if (this.doing !== "move" && this.fight.random() < 0.5) this.move(); // that spot isn't safe
  }

  step(seconds: number) {
    if (this.health <= 0) return void (this.gone += seconds);
    const { fight, walker } = this, { player, physics } = fight, me = walker.feet, eyes = walker.eyes.setY(me.y + 1.55), target = player.eyes;
    const sees = physics.sees(eyes, target), to = new THREE.Vector3().subVectors(target, eyes), far = to.length();
    let go = { x: 0, z: 0 }, crouch = false, face = Math.atan2(-to.x, -to.z);
    this.wait -= seconds;

    if (this.doing === "move") {
      if (!this.way.length && this.wait <= 0) this.pick();
      const next = this.way[0];
      if (next) {
        const d = new THREE.Vector3().subVectors(next, me).setY(0), left = d.length();
        if (left < 0.45) this.way.shift();
        else {
          go = { x: d.x / left, z: d.z / left };
          if (!sees || far > 14) face = Math.atan2(-d.x, -d.z);
          this.stuck = Math.hypot(walker.velocity.x, walker.velocity.z) < 0.6 ? this.stuck + seconds : 0;
          if (this.stuck > 0.8) (this.stuck = 0, this.way = []);
        }
        if (!this.way.length && this.stuck === 0) (this.doing = "hide", this.wait = 0.5 + fight.random() * 1.1, this.peeks = 0);
      }
      if (sees && far < 7) this.aim();
    } else if (this.doing === "hide") {
      crouch = true;
      if (this.wait <= 0) { if (sees) this.aim(); else if (++this.peeks > 2) this.move(); else this.wait = 0.5; }
    } else if (this.doing === "aim") {
      if (!sees) this.wait += seconds * 0.6;
      if (this.wait <= 0) (this.doing = "fire", this.rounds = 3, this.wait = 0);
      if (this.wait > 2.2) this.move();
    } else if (this.doing === "fire" && this.wait <= 0) {
      this.fire(target);
      this.wait = 0.16;
      if (--this.rounds <= 0) { if (++this.peeks >= 2) this.move(); else (this.doing = "hide", this.wait = 0.9 + fight.random()); }
    }
    this.heading += Math.atan2(Math.sin(face - this.heading), Math.cos(face - this.heading)) * (1 - Math.exp(-10 * seconds));
    walker.step(seconds, { ...go, sprint: this.doing === "move" && far > 16, crouch });
  }
  private aim() { (this.doing = "aim", this.wait = this.fight.tough.aim * (0.85 + this.fight.random() * 0.3), this.fight.events.push({ type: "aim", enemy: this })); }
  private move() { (this.doing = "move", this.way = [], this.wait = 0, this.spot = null, this.peeks = 0); }
  private fire(target: THREE.Vector3) {
    const { fight } = this, { player } = fight, from = this.muzzle, pace = Math.min(1, Math.hypot(player.velocity.x, player.velocity.z) / 7);
    const way = around(target.clone().add(new THREE.Vector3(0, -0.35, 0)).sub(from).normalize(), fight.tough.miss * (0.6 + pace * 1.5) * (player.crouching ? 1.25 : 1), fight.random);
    const hit = fight.physics.ray(from, way, 70, { hits: LAYER.world | LAYER.player, not: this.walker.body }), found = hit?.owner === fight;
    fight.events.push({ type: "shot", by: this, from, to: hit?.point ?? from.clone().addScaledVector(way, 70), hit: found ? "player" : hit ? "wall" : "none", normal: hit?.normal, first: true });
    if (found) fight.ouch(fight.tough.damage, from);
  }
  /** The best place to hide: near, out of sight, not taken, and for a flanker well off to the side. */
  private pick() {
    const { fight } = this, p = fight.player.feet, me = this.walker.feet, taken = fight.enemies.flatMap((e) => (e !== this && e.health > 0 && e.spot ? [e.spot] : []));
    const from = Math.atan2(me.x - p.x, me.z - p.z), wish = this.flanks ? 1.4 : 0;
    let best: THREE.Vector3 | null = null, most = -Infinity;
    for (const h of fight.hides()) {
      const far = h.distanceTo(p), off = Math.abs(Math.atan2(Math.sin(Math.atan2(h.x - p.x, h.z - p.z) - from), Math.cos(Math.atan2(h.x - p.x, h.z - p.z) - from)));
      if (far < 5 || taken.some((t) => t.distanceTo(h) < 2)) continue;
      const score = -Math.abs(far - 11) * 0.5 - h.distanceTo(me) * 0.22 - Math.abs(off - wish) * 2.2 + fight.random() * 2.5;
      if (score > most && !fight.physics.sees(h.clone().setY(0.8), fight.player.eyes)) (most = score, best = h);
    }
    (this.spot = best, this.way = best ? fight.path(me, best, this.flanks ? 3 : 0.6) : []);
    if (!this.way.length) (this.doing = "hide", this.wait = 0.4);
  }
}
