---
name: game-3d
description: Three.js and Rapier: setup, physics, instancing, level of detail, lighting and clean-up. Read for any 3D game, scene or simulation.
---

# 3D games and simulations

## Use, don't write
- Drawing: `three` (types in `@types/three`). With React around it, `@react-three/fiber` and `@react-three/drei` save most of the scene code.
- Physics, collisions, character movement: `@dimforge/rapier3d-compat`. Its `KinematicCharacterController` handles slopes and steps.
- Already in `three/addons`: loaders, controls, `Sky`, `Water`, `SimplexNoise`, `BufferGeometryUtils`, `EffectComposer` and its passes. Look there before writing one.
- Loop: the common library's `game-loop` piece. Give it `fps: await screenRate()`, so that it aims for 120 on a 120 Hz screen and gives up detail for that.
- Every game has a performance display, off at first: the `perf-meter` piece. `begin()` first thing in a frame, `end()` last, `read()` twice a second. Offer Off, Frame rate and Full in the settings and on F3. Full adds work per frame, what that would allow, the screen's rate, and draw calls and triangles from `renderer.info`.

## Set up
- An engine can't run on the server. Load it with `await import(...)` inside an effect in a client component, and stop there if it unmounted meanwhile. `await RAPIER.init()` first, and only once per page: keep its promise in a module variable, because a second start (React mounts twice in development) breaks every world made before it.
- Step physics at a fixed 1/60 s and draw between the last two steps, so speed doesn't depend on the screen.
- Colliders match what's drawn. Movement of your own that slides along triangles treats neighbours with nearly the same normal as one surface, or every seam stops it. Fast things need `setCcdEnabled(true)`. Cast a ray to put things on the ground, and to keep the camera out of walls.

## 100 frames a second and more on a computer, 60 on a phone
- A frame has 7 ms on a fast screen. Aim for under 4 ms of your own code, and measure it with the display: on a 60 Hz screen only the work tells whether 120 would hold. Look with the mouse in `draw`, not in the fixed step, or turning stutters there.
- Cut what's spread over a large map into squares, one `InstancedMesh` each: one for the whole map is never out of view.
- Full detail draws at most 3.6 million points: on a large sharp screen that means a lower pixel ratio. Redraw shadows at most 60 times a second (`shadowMap.autoUpdate = false`).
- When nothing moves, as in a pause menu, draw nothing.
- Under about 100 draw calls: `InstancedMesh` or `BatchedMesh` for anything repeated, merged geometry for what never moves, one shared material per look.
- `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))`, and lower it when frames come slower than about 80% of the screen's rate for two seconds: over 10 ms on a 120 Hz screen, over 20 ms on a 60 Hz one. `game-loop` does this.
- Safari, iPhones and Mac windows built on WebKit hold a page near 60 frames a second, whatever the screen can do. Don't look for the cause in the game. Say so in the settings, and that Chrome follows the screen.
- One shadow-casting light, a tight shadow camera, a 1024 or 2048 map. Bake or fake the rest.
- `LOD` or fog for the distance. Textures in KTX2 or small WebP, models compressed with Meshopt or Draco.
- Make vectors and matrices once and reuse them. Nothing new inside the frame. What never moves gets `matrixAutoUpdate = false`, or hundreds of them cost more than the game's rules.

## Detail
- Fill the scene in layers: large shapes, then props in several sizes, then small clutter and decals.
- `MeshStandardMaterial` with normal and roughness maps, an environment map for reflections, ACES or AgX tone mapping, one sun with soft shadows.
- Movement everywhere it belongs: wind, water, dust, idle animation, footsteps, impacts, camera weight.

## Letting go
On unmount: stop the loop, remove listeners, dispose geometries, materials, textures and `renderer.dispose()`, `world.free()`. Pause in a hidden tab.
