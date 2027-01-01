---
name: game-levels
description: Levels, difficulty and computer opponents by genre: how to lay maps out, prove they're hard enough, and write rivals that play well. Read for any game with levels, a difficulty or an opponent.
---

# Levels, difficulty and opponents

The usual failure is a game that's too easy, on maps that are boxes in a row, against opponents that run at you or keep failing. Decide these three before writing any content.

## Write the numbers down first
- Measure what the player can do in this engine: run speed, jump height and length, turning circle, time to kill, time to react (0.25 s to something seen, 0.15 s when expected). Every gap, cover spot and enemy is sized from these.
- Ask for a part of that limit: about 60% on easy, 75% on normal, 88% on hard, 95% on extreme. A gap at half the longest jump isn't a hard gap, whatever the level is called.
- Lay levels out with code from a list of beats ("ramp left, fly 1.2 s, offset 8 m"), so that positions follow from speed and physics. Coordinates typed by hand are where unreachable, pointless and floating pieces come from.

## Lay out a level
- One idea per level. Show it where failing costs nothing, test it, twist it, then combine it with an older one. Leave out any stretch that does none of these.
- Alternate tension and rest. Put the checkpoint before the hard part, never in the middle of it, and the hardest part at two thirds, not at the end.
- The next goal is visible before the player has to commit: a light, a colour, a landmark, a line of pick-ups.
- Harder means more asked at once: less time, a narrower landing, two skills together, a choice under pressure. It doesn't mean more health, more of the same enemy or hidden traps.
- Close every shortcut: walk round the outside, stand still, hold one key, go backwards, skip the gate.
- Offer easy, normal, hard, and at least one extreme level where the game has levels at all. Let people who know the genre start with the hard ones.

## Prove it
- `test/difficulty.mjs` plays the real rules with idle, casual, regular and expert hands that differ in reaction time, steadiness and aim, never in physics. The `difficulty` library piece judges it: idle never wins, casual wins easy, regular wins normal, hard takes an expert, and extreme beats most experts.
- When a level fails the numbers, print where each bot fails. One spot where all of them fail is a mistake in the map. Failures spread over the level are difficulty.
- If an expert bot can't finish, suspect the bot, then a collision seam, then the map. Don't make the map easier before you know which.

## Opponents
- Rivals are good at the game. The test hands above are made to fail where a player would, so never race against them. Rivals know the map, ride it clean, and differ in when they leave, how fast they want to go and how tidy they are.
- Before writing one, look up recordings or guides of real play and write down what a good player does: where they look, what they hold, how long they're in the air. Then watch your own from the side and compare. Draw them facing where they aim, turning smoothly, leaning with what they stand on.
- Prove them as well: over several seeds count finishes, falls and the share of time on the ground, and let `npm run check` fail when they get worse. Good rivals finish nearly always, with no falls in most runs.
- They press the same buttons as a player, through the same movement code, and know only what they could see or hear. No teleporting, no speed of their own, no walls passed through, no perfect aim.
- Think in two layers: a few times a second choose what to do by scoring the options (attack, flank, take cover, go for the goal, retreat), and every step carry it out. Stay with a choice for half a second or more, or they twitch.
- Skill is reaction delay, aim error that shrinks while a target stays in view, and how far ahead they plan. Three settings of those make easy, normal and hard. Keep their mistakes human: late, a bit off, too greedy.
- Steer toward where a target will be, not where it is, and correct by how far off they'll be after their own delay. Without that they swing from side to side.
- Find paths with the engine or `recast-navigation` on 3D ground. On a grid a breadth-first search from the target, shared by everyone, is a few lines. Add a check that notices they've been stuck for a second and picks another way.
- Spread the thinking over frames, a few opponents in each.

## By genre
- **Surf and bunny hop**: air control caps the push along the wished direction (about 0.8 m/s), not the speed. No friction on ramps, and none when a jump comes on landing. Ramps are 50 to 58 degrees, begin under the path of someone falling a little short, and end level or slightly up. Treat neighbouring triangles as one surface, or seams stop the rider. Offsets must approach the face of the next ramp and never cross its ridge. Gates ask for a speed that only a clean ride reaches. Bots look along the line, hold the key into the ramp, climb or sink by looking, and hop by swaying left and right.
- **Momentum maps in general**: keep players in the air between stages. Checkpoints are arches to fly through, and only the start and the finish are for standing. Whoever falls needs the speed of a clean run back, from a pad at the checkpoint: from a stand every later gap is too wide. Hopping comes before ramps, as nobody gets from 40 m/s back to 10. At 40 m/s a ramp may bend half a degree a metre. Lay ramps a little under the path, so slower riders land on top and not against the front.
- **Shooters**: cover every 6 to 10 m, three ways between any two areas, a power position with a way to be flanked. Opponents warn before they fire, suppress while another moves, and search where they last saw you.
- **Platformers**: coyote time 0.1 s, jump buffer 0.12 s. Hard sections take away the pause between jumps.
- **Racing**: a racing line with braking points from corner radius. Rivals drive the line with their own mistakes and defend it. If they catch up by themselves, keep it under 5% of speed.
- **Strategy and board games**: an engine that's maintained, if its licence suits the app (`stockfish` is GPL), or search with a time limit in a worker. Weaken it by depth and by choosing among close moves, never by random blunders.
- **Puzzles**: generate from the solution backwards, solve each with code, check there's one answer, and grade by the hardest step needed.
- **Survival and waves**: the next wave brings a kind that beats whatever worked last time.
