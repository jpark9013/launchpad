---
name: game-3d
description: Three.js and Rapier: setup, physics, instancing, level of detail, lighting and clean-up. Read for any 3D game, scene or simulation.
---

# 3D games and simulations

## Use, don't write
- Drawing: `three` (types in `@types/three`). With React around it, `@react-three/fiber` and `@react-three/drei` save most of the scene code.
- Physics, collisions, character movement: `@dimforge/rapier3d-compat`. Its `KinematicCharacterController` handles slopes and steps.
- Already in `three/addons`: loaders, controls, `Sky`, `Water`, `SimplexNoise`, `BufferGeometryUtils`, `EffectComposer` and its passes. Look there before writing one.
- Loop: the common library's `game-loop` piece.

## Set up
- An engine can't run on the server. Load it with `await import(...)` inside an effect in a client component, and stop there if it unmounted meanwhile. `await RAPIER.init()` first, and only once per page: keep its promise in a module variable, because a second start (React mounts twice in development) breaks every world made before it.
- Step physics at a fixed 1/60 s and draw between the last two steps, so speed doesn't depend on the screen.
- Colliders match what's drawn. Fast things need `setCcdEnabled(true)`. Cast a ray to put things on the ground, and to keep the camera out of walls.

## 60 frames a second on a phone
- Under about 100 draw calls: `InstancedMesh` or `BatchedMesh` for anything repeated, merged geometry for what never moves, one shared material per look.
- `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))`, and lower it when the average frame takes over 20 ms for a second or two.
- One shadow-casting light, a tight shadow camera, a 1024 or 2048 map. Bake or fake the rest.
- `LOD` or fog for the distance. Textures in KTX2 or small WebP, models compressed with Meshopt or Draco.
- Make vectors and matrices once and reuse them. Nothing new inside the frame.

## Detail
- Fill the scene in layers: large shapes, then props in several sizes, then small clutter and decals.
- `MeshStandardMaterial` with normal and roughness maps, an environment map for reflections, ACES or AgX tone mapping, one sun with soft shadows.
- Movement everywhere it belongs: wind, water, dust, idle animation, footsteps, impacts, camera weight.

## Letting go
On unmount: stop the loop, remove listeners, dispose geometries, materials, textures and `renderer.dispose()`, `world.free()`. Pause in a hidden tab.
