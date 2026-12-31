import * as THREE from "three";

export interface PlaneKind { /** Metres a second. */ slow: number; cruise: number; fast: number; /** Radians a second. */ roll: number; pitch: number; yaw: number }
export const PLANE: PlaneKind = { slow: 24, cruise: 38, fast: 62, roll: 2.8, pitch: 1.35, yaw: 0.55 };

/** An aircraft anyone can fly: it turns where it leans, and levels out when you let go. */
export class Plane {
  readonly position = new THREE.Vector3();
  readonly turn = new THREE.Quaternion();
  speed: number;
  private before = { position: new THREE.Vector3(), turn: new THREE.Quaternion() };
  private rate = new THREE.Vector3();
  readonly is: PlaneKind;
  constructor(is: PlaneKind = PLANE) { (this.is = is, this.speed = is.cruise); }

  get forward() { return new THREE.Vector3(0, 0, -1).applyQuaternion(this.turn); }
  /** How far it leans, right positive. */
  get bank() { return Math.asin(THREE.MathUtils.clamp(-new THREE.Vector3(1, 0, 0).applyQuaternion(this.turn).y, -1, 1)); }

  /** `x` leans right; `y` climbs. `gas` is -1 (slow) to 1 (fast). */
  step(seconds: number, { x, y, gas = 0, help = true }: { x: number; y: number; gas?: number; /** Levels out by itself, and won't loop. */ help?: boolean }) {
    (this.before.position.copy(this.position), this.before.turn.copy(this.turn));
    const { is } = this, bank = this.bank, level = help && Math.abs(x) < 0.05;
    const climb = Math.asin(THREE.MathUtils.clamp(this.forward.y, -1, 1));
    if (help) y *= THREE.MathUtils.clamp(((y > 0 ? 0.75 - climb : climb + 0.95)) * 4, 0, 1); // steep, but never over the top
    const goal = new THREE.Vector3(y * is.pitch - (help && !y ? climb * 0.5 : 0), 0, -(level ? -bank * 1.6 : x * is.roll * (help && Math.abs(bank) > 1.15 && Math.sign(bank) === Math.sign(x) ? 0.12 : 1)));
    this.rate.lerp(goal, 1 - Math.exp(-5.5 * seconds));
    this.turn.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(this.rate.x * seconds, 0, this.rate.z * seconds)));
    this.turn.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.sin(bank) * is.yaw * 1.9 * seconds)).normalize();
    const want = gas > 0 ? THREE.MathUtils.lerp(is.cruise, is.fast, gas) : THREE.MathUtils.lerp(is.cruise, is.slow, -gas);
    this.speed += (want - this.speed) * (1 - Math.exp(-1.1 * seconds)) - this.forward.y * 9 * seconds; // climbing costs speed, diving gives it
    this.speed = THREE.MathUtils.clamp(this.speed, is.slow * 0.8, is.fast * 1.25);
    this.position.addScaledVector(this.forward, this.speed * seconds);
  }
  /** Moves it on without turning it, for when it's on its wheels. */
  roll(seconds: number) { (this.before.position.copy(this.position), this.before.turn.copy(this.turn), this.rate.set(0, 0, 0), this.position.addScaledVector(this.forward, this.speed * seconds)); }
  /** Call it in draw(). */
  show(object: THREE.Object3D, alpha: number) { (object.position.lerpVectors(this.before.position, this.position, alpha), object.quaternion.slerpQuaternions(this.before.turn, this.turn, alpha)); }
  place(at: THREE.Vector3, heading: number) {
    (this.position.copy(at), this.turn.setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading), this.rate.set(0, 0, 0), (this.speed = this.is.cruise));
    (this.before.position.copy(at), this.before.turn.copy(this.turn));
  }
}
