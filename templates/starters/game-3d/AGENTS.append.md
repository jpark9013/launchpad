
## This game

It began as a small finished game on a 3D engine of plain files. Change anything, but extend these parts before writing others beside them.

- `game/index.tsx` is the game: its name for each control, its levels, the models and sounds it loads, and `start()`, which builds a level and returns `step` (rules, 60 times a second) and `draw` (places what moves, and the camera). `game/sim.ts` holds the rules without a screen, so that `test/difficulty.mjs` can play them. `game/hud.tsx` is what's on screen during play.
- `engine/` knows nothing about this game:
  - `game.ts` describes what a game gives and gets. Read it first.
  - `input.ts` keys, mouse, touch and gamepad from one list of actions. The help and the touch buttons are made from that list. Never listen for keys elsewhere.
  - `stage.ts` renderer, sky, light presets (`LIGHT.day`, `sunset`, `night`, `spooky`, `inside`, `space` and more), shadows and detail that follows the frame rate. `clouds.ts` clouds.
  - `art.ts` `art.model(id)`, `art.actor(id)` with animations by name, and `art.many(id, places)` for hundreds of the same in one draw.
  - `physics.ts` Rapier. `walker.ts` someone on foot, for the player and for enemies. `strafe.ts` momentum movement as in surf and bunny hop maps. `car.ts` a car that drifts. `plane.ts` an aircraft.
  - `cameras.ts` first person, chase and flight. Take the mouse in `draw` and not in `step`, or turning stutters on a fast screen. `effects.ts` sparks, smoke, tracers, marks and flashes. `sound.ts` sounds placed in the world, engine loops and generated music in four moods. `save.ts` settings.
- `components/game.tsx` has the menu with the level turning behind it, pause, settings, help and results. `components/touch.tsx` the thumbstick and buttons. `components/meter.tsx` the performance display, which F3 and the settings switch between off, frame rate and full. It sits at the top left, so whatever the HUD has at the top adds `var(--meter)` to its distance from the edge. Colours are in `app/globals.css`.

How it works best:

- Models and sounds come from the kit: `find_art` shows what there is, `use_art` copies it into `public/`. Then add the names to `models` or `sounds` in `game/index.tsx`. Sizes are in metres after your own scale: a person is 1.8 high. Kits differ in scale, so check sizes beside each other with a look.
- A bare scene looks unfinished. Give each level a clear shape: a landmark, ground that changes, things at three sizes, an edge that isn't the end of a plane, and light that shows where to go.
- Files that tests import (`game/sim.ts`, `game/level.ts` and the like, `engine/physics.ts` and what moves) import each other as `./x.ts` and never use React, the DOM or `@/`. The others use `@/`.
- It aims for the screen's own frame rate, 120 on a 120 Hz screen, and gives up detail for it. The full performance display shows the work per frame: keep it under 4 ms, whatever the frame rate says. Safari and iPhones hold pages near 60 frames a second, and the settings say so there.
- Rivals play well. The hands in `test/difficulty.mjs` are made to fail where a player would, so nobody races against them. A surf game keeps both in `game/sim.ts`, `SKILL` for the test and `RIVALS` for the race, and its check also counts how often rivals finish and fall.
- Allocate little inside `step` and `draw`, use `art.many` for anything repeated, and leave quality to the stage.
- `root` is emptied and freed when a level ends. What you add to the scene or the camera elsewhere, take away in `dispose()`.
- Difficulty is proven, not guessed: `test/difficulty.mjs` plays every level with idle, casual, regular and expert hands. When you change the rules, teach the bot the new ones and tune the game until it passes. Don't weaken the bot. Tiers are easy, normal, hard and extreme, which even experts mostly fail. The game-levels skill says how to lay levels out and how opponents think.
- Delete what the new game doesn't use, including models, sounds and engine files, and replace `app/icon.svg`.
