import * as THREE from "three";
import type { Art } from "./art";

export const CLOUDS = ["medieval/cloud-big", "medieval/cloud-small"];

/** Bright clouds spread over the sky. Add CLOUDS to the game's models first. */
export function clouds(art: Art, { count = 26, spread = 700, low = 80, high = 140, size = 12, color = 0xffffff, seed = 1 } = {}) {
  let s = seed + 11;
  const random = () => (s = (s * 16807) % 2147483647) / 2147483647, group = new THREE.Group();
  for (const id of CLOUDS) group.add(art.many(id, Array.from({ length: Math.ceil(count / 2) }, () => ({ x: (random() - 0.5) * 2 * spread, y: low + random() * (high - low), z: (random() - 0.5) * 2 * spread, turn: random() * 6, scale: size * (0.6 + random()) })), false));
  // Lit from inside as well, or they'd be grey from below.
  const soft = new THREE.MeshStandardMaterial({ color, roughness: 1, emissive: color, emissiveIntensity: 0.42, fog: false });
  group.traverse((o) => { if (o instanceof THREE.Mesh) (o.material = soft, o.receiveShadow = false); });
  return group;
}
