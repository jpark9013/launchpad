---
name: game-2d
description: Phaser: scenes, arcade physics, tilemaps, pooling, touch controls and clean-up. Read for any 2D or isometric game, arcade, platformer, puzzle or board game.
---

# 2D and isometric games

## Use, don't write
- `phaser` for anything that moves in real time. It has physics, collisions, tilemaps, cameras, particles, tweens, sound, input and scenes.
- Plain React is right for board, card and word games. For chess rules use `chess.js`; look for the same kind of library for other known games.
- Maps from Tiled as JSON, sprites as one atlas.

## Set up
- Load it with `await import("phaser")` inside an effect in a client component, and call `game.destroy(true)` on unmount.
- `scale: { mode: Phaser.Scale.FIT }` or `RESIZE`, with a layout that works at 390px.
- Arcade physics for boxes and circles, Matter for shapes that rotate and stack. `fixedStep` stays on.
- Isometric: sort by the foot of the sprite with `setDepth(y)`.

## As many frames as the screen shows, 60 on a phone
- Set no `fps.limit`, so Phaser follows a 120 Hz screen, and `fps: 120` for arcade physics, or bodies still move only 60 times a second. Multiply movement of your own by `delta`.
- Pool bullets, enemies and particles with a group and `maxSize`. Never create and destroy each frame.
- One texture atlas, few blend modes, tilemap layers instead of loose sprites, and `setVisible(false)` off screen.
- Every game has a performance display, off at first: the common library's `perf-meter` piece. Call `begin()` on the game's `prestep` event and `end()` on `postrender`, and `read()` twice a second. Offer Off, Frame rate and Full in the settings and on F3.
- Safari, iPhones and Mac windows built on WebKit hold a page near 60 frames a second. Judge by the work per frame there, and say in the settings that Chrome follows the screen.
- `update` does only movement and input. Path finding and generation go in a worker or are spread over frames.

## Feel and detail
- Coyote time, input buffering, short hit pauses, screen shake that can be turned off, squash and stretch, particles on impact.
- Parallax layers, several variants of each tile, animated water and plants, sound for every action.
- Touch, mouse and keyboard all work, and controls are shown the first time. Sound starts after the first tap. Pause in a hidden tab.
