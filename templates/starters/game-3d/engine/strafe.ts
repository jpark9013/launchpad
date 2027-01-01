import * as THREE from "three";
import { groups, LAYER, type Physics, RAPIER, type Vec } from "./physics.ts";

export interface Strafe {
  /** Metres a second on the ground, how fast it gets there, and how fast it stops. */
  run: number; accel: number; friction: number;
  /**
   * In the air a push only counts up to `cap` metres a second along its own direction, `push` metres a second each second. So holding left or right
   * bends the flight until it goes where you look, and turning smoothly with it makes speed. Looking into a ramp climbs it, looking away sinks.
   */
  cap: number; push: number;
  /** Metres. */
  jump: number; radius: number; height: number;
  /** Surfaces steeper than this can't be stood on, only surfed. It's the upward part of their normal. */
  steep: number;
}
export const STRAFE: Strafe = { run: 6.4, accel: 10, friction: 4.6, cap: 0.8, push: 400, jump: 1.45, radius: 0.4, height: 1.8, steep: 0.7 };
/** Kept between the body and what it touches, so that the next cast starts outside of it. */
const SKIN = 0.002;
const TURN = { x: 0, y: 0, z: 0, w: 1 };
const DOWN = { x: 0, y: -1, z: 0 };

/**
 * Momentum movement, as in surf and bunny hop maps: no top speed, steering in the air by strafing into a turn, sliding on
 * steep ramps without friction, and jumps that keep all speed when the next one comes at once. Use walker.ts for anyone who simply walks.
 */
export class Strafer {
  /** The middle of the body, now and one step ago. */
  readonly at = new THREE.Vector3();
  readonly was = new THREE.Vector3();
  /** Where the feet are. Read it, and copy it before changing it. */
  readonly feet = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  grounded = false;
  /** Which way the ramp it's sliding on faces. Only meaningful while `surfing`. */
  readonly face = new THREE.Vector3(0, 1, 0);
  surfing = false;
  /** How fast the last landing was, and whether it jumped, for one step. */
  landed = 0;
  jumped = false;
  readonly is: Strafe;
  private physics: Physics;
  private shape: RAPIER.Capsule;
  private planes = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  private start = new THREE.Vector3();
  private crease = new THREE.Vector3();

  constructor(physics: Physics, feet: Vec, is: Strafe = STRAFE) {
    (this.physics = physics, this.is = is);
    this.shape = new RAPIER.Capsule(is.height / 2 - is.radius, is.radius);
    this.place(feet);
  }
  /** Speed over the ground, which is the one that counts. */
  get speed() { return Math.hypot(this.velocity.x, this.velocity.z); }
  place(feet: Vec, velocity: Vec = { x: 0, y: 0, z: 0 }) {
    (this.at.set(feet.x, feet.y + this.is.height / 2 + SKIN, feet.z), this.was.copy(this.at), this.velocity.copy(velocity), this.feet.set(feet.x, feet.y + SKIN, feet.z));
    this.grounded = this.surfing = this.jumped = false;
  }

  /** x and z say which way in the world, up to 1 long. Holding jump hops again on every landing. */
  step(seconds: number, want: { x: number; z: number; jump?: boolean }) {
    const v = this.velocity, half = (-this.physics.world.gravity.y * seconds) / 2, { is } = this;
    this.was.copy(this.at);
    (this.landed = 0, this.jumped = this.grounded && Boolean(want.jump));
    // The jump comes before friction, so a hop that's on time costs nothing.
    if (this.jumped) (v.y = Math.sqrt(2 * -this.physics.world.gravity.y * is.jump), (this.grounded = false));
    const size = Math.hypot(want.x, want.z), k = size > 1 ? 1 / size : 1, x = want.x * k, z = want.z * k, wish = Math.min(1, size);
    if (this.grounded) {
      const speed = this.speed, left = speed && Math.max(0, speed - Math.max(speed, 2) * is.friction * seconds) / speed;
      (v.x *= left, v.z *= left);
      this.add(x, z, wish * is.run, is.accel * is.run * wish * seconds, size);
    } else {
      this.add(x, z, wish * is.cap, is.push * wish * seconds, size);
      v.y -= half;
    }
    this.surfing = false;
    this.slide(seconds);
    if (!this.grounded) v.y -= half;
    this.feel();
    this.feet.set(this.at.x, this.at.y - is.height / 2, this.at.z);
  }

  private add(x: number, z: number, top: number, most: number, size: number) {
    if (size < 1e-3) return;
    const l = Math.hypot(x, z), room = top - (this.velocity.x * x + this.velocity.z * z) / l;
    if (room <= 0) return;
    const by = Math.min(room, most) / l;
    (this.velocity.x += x * by, this.velocity.z += z * by);
  }
  private cast(way: Vec, far: number) {
    return this.physics.world.castShape(this.at, TURN, way, this.shape, 0, far, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(LAYER.player, LAYER.world));
  }
  /** Moves, and gives up only the speed that goes into what it meets. */
  private slide(seconds: number) {
    const v = this.velocity, { planes } = this;
    this.start.copy(v);
    let left = seconds, met = 0;
    for (let tries = 0; tries < 6 && left > 1e-6 && v.lengthSq() > 1e-8; tries++) {
      const hit = this.cast(v, left);
      if (!hit) return void this.at.addScaledVector(v, left);
      const n = hit.normal1 as THREE.Vector3;
      this.at.addScaledVector(v, hit.time_of_impact).addScaledVector(n, SKIN);
      left -= hit.time_of_impact;
      if (n.y > 0.05 && n.y < this.is.steep) (this.surfing = true, this.face.copy(n));
      // The next piece of a ramp that bends is the same ramp. Taken for another wall, the seam would catch the rider and cost all speed.
      let same = 0;
      while (same < met && planes[same].dot(n) < 0.97) same++;
      if (same === planes.length) return;
      planes[same].copy(n);
      if (same === met) met++;
      this.clip(met);
    }
  }
  private clip(met: number) {
    const v = this.velocity, { planes } = this, free = () => { for (let i = 0; i < met; i++) if (v.dot(planes[i]) < -1e-3) return false; return true; };
    for (let i = met - 1; i >= 0; i--) {
      const into = v.dot(planes[i]);
      if (into < 0) v.addScaledVector(planes[i], -into);
    }
    if (free()) return;
    // Between two that face each other there's only the line where they meet.
    for (let a = 0; a < met; a++) for (let b = a + 1; b < met; b++) {
      this.crease.crossVectors(planes[a], planes[b]).normalize();
      v.copy(this.crease).multiplyScalar(this.crease.dot(this.start));
      if (free()) return;
    }
    v.set(0, 0, 0);
  }
  /** Whether there's something to stand on right underneath. */
  private feel() {
    const v = this.velocity, falling = -v.y, was = this.grounded;
    this.grounded = false;
    if (v.y > 2.5) return;
    const hit = this.cast(DOWN, was ? 0.25 : 0.04);
    if (!hit || hit.normal1.y < this.is.steep) return;
    (this.grounded = true, (this.at.y -= hit.time_of_impact - SKIN), (v.y = 0));
    if (!was) this.landed = Math.max(0.01, falling);
  }
}
