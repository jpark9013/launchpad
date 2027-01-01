import * as THREE from "three";
import { LAYER, type Physics } from "./physics";

const ease = (rate: number, seconds: number) => 1 - Math.exp(-rate * seconds);
const UP = new THREE.Vector3(0, 1, 0);

/** Kicks and shakes that die away by themselves. Set `calm` from the settings: some people get sick from them. */
export class Shake {
  calm = false;
  private power = 0;
  private time = 0;
  add(power: number) { this.power = Math.min(1, this.power + power); }
  apply(camera: THREE.Camera, seconds: number) {
    this.time += seconds;
    this.power = Math.max(0, this.power - seconds * 1.7);
    if (this.calm || !this.power) return;
    const p = this.power * this.power * 0.06, t = this.time * 38;
    camera.rotateX(Math.sin(t * 1.1) * p);
    camera.rotateY(Math.sin(t * 1.7 + 2) * p);
    camera.rotateZ(Math.sin(t * 1.3 + 4) * p);
  }
}

/** Through the character's eyes. Turn it with look(), and aim along `forward`. */
export class FirstPerson {
  yaw = 0;
  pitch = 0;
  /** Degrees. Aiming down the sights lowers it, sprinting raises it. */
  fov = 75;
  readonly shake = new Shake();
  private kick = 0;
  private bob = 0;
  private lean = 0;
  private dip = 0;
  private height: number | null = null;
  constructor(private camera: THREE.PerspectiveCamera) { camera.rotation.order = "YXZ"; }

  look(l: { x: number; y: number }) {
    this.yaw -= l.x;
    this.pitch = THREE.MathUtils.clamp(this.pitch + l.y, -1.5, 1.5);
  }
  /** Upward kick of a weapon, in radians. Most of it comes back by itself. */
  recoil(up: number, side = 0) { (this.kick += up, (this.yaw += side)); }
  land(speed: number) { this.dip = Math.min(0.28, speed * 0.018); }
  get forward() { return new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch + this.kick), Math.sin(this.pitch + this.kick), -Math.cos(this.yaw) * Math.cos(this.pitch + this.kick)); }
  /** Turns the stick into a direction in the world. */
  heading(move: { x: number; y: number }) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    return { x: move.x * c - move.y * s, z: -move.x * s - move.y * c };
  }
  /** Call it in draw(). `pace` is how fast the feet move, for the bob. Without `steps` the eyes follow the height exactly, for someone who falls or slides. */
  update(eyes: THREE.Vector3, seconds: number, { pace = 0, side = 0, fov = this.fov, steps = true } = {}) {
    const calm = this.shake.calm;
    this.kick *= Math.exp(-9 * seconds);
    this.dip *= Math.exp(-9 * seconds);
    this.bob += pace * seconds * 1.75;
    this.lean += (side * -0.014 - this.lean) * ease(9, seconds);
    this.height = this.height === null || !steps || Math.abs(this.height - eyes.y) > 1.2 ? eyes.y : this.height + (eyes.y - this.height) * ease(22, seconds); // steps and stooping
    const sway = calm ? 0 : Math.min(1, pace / 6) * 0.035;
    this.camera.position.set(eyes.x + Math.cos(this.yaw) * Math.sin(this.bob) * sway * 0.6, this.height - Math.abs(Math.cos(this.bob)) * sway - this.dip, eyes.z - Math.sin(this.yaw) * Math.sin(this.bob) * sway * 0.6);
    this.camera.rotation.set(this.pitch + this.kick, this.yaw, calm ? 0 : this.lean);
    if (Math.abs(this.camera.fov - fov) > 0.05) (this.camera.fov += (fov - this.camera.fov) * ease(12, seconds), this.camera.updateProjectionMatrix());
    this.shake.apply(this.camera, seconds);
  }
}

/** Behind and above something that moves: a car, a runner, a ball. It keeps out of walls. */
export class Chase {
  readonly shake = new Shake();
  /** Extra angles from looking around with the mouse, the right stick or a finger. */
  yaw = 0;
  pitch = 0;
  private at = new THREE.Vector3();
  private aim = new THREE.Vector3();
  private heading: number | null = null;
  constructor(private camera: THREE.PerspectiveCamera, private physics: Physics | null, public is = { back: 6.5, up: 2.6, ahead: 3, fov: 62, follow: 6, returns: true }) {}

  look(l: { x: number; y: number }) { (this.yaw -= l.x, (this.pitch = THREE.MathUtils.clamp(this.pitch - l.y, -0.5, 1.1))); }
  /** `heading` is the way it faces, in radians round the up axis (0 looks along -z). `speed` widens the view. */
  update(target: THREE.Vector3, heading: number, seconds: number, speed = 0) {
    if (this.heading === null) (this.heading = heading, this.at.set(0, 0, 0));
    const turn = Math.atan2(Math.sin(heading - this.heading), Math.cos(heading - this.heading));
    this.heading += turn * ease(this.is.follow, seconds);
    if (this.is.returns) (this.yaw *= Math.exp(-1.6 * seconds), (this.pitch *= Math.exp(-1.6 * seconds)));
    const round = this.heading + this.yaw, far = Math.hypot(this.is.back, this.is.up), tilt = Math.atan2(this.is.up, this.is.back) + this.pitch;
    const back = new THREE.Vector3(Math.sin(round) * Math.cos(tilt), Math.sin(tilt), Math.cos(round) * Math.cos(tilt));
    const from = target.clone().addScaledVector(UP, 0.9);
    const wall = this.physics?.ray(from, back, far + 0.3, { hits: LAYER.world });
    const goal = from.clone().addScaledVector(back, Math.max(0.8, Math.min(far, (wall?.distance ?? Infinity) - 0.3)));
    if (!this.at.lengthSq() || this.at.distanceTo(goal) > far * 4) this.at.copy(goal);
    this.at.lerp(goal, wall ? ease(30, seconds) : ease(16, seconds));
    this.aim.copy(target).addScaledVector(UP, 1.1).add(new THREE.Vector3(-Math.sin(this.heading), 0, -Math.cos(this.heading)).multiplyScalar(this.is.ahead));
    this.camera.position.copy(this.at);
    this.camera.lookAt(this.aim);
    const fov = this.is.fov + (this.shake.calm ? 0 : Math.min(18, speed * 0.42));
    if (Math.abs(this.camera.fov - fov) > 0.05) (this.camera.fov += (fov - this.camera.fov) * ease(4, seconds), this.camera.updateProjectionMatrix());
    this.shake.apply(this.camera, seconds);
  }
  reset() { (this.heading = null, this.at.set(0, 0, 0), (this.yaw = this.pitch = 0)); }
}

/** Behind an aircraft. It rolls along a little, so a turn feels like one without making anyone sick. */
export class Flight {
  readonly shake = new Shake();
  private at: THREE.Vector3 | null = null;
  private turn = new THREE.Quaternion();
  constructor(private camera: THREE.PerspectiveCamera, public is = { back: 11, up: 3.2, roll: 0.35, fov: 64 }) {}
  update(target: THREE.Object3D, seconds: number, speed = 0) {
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(target.quaternion);
    const up = new THREE.Vector3(0, 1, 0).lerp(new THREE.Vector3(0, 1, 0).applyQuaternion(target.quaternion), this.is.roll).normalize();
    const goal = target.position.clone().addScaledVector(forward, -this.is.back).addScaledVector(up, this.is.up);
    if (!this.at || this.at.distanceTo(goal) > 80) this.at = goal.clone();
    this.at.lerp(goal, ease(7, seconds));
    this.camera.position.copy(this.at);
    const to = new THREE.Matrix4().lookAt(this.at, target.position.clone().addScaledVector(forward, 30), up);
    this.turn.setFromRotationMatrix(to);
    this.camera.quaternion.slerp(this.turn, ease(12, seconds));
    const fov = this.is.fov + (this.shake.calm ? 0 : Math.min(16, speed * 0.16));
    if (Math.abs(this.camera.fov - fov) > 0.05) (this.camera.fov += (fov - this.camera.fov) * ease(3, seconds), this.camera.updateProjectionMatrix());
    this.shake.apply(this.camera, seconds);
  }
  reset() { this.at = null; }
}
