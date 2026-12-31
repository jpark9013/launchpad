import * as THREE from "three";
import { groups, LAYER, type Physics, RAPIER, type Vec } from "./physics.ts";

export interface CarKind {
  /** Metres a second it tops out at, and how hard it pulls. */
  top: number; pull: number; brake: number;
  /** Sideways hold of the tyres, and what's left of it with the handbrake on. */
  grip: number; slide: number;
  /** Most the front wheels turn, in radians, standing still. It gets less with speed. */
  steer: number; mass: number;
}
export const CAR: CarKind = { top: 34, pull: 17, brake: 30, grip: 9, slide: 2.1, steer: 0.62, mass: 900 };
export interface Drive { gas: number; /** Right is positive. */ steer: number; hand?: boolean; boost?: number }

/** A car that's fun before it's realistic: real suspension and ramps, but it wants to go where it's pointed, and the handbrake lets the back out. */
export class Car {
  readonly body: RAPIER.RigidBody;
  /** Forward metres a second, negative in reverse. */
  speed = 0;
  /** How far it's sliding sideways, in metres a second. */
  slip = 0;
  /** Wheels on the ground, 0 to 4. */
  wheels = 0;
  /** Seconds in the air. */
  air = 0;
  steering = 0;
  /** What it's driving on: 1 is road, and less is looser and slower. Set it each step if there's grass, sand or ice. */
  ground = 1;
  private rig: RAPIER.DynamicRayCastVehicleController;
  private spin = 0;
  private springs: number[] = [0, 0, 0, 0];
  private physics: Physics;
  is: CarKind;
  private size: Vec;
  private radius: number;

  /** `size` is the body's whole width, height and length; the wheels go near its corners. */
  constructor(physics: Physics, at: Vec, heading: number, is: CarKind = CAR, size: Vec = { x: 1.5, y: 0.8, z: 2.7 }, radius = 0.32) {
    (this.physics = physics, this.is = is, this.size = size, this.radius = radius);
    const { world } = physics;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(at.x, at.y + radius + size.y / 2 + 0.15, at.z).setRotation(facing(heading)).setLinearDamping(0.05).setAngularDamping(1.4).setCanSleep(false));
    const shell = RAPIER.ColliderDesc.roundCuboid(size.x / 2 - 0.1, size.y / 2 - 0.1, size.z / 2 - 0.1, 0.1).setMass(0.01).setFriction(0.15).setRestitution(0.15).setCollisionGroups(groups(LAYER.thing));
    physics.own(world.createCollider(shell, this.body), this);
    // The weight sits low, or every kerb turns it over.
    this.body.setAdditionalMassProperties(is.mass, { x: 0, y: -size.y * 0.55, z: 0 }, { x: is.mass * 1.0, y: is.mass * 1.1, z: is.mass * 0.6 }, { x: 0, y: 0, z: 0, w: 1 }, true);
    this.rig = world.createVehicleController(this.body);
    for (const [x, z] of this.corners) this.rig.addWheel({ x, y: -size.y / 2 + 0.12, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, 0.34, radius);
    for (let i = 0; i < 4; i++) {
      (this.rig.setWheelSuspensionStiffness(i, 34), this.rig.setWheelSuspensionCompression(i, 4.2), this.rig.setWheelSuspensionRelaxation(i, 5.2));
      (this.rig.setWheelMaxSuspensionTravel(i, 0.3), this.rig.setWheelMaxSuspensionForce(i, is.mass * 60), this.rig.setWheelFrictionSlip(i, 0.001), this.rig.setWheelSideFrictionStiffness(i, 0));
    }
  }
  /** Front left, front right, back left, back right. */
  private get corners(): [number, number][] { const x = this.size.x / 2 - 0.12, z = this.size.z / 2 - 0.45; return [[-x, -z], [x, -z], [-x, z], [x, z]]; }
  get heading() { const f = this.way(0, 0, -1); return Math.atan2(-f.x, -f.z); }
  get upright() { return this.way(0, 1, 0).y; }
  /** Its middle, on the ground. */
  get position() { const p = this.body.translation(); return new THREE.Vector3(p.x, p.y - this.size.y / 2 - this.radius, p.z); }
  private way(x: number, y: number, z: number) { return new THREE.Vector3(x, y, z).applyQuaternion(this.body.rotation() as THREE.Quaternion); }

  /** Before physics.step(). */
  step(seconds: number, { gas, steer, hand = false, boost = 0 }: Drive) {
    this.rig.updateVehicle(seconds, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(0xffff, LAYER.world));
    this.wheels = [0, 1, 2, 3].filter((i) => this.rig.wheelIsInContact(i)).length;
    for (let i = 0; i < 4; i++) this.springs[i] = this.rig.wheelSuspensionLength(i) ?? 0.34;
    const { body, is } = this, forward = this.way(0, 0, -1), right = this.way(1, 0, 0), up = this.way(0, 1, 0);
    const v = new THREE.Vector3().copy(body.linvel()), turn = new THREE.Vector3().copy(body.angvel());
    this.speed = v.dot(forward);
    this.slip = v.dot(right);
    const fast = Math.min(1, Math.abs(this.speed) / is.top), hold = this.wheels / 4;
    this.steering += (steer - this.steering) * (1 - Math.exp(-(Math.abs(steer) > Math.abs(this.steering) ? 9 : 14) * seconds));
    this.air = this.wheels ? 0 : this.air + seconds;
    if (this.wheels) {
      const top = is.top * (1 + boost * 0.35) * (0.45 + 0.55 * this.ground), stopping = gas * this.speed < -0.5;
      const push = stopping ? gas * is.brake : gas * is.pull * (1 + boost) * Math.max(0, 1 - Math.max(0, this.speed * Math.sign(gas) / (gas < 0 ? is.top * 0.3 : top)) ** 2);
      const over = Math.max(0, Math.abs(this.speed) - top) * 1.2; // too fast for what's under it
      const roll = over ? -Math.sign(this.speed) * over : gas ? 0 : -Math.sign(this.speed) * Math.min(Math.abs(this.speed) / seconds, 3.5);
      const grip = (0.35 + 0.65 * this.ground) * (hand ? is.slide : is.grip) * (!hand && Math.abs(this.slip) > 6 ? 0.55 : 1); // once it's sliding, it slides for a bit
      const change = forward.clone().multiplyScalar((push + roll - (hand ? Math.sign(this.speed) * Math.min(6, Math.abs(this.speed) * 2) : 0)) * seconds);
      change.addScaledVector(right, -this.slip * (1 - Math.exp(-grip * seconds)));
      // What the tyres take from the slide goes partly into speed, so a good drift isn't a punishment.
      change.addScaledVector(forward, Math.abs(this.slip) * (1 - Math.exp(-grip * seconds)) * 0.45 * Math.sign(this.speed || 1) * Number(gas > 0));
      body.applyImpulse(change.multiplyScalar(is.mass * hold), true);
      const angle = this.steering * is.steer * (1 - 0.62 * fast), length = this.size.z - 0.9;
      const want = -(this.speed / length) * Math.tan(angle) * (hand ? 1.35 : 1), limit = 2.9;
      const yaw = turn.dot(up), next = yaw + (THREE.MathUtils.clamp(want, -limit, limit) - yaw) * (1 - Math.exp(-(hand ? 5 : 10) * seconds)) * hold;
      turn.addScaledVector(up, next - yaw);
      body.setAngvel(turn, true);
      body.applyImpulse(up.clone().multiplyScalar(-is.mass * fast * fast * 7 * seconds), true); // pressed to the road at speed
    } else {
      // In the air it can be nudged, and rights itself for the landing.
      turn.addScaledVector(up, -this.steering * 2.4 * seconds);
      turn.add(up.clone().cross(new THREE.Vector3(0, 1, 0)).multiplyScalar(5 * seconds));
      body.setAngvel(turn, true);
    }
    this.spin -= (this.speed * seconds) / this.radius;
  }

  /** Moves the wheels of a model that stands on its own middle and faces +z, as those in the asset kit do: the parts for front left, front right, back left and back right, and how high each sits. Call it in draw(). */
  dress(wheels: (THREE.Object3D | undefined)[], rest: number[]) {
    wheels.forEach((w, i) => {
      if (!w) return;
      w.position.y = rest[i] + (0.12 - this.springs[i]) / (w.parent?.getWorldScale(new THREE.Vector3()).y || 1);
      w.rotation.set(-this.spin, i < 2 ? -this.steering * this.is.steer : 0, 0, "YXZ");
    });
  }
  /** Back on its wheels somewhere, standing still. */
  place(at: Vec, heading: number) {
    (this.body.setTranslation({ x: at.x, y: at.y + this.radius + this.size.y / 2 + 0.2, z: at.z }, true), this.body.setRotation(facing(heading), true));
    (this.body.setLinvel({ x: 0, y: 0, z: 0 }, true), this.body.setAngvel({ x: 0, y: 0, z: 0 }, true), this.physics.jump(this.body));
    this.steering = this.speed = this.slip = 0;
  }
  dispose() { (this.physics.world.removeVehicleController(this.rig), this.physics.remove(this.body)); }
}
const facing = (heading: number) => ({ x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) });
