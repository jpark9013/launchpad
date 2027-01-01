import * as THREE from "three";
import type { Actor } from "@/engine/art";
import { STRAFE } from "@/engine/strafe";

const UP = new THREE.Vector3(0, 1, 0);
/** How much of a ramp's tilt the body takes on. The legs make up for the rest, so both soles lie on the face. */
const LEAN = 0.62;
/** Seconds without touching anything that are only a bump, and seconds on the ground that are only a hop. */
const BUMP = 0.12, HOP = 0.14;
/** In the model's own metres: how high its hips are, how far one foot stands before the other on a ramp, and the most a leg gives. */
const HIPS = 0.18, STANCE = 0.05, GIVE = 0.11;
const near = (rate: number, seconds: number) => 1 - Math.exp(-rate * seconds);
// Shared by all of them, so that drawing a frame makes nothing new.
const TO = new THREE.Vector3(), LEG = new THREE.Vector3(), TOP = new THREE.Vector3(), TURN = new THREE.Quaternion(), STRAIGHT = new THREE.Quaternion();

/** What someone does, as far as it shows. */
export type Does = "stand" | "air" | "ramp";

/** Someone else on the map, drawn the way people ride: leaning with the ramp with both feet on it, legs pulled up in the air, and sinking in when they land. */
export class Figure {
  readonly object: THREE.Object3D;
  /** With where the animation has them, as they're moved from there afterwards. */
  private legs: { bone: THREE.Object3D; at: THREE.Vector3; turn: THREE.Quaternion }[];
  private scale: number;
  private up = new THREE.Vector3(0, 1, 0);
  /** From the lowest point of the body to where it touches the ramp. */
  private beside = new THREE.Vector3();
  private face = new THREE.Vector3(0, 1, 0);
  private does: Does = "stand";
  /** Seconds since it touched anything, and since it's been standing. */
  private flown = 0;
  private stood = 1;
  /** How far the legs are pulled up, and how firmly they stand on a ramp, from 0 to 1. */
  private tuck = 0;
  private plant = 0;
  private sunk = 0;
  private sinking = 0;
  private fell = 0;
  private yaw = 0;
  private height = 0;

  constructor(private actor: Actor) {
    this.object = actor.object;
    this.legs = ["leg-left", "leg-right"].flatMap((name) => { const bone = this.object.getObjectByName(name); return bone ? [{ bone, at: bone.position.clone(), turn: bone.quaternion.clone() }] : []; });
    this.scale = this.object.children[0].scale.y;
  }

  /** `feet` is the lowest point of the body, `face` the ramp's normal, and `ground` what to play while it stands. Call it in draw(), also while it's hidden. */
  update(feet: THREE.Vector3, yaw: number, now: Does, face: THREE.Vector3, ground: string, seconds: number) {
    const { object, legs, up, beside } = this;
    if (seconds > 0) {
      const fall = (feet.y - this.height) / seconds, was = this.does, turning = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)) / seconds;
      (this.flown = now === "air" ? this.flown + seconds : 0, this.stood = now === "stand" ? this.stood + seconds : 0);
      if (now === "ramp") this.face.copy(face);
      this.does = now !== "air" ? now : this.flown < BUMP ? was : "air";
      // The harder it came down, the deeper it sinks. A spring brings it back.
      if (was === "air" && now !== "air") this.sinking = Math.min(3.2, Math.max(0.6, -this.fell * 0.2));
      this.fell = THREE.MathUtils.clamp(fall, -30, 30);
      for (let left = Math.min(seconds, 0.1); left > 0; left -= 0.01) { const by = Math.min(left, 0.01); (this.sinking -= (this.sunk * 260 + this.sinking * 22) * by, this.sunk += this.sinking * by); }
      const ramp = this.does === "ramp", air = this.does === "air";
      if (ramp) TO.copy(UP).lerp(this.face, LEAN);
      else { const bank = air ? THREE.MathUtils.clamp(turning * -0.07, -0.3, 0.3) : 0; TO.set(Math.cos(yaw) * bank, 1, -Math.sin(yaw) * bank); } // into the turn
      up.lerp(TO.normalize(), near(ramp ? 16 : 7, seconds)).normalize();
      if (ramp) TO.copy(UP).sub(this.face).multiplyScalar(STRAFE.radius); else TO.set(0, 0, 0);
      beside.lerp(TO, near(ramp ? 30 : 9, seconds));
      this.tuck += ((air ? 1 : 0) - this.tuck) * near(air ? 7 : 20, seconds);
      this.plant += (Number(ramp) - this.plant) * near(ramp ? 22 : 9, seconds);
    }
    (this.yaw = yaw, this.height = feet.y);
    object.position.copy(feet).add(beside);
    object.quaternion.setFromUnitVectors(UP, up).multiply(TURN.setFromAxisAngle(UP, yaw + Math.PI));
    const low = 1 - THREE.MathUtils.clamp(this.sunk, -0.04, 0.22), wide = 1 + (1 - low) / 2;
    object.scale.set(wide, low, wide);
    if (!object.visible) return;
    // Animations only write what changes, so the legs go back to where they had them first.
    for (const { bone, at, turn } of legs) (bone.position.copy(at), bone.quaternion.copy(turn));
    const hop = this.does === "stand" && this.stood < HOP && ground !== "idle";
    (this.actor.loop(this.does === "ramp" ? "crouch" : this.does === "air" || hop ? "jump" : ground), this.actor.update(seconds));
    TOP.copy(UP).applyQuaternion(object.quaternion);
    for (const { bone, at, turn } of legs) {
      (at.copy(bone.position), turn.copy(bone.quaternion));
      bone.position.y += this.tuck * 0.05;
      if (this.plant < 0.01) continue;
      // Each leg gets as long as the face is far, so the lower one reaches down and the upper one bends.
      const z = Math.sign(at.x) * STANCE;
      LEG.set(at.x * this.scale * wide, 0, z * this.scale * wide).applyQuaternion(object.quaternion);
      const by = THREE.MathUtils.clamp(-LEG.dot(this.face) / (TOP.dot(this.face) * this.scale * low), -GIVE, GIVE);
      (bone.position.lerp(LEG.set(at.x, HIPS + by, z), this.plant), bone.quaternion.slerp(STRAIGHT, this.plant));
    }
  }
}
