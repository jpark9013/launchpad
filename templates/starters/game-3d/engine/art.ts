import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";

/** Models live in public/models/<pack>/<name>.glb and are named "<pack>/<name>". */
export class Art {
  private loader = new GLTFLoader();
  private held = new Map<string, Promise<GLTF>>();
  private ready = new Map<string, GLTF>();

  /** Loads everything a level needs before it starts, so nothing pops in. */
  async load(ids: string[], progress: (part: number) => void = () => {}) {
    let done = 0;
    await Promise.all([...new Set(ids)].map(async (id) => {
      if (!this.held.has(id)) this.held.set(id, this.loader.loadAsync(`/models/${id}.glb`));
      this.ready.set(id, await this.held.get(id)!);
      progress(++done / ids.length);
    }));
  }
  private get(id: string) {
    const g = this.ready.get(id);
    if (!g) throw new Error(`Add "${id}" to the list that art.load() gets before the level starts.`);
    return g;
  }

  /** A copy to put in the scene. `scale` makes it bigger; `height` makes it that many metres tall. */
  model(id: string, { scale, height, shadow = true }: { scale?: number; height?: number; shadow?: boolean } = {}): THREE.Object3D {
    const { scene } = this.get(id);
    const thing = clone(scene), out = new THREE.Group();
    thing.scale.multiplyScalar(height ? height / sizeOf(scene).y : (scale ?? 1));
    thing.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o.castShadow = shadow, o.receiveShadow = true); });
    out.add(thing);
    return out;
  }
  size(id: string) { return sizeOf(this.get(id).scene); }

  /** A model with animations, ready to play them by name. */
  actor(id: string, options: { scale?: number; height?: number } = {}) { return new Actor(this.model(id, options), this.get(id).animations); }

  /** Many copies drawn as one: trees, rocks, cars in a car park. They can't move apart from each other afterwards. What's spread wide is cut into squares, so that only those in view are drawn. */
  many(id: string, places: { x: number; y?: number; z: number; turn?: number; scale?: number }[], shadow = true): THREE.Group {
    const group = new THREE.Group(), { scene } = this.get(id), squares = new Map<string, typeof places>();
    for (const p of places) {
      const k = places.length > 24 ? `${Math.floor(p.x / SQUARE)} ${Math.floor(p.z / SQUARE)}` : "", is = squares.get(k);
      if (is) is.push(p); else squares.set(k, [p]);
    }
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const at = new THREE.Matrix4(), turn = new THREE.Quaternion(), to = new THREE.Vector3(), size = new THREE.Vector3();
      for (const here of squares.values()) {
        const copies = new THREE.InstancedMesh(m.geometry, m.material, here.length);
        here.forEach((p, i) => {
          at.compose(to.set(p.x, p.y ?? 0, p.z), turn.setFromAxisAngle(UP, p.turn ?? 0), size.setScalar(p.scale ?? 1));
          copies.setMatrixAt(i, at.multiply(m.matrixWorld));
        });
        (copies.castShadow = shadow, copies.receiveShadow = true, copies.matrixAutoUpdate = false);
        copies.computeBoundingSphere();
        group.add(copies);
      }
    });
    return group;
  }
}
/** Metres. */
const SQUARE = 90;
const UP = new THREE.Vector3(0, 1, 0);
const sizeOf = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());

/** Plays a character's animations and blends from one to the next. */
export class Actor {
  private mixer: THREE.AnimationMixer;
  private now: THREE.AnimationAction | null = null;
  private busy = 0;
  constructor(readonly object: THREE.Object3D, private clips: THREE.AnimationClip[]) { this.mixer = new THREE.AnimationMixer(object); }
  get names() { return this.clips.map((c) => c.name); }

  /** Keeps playing this one. Safe to call every frame: it only changes when the name does. */
  loop(name: string, speed = 1) {
    if (this.busy > 0) return;
    const next = this.action(name);
    next.timeScale = speed;
    if (next !== this.now) this.change(next.reset().setLoop(THREE.LoopRepeat, Infinity));
  }
  /** Plays it once, then goes back to whatever loop() asks for. With `stay` it holds the last pose, as for a fall. */
  once(name: string, { speed = 1, stay = false } = {}) {
    const next = this.action(name).reset().setLoop(THREE.LoopOnce, 1);
    (next.clampWhenFinished = true, (next.timeScale = speed));
    this.busy = stay ? Infinity : next.getClip().duration / speed - 0.12;
    this.change(next);
  }
  update(seconds: number) { (this.busy = Math.max(0, this.busy - seconds), this.mixer.update(seconds)); }
  /** Starts over, for a character that's used again. */
  reset() { (this.busy = 0, this.mixer.stopAllAction(), (this.now = null)); }

  private action(name: string) {
    const clip = this.clips.find((c) => c.name === name);
    if (!clip) throw new Error(`There's no animation "${name}". It has: ${this.names.join(", ")}`);
    return this.mixer.clipAction(clip);
  }
  private change(next: THREE.AnimationAction) {
    next.play();
    if (this.now && this.now !== next) next.crossFadeFrom(this.now, 0.14, false);
    this.now = next;
  }
}
