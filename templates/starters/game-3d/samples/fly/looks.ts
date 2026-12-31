import * as THREE from "three";

const flat = (color: number, more: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, flatShading: true, ...more });

/** A small propeller plane, about seven metres long, made of a few shapes. `prop` turns. */
export function aircraft(paint: number, trim: number) {
  const g = new THREE.Group(), body = flat(paint), light = flat(trim), dark = flat(0x23262d), glass = flat(0x9fd4ee, { roughness: 0.1, metalness: 0.2 });
  const add = (geometry: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, turn: [number, number, number] = [0, 0, 0], into: THREE.Object3D = g) => { const o = new THREE.Mesh(geometry, m); (o.position.set(x, y, z), o.rotation.set(...turn), (o.castShadow = true), into.add(o)); return o; };
  // The body is a shape turned on a lathe: thin tail, full middle, round nose.
  add(new THREE.LatheGeometry([[0, -3.6], [0.16, -3.55], [0.3, -2.4], [0.62, -0.6], [0.7, 0.8], [0.66, 1.8], [0.56, 2.4], [0, 2.45]].map(([r, y]) => new THREE.Vector2(r, y)), 10), body, 0, 0, 0, [-Math.PI / 2, 0, 0]);
  add(new THREE.CylinderGeometry(0.58, 0.66, 0.5, 10), light, 0, 0, -2, [-Math.PI / 2, 0, 0]);
  add(new THREE.SphereGeometry(0.56, 10, 7, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.85, 1, 1.7), glass, 0, 0.42, -0.35);
  const wing = (span: number, chord: number, thick: number) => { const w = new THREE.BoxGeometry(span, thick, chord, 2, 1, 2), p = w.attributes.position; for (let i = 0; i < p.count; i++) { const out = Math.abs(p.getX(i)) / (span / 2); (p.setZ(i, p.getZ(i) * (1 - out * 0.35) + out * 0.12), p.setY(i, p.getY(i) * (1 - out * 0.4) + out * span * 0.035)); } w.computeVertexNormals(); return w; };
  (add(wing(9.4, 1.7, 0.2), body, 0, -0.22, -0.5), add(wing(9.5, 0.36, 0.13), light, 0, -0.2, 0.28), add(wing(3.3, 0.9, 0.12), body, 0, 0.12, 3.1));
  const fin = new THREE.Shape([[0, 0], [1.05, 0], [1.1, 1.35], [0.62, 1.35]].map(([x, y]) => new THREE.Vector2(x, y)));
  add(new THREE.ExtrudeGeometry(fin, { depth: 0.1, bevelEnabled: false }), light, 0.05, 0.12, 2.5, [0, -Math.PI / 2, 0]);
  for (const x of [-1, 1]) (add(new THREE.CylinderGeometry(0.05, 0.05, 0.7, 5), dark, x * 0.85, -0.6, -0.8, [0, 0, x * 0.3]), add(new THREE.CylinderGeometry(0.27, 0.27, 0.18, 10), dark, x * 0.96, -0.86, -0.8, [0, 0, Math.PI / 2]), add(new THREE.SphereGeometry(0.09, 6, 5), new THREE.MeshBasicMaterial({ color: x < 0 ? 0xff4d4d : 0x51e08a, toneMapped: false }), x * 4.72, 0.13, -0.38));
  const prop = new THREE.Group();
  (prop.position.set(0, 0, -2.5), g.add(prop));
  (add(new THREE.ConeGeometry(0.2, 0.5, 8), light, 0, 0, -0.15, [-Math.PI / 2, 0, 0], prop), add(new THREE.BoxGeometry(2.3, 0.15, 0.05), dark, 0, 0, 0, [0, 0, 0], prop));
  const blur = add(new THREE.CircleGeometry(1.15, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false }), 0, 0, 0, [0, 0, 0], prop);
  blur.castShadow = false;
  return { object: g, prop };
}

/** Sea that moves: one big sheet that stays under the player, with waves worked out on the graphics card. */
export function sea(deep: number, shallow: number) {
  const time = { value: 0 }, m = new THREE.MeshStandardMaterial({ color: deep, roughness: 0.22, metalness: 0.05, transparent: true, opacity: 0.93 });
  m.onBeforeCompile = (s) => {
    (s.uniforms.time = time, s.uniforms.shallow = { value: new THREE.Color(shallow) });
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt;").replace("#include <project_vertex>", "#include <project_vertex>\nvAt = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt; uniform float time; uniform vec3 shallow;\nfloat wave(vec2 p){ return sin(p.x * .11 + time) * sin(p.y * .13 - time * .8) + sin((p.x + p.y) * .29 + time * 1.7) * .5 + sin((p.x * .7 - p.y) * .53 - time * 2.1) * .3; }")
      .replace("#include <color_fragment>", "#include <color_fragment>\nfloat w = wave(vAt.xz); float near = exp(-distance(vAt, cameraPosition) * .004); diffuseColor.rgb = mix(diffuseColor.rgb, shallow, .32 + w * .13 * near); diffuseColor.rgb += smoothstep(1.25, 1.6, w) * .35 * near;")
      .replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nfloat e = .7; vec3 tilt = vec3(wave(vAt.xz + vec2(e, 0.)) - w, 0., wave(vAt.xz + vec2(0., e)) - w) * .22 * near; normal = normalize(normal - (viewMatrix * vec4(tilt, 0.)).xyz);");
  };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000).rotateX(-Math.PI / 2), m);
  mesh.receiveShadow = true;
  return { mesh, time };
}

/** A landing strip with its markings and lamps. It lies along z, in the middle. */
export function runway(half: { wide: number; long: number }) {
  const g = new THREE.Group(), w = half.wide, l = half.long + 6, road = new THREE.Mesh(new THREE.BoxGeometry(w * 2, 0.3, l * 2), new THREE.MeshStandardMaterial({ color: 0x4b5058, roughness: 0.95 })), white = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.9 });
  (road.receiveShadow = true, g.add(road));
  const marks: [number, number, number, number][] = [];
  for (let z = -l + 34; z < l - 30; z += 16) marks.push([0, z, 0.5, 8]);
  for (const end of [-1, 1]) for (let x = -w + 2; x <= w - 2; x += 3.2) marks.push([x, end * (l - 9), 1.5, 11]);
  const paint = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.04, 1), white, marks.length), m = new THREE.Matrix4();
  marks.forEach(([x, z, a, b], i) => paint.setMatrixAt(i, m.compose(new THREE.Vector3(x, 0.17, z), new THREE.Quaternion(), new THREE.Vector3(a, 1, b))));
  const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.28, 6, 5), new THREE.MeshBasicMaterial({ color: 0xffe6a3, toneMapped: false }), Math.floor(l / 11) * 4);
  for (let i = 0; i < lamps.count; i++) lamps.setMatrixAt(i, m.makeTranslation((i % 2 ? 1 : -1) * (w + 0.9), 0.4, -l + 4 + Math.floor(i / 2) * 11 * 0.97));
  (paint.computeBoundingSphere(), lamps.computeBoundingSphere(), g.add(paint, lamps));
  return g;
}

/** A soft column of light that can be seen from far away. */
export function beacon(color: number) {
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { color: { value: new THREE.Color(color) } }, vertexShader: "varying float h; void main(){ h = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }", fragmentShader: "varying float h; uniform vec3 color; void main(){ gl_FragColor = vec4(color, pow(1. - h, 1.6) * .5); }" });
  const g = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 220, 20, 1, true).translate(0, 110, 0), m);
  g.frustumCulled = false;
  return g;
}
