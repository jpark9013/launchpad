import * as THREE from "three";
import { groups, LAYER, type Physics, RAPIER, type Vec } from "./physics.ts";

export interface Walk { /** Metres a second. */ speed: number; sprint: number; crouch: number; /** Metres. */ jump: number; radius: number; height: number }
export const WALK: Walk = { speed: 5.2, sprint: 8, crouch: 2.6, jump: 1.25, radius: 0.35, height: 1.75 };
/** Still counts as on the ground this long after an edge, and a jump asked for this long before landing still happens. */
const GRACE = 0.11;
const EARLY = 0.13;

/** Someone on foot: slopes, steps, sprinting, crouching, and jumps that forgive being a little early or late. Used for the player and for enemies. */
export class Walker {
  readonly body: RAPIER.RigidBody;
  readonly velocity = new THREE.Vector3();
  grounded = false;
  crouching = false;
  /** How fast the last landing was, for one step. */
  landed = 0;
  private collider: RAPIER.Collider;
  private legs: RAPIER.KinematicCharacterController;
  private air = 0;
  private asked = 1;
  private physics: Physics;
  readonly is: Walk;
  private layer: number;

  constructor(physics: Physics, at: Vec, is: Walk = WALK, layer: number = LAYER.player) {
    (this.physics = physics, this.is = is, this.layer = layer);
    const { world } = physics;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(at.x, at.y + is.height / 2, at.z));
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(is.height / 2 - is.radius, is.radius).setCollisionGroups(groups(layer)), this.body);
    this.legs = world.createCharacterController(0.02);
    this.legs.enableAutostep(0.42, 0.15, false);
    this.legs.enableSnapToGround(0.35);
    this.legs.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    this.legs.setMinSlopeSlideAngle((58 * Math.PI) / 180);
    this.legs.setNormalNudgeFactor(0.01);
    this.legs.setApplyImpulsesToDynamicBodies(true);
    this.legs.setCharacterMass(70);
  }
  /** Says who a ray has hit when it hits this one. */
  own(owner: unknown) { this.physics.own(this.collider, owner); }

  /** Where the feet are. */
  get feet() { const p = this.body.translation(); return new THREE.Vector3(p.x, p.y - this.tall / 2, p.z); }
  get eyes() { const p = this.body.translation(); return new THREE.Vector3(p.x, p.y + this.tall / 2 - 0.13, p.z); }
  get tall() { return this.crouching ? this.is.height * 0.62 : this.is.height; }

  /** x and z say which way in the world, up to 1 long. */
  step(seconds: number, want: { x: number; z: number; sprint?: boolean; crouch?: boolean; jump?: boolean; /** Lets go of a jump early. */ holding?: boolean }) {
    this.stoop(want.crouch ?? false);
    const top = this.crouching ? this.is.crouch : want.sprint ? this.is.sprint : this.is.speed;
    const grip = this.grounded ? 14 : 3.2, k = 1 - Math.exp(-grip * seconds), v = this.velocity;
    (v.x += (want.x * top - v.x) * k, v.z += (want.z * top - v.z) * k);
    const g = -this.physics.world.gravity.y;
    this.air = this.grounded ? 0 : this.air + seconds;
    this.asked = want.jump ? 0 : this.asked + seconds;
    if (this.asked < EARLY && this.air < GRACE) (v.y = Math.sqrt(2 * g * this.is.jump), (this.air = this.asked = 1), (this.grounded = false));
    else v.y = this.grounded ? -2 : v.y - g * seconds * (v.y < 0 ? 1.25 : want.holding === false ? 1.9 : 1);
    v.y = Math.max(v.y, -45);

    this.legs.computeColliderMovement(this.collider, { x: v.x * seconds, y: v.y * seconds, z: v.z * seconds }, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(this.layer, LAYER.world | LAYER.thing | (this.layer === LAYER.player ? LAYER.enemy : LAYER.player)));
    const m = this.legs.computedMovement(), was = this.grounded, falling = v.y;
    this.grounded = this.legs.computedGrounded() && v.y <= 0;
    this.landed = this.grounded && !was ? -falling : 0;
    if (v.y > 0 && m.y < v.y * seconds * 0.5) v.y = 0; // a ceiling
    // A wall takes the speed that went into it. A slope doesn't.
    const climbs = m.y > seconds * 0.5;
    if (!climbs && Math.abs(m.x) < Math.abs(v.x * seconds) * 0.6) v.x = m.x / seconds;
    if (!climbs && Math.abs(m.z) < Math.abs(v.z * seconds) * 0.6) v.z = m.z / seconds;
    const p = this.body.translation();
    const to = { x: p.x + m.x, y: p.y + m.y, z: p.z + m.z };
    // In some directions, 45 degrees among them, Rapier lets a walker sink into flat ground. Its middle is never lower than what it stands on.
    const under = this.physics.ray(to, { x: 0, y: -1, z: 0 }, this.tall / 2, { hits: LAYER.world, not: this.body });
    if (under && under.distance > 0) (to.y += this.tall / 2 - under.distance, (this.grounded = v.y <= 0));
    this.body.setNextKinematicTranslation(to);
  }
  /** Puts the feet somewhere else at once. */
  place(at: Vec) {
    const p = { x: at.x, y: at.y + this.tall / 2 + 0.02, z: at.z };
    (this.body.setTranslation(p, true), this.body.setNextKinematicTranslation(p), this.velocity.set(0, 0, 0), this.physics.jump(this.body));
  }
  dispose() { (this.physics.world.removeCharacterController(this.legs), this.physics.remove(this.body)); }

  private stoop(down: boolean) {
    if (down === this.crouching) return;
    // Nobody stands up into a ceiling.
    if (!down && this.physics.ray(this.body.translation(), { x: 0, y: 1, z: 0 }, this.is.height - this.tall / 2, { hits: LAYER.world })) return;
    const before = this.tall;
    this.crouching = down;
    this.collider.setHalfHeight(Math.max(0.01, this.tall / 2 - this.is.radius));
    const p = this.body.translation(), q = { x: p.x, y: p.y + (this.tall - before) / 2, z: p.z };
    (this.body.setTranslation(q, true), this.body.setNextKinematicTranslation(q));
    this.physics.world.propagateModifiedBodyPositionsToColliders(); // or the taller shape starts out inside the floor, and falls through it
  }
}
