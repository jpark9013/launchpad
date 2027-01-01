import * as THREE from "three";
import type { Drawn } from "@/common/perf-meter";

/** The light and the sky. Pick one per level and pass changes: { ...LIGHT.day, fog: [30, 160] }. */
export interface Light {
  top: number; horizon: number; ground: number;
  sun: number; sunPower: number; /** Degrees round, and up from the horizon. */ from: [number, number];
  fill: number; /** Where fog starts and where it hides everything. */ fog: [number, number]; exposure: number; stars?: boolean;
}
export const LIGHT = {
  day: { top: 0x3f8fe0, horizon: 0xcfe8f7, ground: 0x8fa37a, sun: 0xfff1d6, sunPower: 3.1, from: [40, 48], fill: 1.25, fog: [70, 320], exposure: 1.0 },
  morning: { top: 0x6fa8dc, horizon: 0xffe3c2, ground: 0x9a9a84, sun: 0xffd9a8, sunPower: 3.0, from: [70, 22], fill: 1.1, fog: [50, 260], exposure: 1.02 },
  sunset: { top: 0x3a4a8c, horizon: 0xff9d6b, ground: 0x6b5b6e, sun: 0xffa564, sunPower: 3.4, from: [-60, 13], fill: 1.0, fog: [50, 260], exposure: 1.05 },
  overcast: { top: 0x93a3b1, horizon: 0xd4dade, ground: 0x7d8580, sun: 0xf3f6fa, sunPower: 1.5, from: [20, 60], fill: 1.9, fog: [40, 200], exposure: 1.0 },
  night: { top: 0x0a1130, horizon: 0x2a3a6b, ground: 0x1b2238, sun: 0xa9c1ff, sunPower: 1.5, from: [-35, 42], fill: 0.95, fog: [30, 180], exposure: 1.2, stars: true },
  spooky: { top: 0x0c0f1c, horizon: 0x33404a, ground: 0x15191c, sun: 0x9fc4c0, sunPower: 0.9, from: [150, 35], fill: 0.6, fog: [6, 46], exposure: 1.15 },
  inside: { top: 0x20242e, horizon: 0x3a3f4b, ground: 0x2a2621, sun: 0xffe2b8, sunPower: 1.6, from: [30, 65], fill: 1.4, fog: [30, 140], exposure: 1.1 },
  space: { top: 0x02030a, horizon: 0x0b1030, ground: 0x05060d, sun: 0xffffff, sunPower: 3.6, from: [50, 30], fill: 0.5, fog: [400, 2000], exposure: 1.05, stars: true },
} satisfies Record<string, Light>;

const SKY = 900;
/** Shadows are drawn again at most this often, in milliseconds. Nobody sees more, and a fast screen would pay for it twice. */
const SHADOWS = 15;
/** The most points drawn in a frame at full detail. Big sharp screens would otherwise cost four times what a laptop's does. */
const POINTS = 3.6e6;
const skyMaterial = () => new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
  uniforms: { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, ground: { value: new THREE.Color() }, sun: { value: new THREE.Color() }, dir: { value: new THREE.Vector3(0, 1, 0) }, stars: { value: 0 } },
  vertexShader: "varying vec3 v; void main(){ v = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: `varying vec3 v; uniform vec3 top, horizon, ground, sun, dir; uniform float stars;
    float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
    void main(){ vec3 d = normalize(v); float h = d.y;
      vec3 c = h > 0.0 ? mix(horizon, top, pow(clamp(h, 0.0, 1.0), 0.55)) : mix(horizon, ground, clamp(-h * 5.0, 0.0, 1.0));
      float s = max(dot(d, dir), 0.0);
      c += sun * (pow(s, 900.0) * 1.6 + pow(s, 12.0) * 0.16);
      if (stars > 0.0 && h > 0.0) { vec3 cell = floor(d * 170.0); float r = hash(cell); c += step(0.9975, r) * smoothstep(0.0, 0.3, h) * (0.4 + 0.6 * hash(cell + 3.0)); }
      gl_FragColor = vec4(c, 1.0);
      #include <colorspace_fragment>
    }`,
});

/** The renderer, the scene and its light. Everything added to `scene` is freed by dispose(). */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.08, 2000);
  readonly renderer: THREE.WebGLRenderer;
  /** 0 to 1. Effects look at it too, so that a slow phone draws fewer of them. */
  quality = 1;
  private sun = new THREE.DirectionalLight();
  private fill = new THREE.HemisphereLight();
  private sky = new THREE.Mesh(new THREE.SphereGeometry(SKY, 32, 16), skyMaterial());
  private dir = new THREE.Vector3(0, 1, 0);
  private reach = 45;
  private environment: THREE.WebGLRenderTarget | null = null;
  private watch: ResizeObserver;
  private shaded = -Infinity;
  /** What the last frame took, for the performance display. It counts one that drew the shadows again, as those cost the most. */
  readonly drawn: Required<Drawn> = { calls: 0, triangles: 0, detail: 1, width: 0, height: 0 };
  /** Set when the picture has to be drawn again although nothing moves. */
  stale = true;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: devicePixelRatio <= 2, stencil: false, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    this.scene.add(this.sun, this.sun.target, this.fill, this.sky);
    this.setLight(LIGHT.day);
    this.watch = new ResizeObserver(() => this.resize());
    this.watch.observe(canvas.parentElement ?? canvas);
    this.resize();
  }

  setLight(l: Light, reach = 45) {
    const [round, up] = l.from.map((d) => (d * Math.PI) / 180);
    this.dir.set(Math.cos(up) * Math.sin(round), Math.sin(up), Math.cos(up) * Math.cos(round));
    const u = (this.sky.material as THREE.ShaderMaterial).uniforms;
    (u.top.value.set(l.top), u.horizon.value.set(l.horizon), u.ground.value.set(l.ground), u.sun.value.set(l.sun), u.dir.value.copy(this.dir), (u.stars.value = l.stars ? 1 : 0));
    (this.sun.color.set(l.sun), (this.sun.intensity = l.sunPower));
    (this.fill.color.set(l.top).lerp(new THREE.Color(0xffffff), 0.8), this.fill.groundColor.set(l.ground).lerp(new THREE.Color(0xffffff), 0.25), (this.fill.intensity = l.fill));
    this.scene.fog = new THREE.Fog(l.horizon, l.fog[0], l.fog[1]);
    this.renderer.toneMappingExposure = l.exposure;
    this.reach = reach;
    const c = this.sun.shadow.camera;
    Object.assign(c, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 260 });
    c.updateProjectionMatrix();
    // The sky lights shiny things as well.
    const make = new THREE.PMREMGenerator(this.renderer), only = new THREE.Scene();
    only.add(new THREE.Mesh(this.sky.geometry, this.sky.material));
    this.environment?.dispose();
    this.environment = make.fromScene(only, 0, 1, SKY * 2);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.35;
    make.dispose();
  }

  /** Detail from 0 (a slow phone) to 1. */
  setQuality(level: number) {
    this.quality = this.drawn.detail = level;
    this.shaded = -Infinity;
    const size = level > 0.7 ? 2048 : 1024, { shadow } = this.sun;
    this.sun.castShadow = level > 0.2;
    if (shadow.mapSize.x !== size) (shadow.mapSize.set(size, size), shadow.map?.dispose(), (shadow.map = null));
    this.resize();
  }

  /** Draws a frame. The shadows and the sky stay with the point the player is at. */
  draw(centre: THREE.Vector3) {
    this.stale = false;
    const now = performance.now();
    if (now - this.shaded >= SHADOWS) (this.shaded = now, this.renderer.shadowMap.needsUpdate = true);
    const texel = (this.reach * 2) / this.sun.shadow.mapSize.x, snap = (v: number) => Math.round(v / (texel * 8)) * texel * 8; // or the edges crawl
    this.sun.target.position.set(snap(centre.x), snap(centre.y), snap(centre.z));
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.dir, 120);
    this.sky.position.copy(this.camera.position);
    const { info, shadowMap } = this.renderer, whole = shadowMap.needsUpdate || !this.sun.castShadow;
    this.renderer.render(this.scene, this.camera);
    if (whole) (this.drawn.calls = info.render.calls, this.drawn.triangles = info.render.triangles);
  }

  private resize() {
    const box = this.canvas.parentElement ?? this.canvas, w = Math.max(1, box.clientWidth), h = Math.max(1, box.clientHeight);
    this.stale = true;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2, Math.max(0.75, Math.sqrt(POINTS / (w * h)))) * (0.6 + 0.4 * this.quality));
    this.renderer.setSize(w, h, false);
    (this.drawn.width = this.canvas.width, this.drawn.height = this.canvas.height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.watch.disconnect();
    free(this.scene);
    this.environment?.dispose();
    this.renderer.dispose();
  }
}

/** Frees what a part of the scene holds on the graphics card, and takes it out. */
export function free(thing: THREE.Object3D) {
  thing.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const x of [m.material].flat()) if (x) {
      for (const v of Object.values(x)) if (v instanceof THREE.Texture) v.dispose();
      x.dispose();
    }
    if (o instanceof THREE.InstancedMesh) o.dispose();
  });
  thing.removeFromParent();
}
