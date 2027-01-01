import * as THREE from "three";
import type { Stage } from "./stage";

interface Bit { color: THREE.Color; at: THREE.Vector3; go: THREE.Vector3; life: number; whole: number; size: number; grow: number; gravity: number; drag: number; spin: number }
export interface Burst {
  color: number | number[]; count?: number; /** Metres a second. */ speed?: number; /** Metres. */ size?: number; /** Seconds. */ life?: number;
  gravity?: number; /** Which way most of it goes. */ toward?: THREE.Vector3; /** 0 is a jet, 1 every way. */ spread?: number; /** Smoke grows, sparks shrink. */ grow?: number; drag?: number;
}
const MOST = 700;
const PRINTS = 500;

/** Sparks, dust, smoke, confetti, tracers and flashes, all drawn in a few calls. */
export class Effects {
  /** The first `live` of them are in the air. The rest wait to be used again. */
  private bits: Bit[] = [];
  private live = 0;
  private mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshBasicMaterial({ toneMapped: false }), MOST);
  private lines: { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; life: number }[] = [];
  private prints = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x15171c, transparent: true, opacity: 0.32, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), PRINTS);
  private print = 0;
  private flash = new THREE.PointLight(0xffffff, 0, 14, 1.6);
  private turn = 0;

  constructor(private stage: Stage) {
    this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, new THREE.Color(0xffffff));
    this.mesh.count = this.prints.count = 0;
    const beam = new THREE.CylinderGeometry(1, 1, 1, 5).rotateX(Math.PI / 2).translate(0, 0, -0.5);
    for (let i = 0; i < 24; i++) {
      const mesh = new THREE.Mesh(beam, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }));
      mesh.visible = false;
      this.lines.push({ mesh, life: 0 });
      stage.scene.add(mesh);
    }
    this.prints.frustumCulled = false;
    stage.scene.add(this.mesh, this.prints, this.flash);
  }

  burst(at: THREE.Vector3, { color, count = 12, speed = 5, size = 0.12, life = 0.5, gravity = 12, toward, spread = 1, grow = -1, drag = 1.5 }: Burst) {
    const n = Math.ceil(count * (0.35 + 0.65 * this.stage.quality));
    for (let i = 0; i < n; i++) {
      const k = this.live < MOST ? this.live++ : Math.floor(Math.random() * MOST);
      const b = (this.bits[k] ??= { color: new THREE.Color(), at: new THREE.Vector3(), go: new THREE.Vector3(), life: 0, whole: 0, size: 0, grow: 0, gravity: 0, drag: 0, spin: 0 });
      b.go.randomDirection();
      if (toward) b.go.multiplyScalar(spread).add(toward).normalize();
      (b.go.multiplyScalar(speed * (0.4 + Math.random() * 0.8)), b.at.copy(at), b.color.set(Array.isArray(color) ? color[i % color.length] : color));
      b.life = b.whole = life * (0.7 + Math.random() * 0.6);
      (b.size = size * (0.6 + Math.random() * 0.8), b.grow = grow, b.gravity = gravity, b.drag = drag, b.spin = Math.random() * 6);
    }
  }
  /** A short glowing line: a shot, a laser. */
  line(from: THREE.Vector3, to: THREE.Vector3, color = 0xffe08a, width = 0.022) {
    const l = this.lines.reduce((a, b) => (a.life <= b.life ? a : b));
    l.life = 0.09;
    l.mesh.position.copy(from);
    l.mesh.lookAt(to.clone().multiplyScalar(-1).add(from.clone().multiplyScalar(2)));
    l.mesh.scale.set(width, width, from.distanceTo(to));
    l.mesh.material.color.set(color);
    l.mesh.visible = true;
  }
  /** A dark mark on the ground: tyres, scorching. The oldest go first. */
  mark(at: THREE.Vector3, heading: number, wide: number, long: number) {
    this.prints.setMatrixAt(this.print, new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading), new THREE.Vector3(wide, 1, long)));
    (this.prints.instanceMatrix.needsUpdate = true, (this.print = (this.print + 1) % PRINTS), (this.prints.count = Math.max(this.prints.count, this.print || PRINTS)));
  }
  /** Lights up its surroundings for a moment. */
  light(at: THREE.Vector3, color = 0xffc36b, power = 30) { (this.flash.position.copy(at), this.flash.color.set(color), (this.flash.intensity = power)); }

  /** Call it in draw(). */
  update(seconds: number) {
    this.flash.intensity *= Math.exp(-22 * seconds);
    this.turn += seconds * 5;
    for (const l of this.lines) if (l.mesh.visible) (l.life -= seconds, (l.mesh.material.opacity = Math.max(0, l.life / 0.09)), (l.mesh.visible = l.life > 0));
    if (!this.live && !this.mesh.count) return;
    for (let i = 0; i < this.live; i++) {
      const b = this.bits[i];
      // The last one takes the place of one that's over.
      if ((b.life -= seconds) <= 0) { (this.bits[i--] = this.bits[--this.live], this.bits[this.live] = b); continue; }
      b.go.multiplyScalar(Math.exp(-b.drag * seconds));
      b.go.y -= b.gravity * seconds;
      b.at.addScaledVector(b.go, seconds);
      const part = b.life / b.whole, size = b.size * (b.grow < 0 ? part ** -b.grow : (1 + (1 - part) * b.grow) * Math.min(1, part * 3));
      this.mesh.setMatrixAt(i, M.compose(b.at, Q.setFromEuler(E.set(this.turn + b.spin, b.spin, this.turn)), S.setScalar(size)));
      this.mesh.setColorAt(i, b.color);
    }
    this.mesh.count = this.live;
    for (const a of [this.mesh.instanceMatrix, this.mesh.instanceColor!]) (a.clearUpdateRanges(), a.addUpdateRange(0, this.live * a.itemSize), (a.needsUpdate = true));
  }
  clear() { (this.live = this.mesh.count = this.prints.count = this.print = 0); }
}
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), S = new THREE.Vector3();
