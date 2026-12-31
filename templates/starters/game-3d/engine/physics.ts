import RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";

export type Vec = { x: number; y: number; z: number };
/** Which layer something is in, and which it bumps into. */
export const LAYER = { world: 0x0001, player: 0x0002, enemy: 0x0004, thing: 0x0008, sensor: 0x0010 } as const;
export const groups = (is: number, hits = 0xffff) => (is << 16) | hits;

export interface Hit { distance: number; point: THREE.Vector3; normal: THREE.Vector3; /** Whatever was given to own(). */ owner: unknown }

/** Started once for the whole page. A second start swaps the memory under everything the first one made, and it breaks. */
let ready: Promise<void> | undefined;

/** Rules that import only this, walker.ts, car.ts and plane.ts also run in plain Node, so a test can play the real game. That's why these name files with .ts. */
/** Rapier with what games keep needing: things that follow their bodies smoothly, rays that say what they hit, and walls from models. */
export class Physics {
  readonly world: RAPIER.World;
  private follow = new Map<number, { body: RAPIER.RigidBody; object: THREE.Object3D; from: THREE.Vector3; turn: THREE.Quaternion }>();
  private owners = new Map<number, unknown>();

  constructor(gravity: number) { this.world = new RAPIER.World({ x: 0, y: gravity, z: 0 }); }
  static async create(gravity = -22) {
    await (ready ??= RAPIER.init());
    return new Physics(gravity);
  }

  step(seconds: number) {
    for (const f of this.follow.values()) (f.from.copy(f.body.translation()), f.turn.copy(f.body.rotation() as THREE.Quaternion));
    this.world.timestep = seconds;
    this.world.step();
  }
  /** Puts every followed object between its last two places. Call it in draw(). */
  blend(alpha: number) {
    const to = new THREE.Quaternion();
    for (const f of this.follow.values()) {
      if (f.body.isSleeping()) continue;
      f.object.position.copy(f.from).lerp(f.body.translation() as THREE.Vector3, alpha);
      f.object.quaternion.copy(f.turn).slerp(to.copy(f.body.rotation() as THREE.Quaternion), alpha);
    }
  }
  /** The object goes where the body goes. */
  attach(body: RAPIER.RigidBody, object: THREE.Object3D) {
    this.follow.set(body.handle, { body, object, from: new THREE.Vector3().copy(body.translation()), turn: new THREE.Quaternion().copy(body.rotation() as THREE.Quaternion) });
    (object.position.copy(body.translation()), object.quaternion.copy(body.rotation() as THREE.Quaternion));
  }
  /** After moving a body by hand, so that it doesn't slide there on screen. */
  jump(body: RAPIER.RigidBody) {
    const f = this.follow.get(body.handle);
    if (f) (f.from.copy(body.translation()), f.turn.copy(body.rotation() as THREE.Quaternion), f.object.position.copy(f.from), f.object.quaternion.copy(f.turn));
  }
  remove(body: RAPIER.RigidBody) {
    for (let i = 0; i < body.numColliders(); i++) this.owners.delete(body.collider(i).handle);
    this.follow.delete(body.handle);
    this.world.removeRigidBody(body);
  }
  /** Says who a collider belongs to, for rays and touches. */
  own(collider: RAPIER.Collider, owner: unknown) { this.owners.set(collider.handle, owner); }
  ownerOf(collider: RAPIER.Collider) { return this.owners.get(collider.handle) ?? null; }

  /** A wall, a floor or a crate that never moves. Sizes are whole, not halves. */
  box(at: Vec, size: Vec, turn = 0) {
    return this.world.createCollider(RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2).setTranslation(at.x, at.y, at.z).setRotation({ x: 0, y: Math.sin(turn / 2), z: 0, w: Math.cos(turn / 2) }).setCollisionGroups(groups(LAYER.world)));
  }
  /** A box around a model as it stands in the scene: cheap, and right for crates, cars and houses. */
  boxAround(object: THREE.Object3D) {
    object.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(object), size = b.getSize(new THREE.Vector3());
    return this.box(b.getCenter(new THREE.Vector3()), size);
  }
  /** The exact shape of a model that stands still: ramps, arches, terrain. */
  shape(object: THREE.Object3D) {
    object.updateMatrixWorld(true);
    const points: number[] = [], faces: number[] = [], v = new THREE.Vector3();
    object.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const p = m.geometry.attributes.position, start = points.length / 3, ix = m.geometry.index;
      for (let i = 0; i < p.count; i++) (v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld), points.push(v.x, v.y, v.z));
      for (let i = 0; i < (ix?.count ?? p.count); i++) faces.push(start + (ix ? ix.getX(i) : i));
    });
    return this.world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(points), new Uint32Array(faces), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setCollisionGroups(groups(LAYER.world)));
  }

  /** The first thing on a line. `hits` picks the layers it stops at. */
  ray(from: Vec, direction: Vec, far: number, { hits = LAYER.world | LAYER.enemy | LAYER.thing, not }: { hits?: number; not?: RAPIER.RigidBody } = {}): Hit | null {
    const ray = new RAPIER.Ray(from, direction);
    const h = this.world.castRayAndGetNormal(ray, far, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(0xffff, hits), undefined, not);
    return h && { distance: h.timeOfImpact, point: new THREE.Vector3().copy(ray.pointAt(h.timeOfImpact)), normal: new THREE.Vector3().copy(h.normal), owner: this.ownerOf(h.collider) };
  }
  /** Whether nothing solid is between two points. */
  sees(a: Vec, b: Vec) {
    const d = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z), far = d.length();
    return far < 0.01 || !this.ray(a, d.divideScalar(far), far, { hits: LAYER.world });
  }

  dispose() { (this.follow.clear(), this.owners.clear(), this.world.free()); }
}
export { RAPIER };
