import type { Instruction } from "./types.ts";

/** What every app is asked for until the person decides otherwise. Settings offers the ones that aren't in their list. Every request carries them, so each says only what a model wouldn't do by itself; how to do it is in the skills. */
export const PRESETS: Instruction[] = [
  {
    id: "research", title: "Look it up first", on: true,
    text: `Before carrying out a request, find out how it's done well today:
- Look in this order, and stop when you know: this app's own docs, these instructions and the skills, the common library, the installed package's README and types, then the internet if you have a way to search it.
- Check the version that's installed before relying on what you remember of a library.
- Keep it short. A small change needs no research, and most others need two or three lookups.
- Write a finding that will matter again into AGENTS.md in one line, so that it's looked up only once.`,
  },
  {
    id: "look", title: "No generic AI look", on: true,
    text: `Frontends must not look machine-made:
- Take the palette, type and layout from the app's own subject. No purple or blue gradients, glass effects, glowing blobs or emoji as icons.
- No centered hero over three cards, no pill badge above the headline, no grid of identical rounded boxes. Open on the working tool itself.
- Plain, specific wording. No slogans, no "seamless", "powerful" or "unlock", no invented numbers or testimonials.
- Few type sizes with real contrast between them, generous and uneven spacing, one accent color used sparingly.
- Animation only where it explains a change.
- Buttons and fields side by side are equally tall and on one line, choices of one kind get equal columns, and none is left alone on a second line.
- No dots between words as separators.`,
  },
  {
    id: "phones", title: "Works for everyone, on any screen", on: true,
    text: `Every screen works for whoever opens it:
- Design at 390px first, then use the extra room on a large screen instead of stretching.
- Everything works by touch, mouse and keyboard, with a visible focus, a label a screen reader can say, and enough contrast in light and dark.
- Nothing shifts while loading, and nothing important depends on hovering or on color alone.
- Respect the system's reduced motion setting.`,
  },
  {
    id: "engine", title: "Games: the engine does the work", on: true, for: "game",
    text: `Rely on a game engine instead of your own code:
- Use an established engine for drawing, physics, collisions, input, sound, particles, cameras and tilemaps, such as Phaser for 2D, or three.js with Rapier for 3D. Your code holds only this game's rules.
- Before writing a system yourself, such as path finding, terrain noise or character movement, look in the engine, then in its plugins, then in the package registry.
- Known rules, such as chess or card games, come from a maintained library.`,
  },
  {
    id: "smooth", title: "Games: high frame rate", on: true, for: "game",
    text: `Hold 100 frames a second and more on a computer whose screen can show them, and 60 on an ordinary phone:
- Physics runs at a fixed step, apart from drawing, so the speed is the same on every screen. Looking around follows every drawn frame.
- Draw many alike at once, pool what comes and goes, skip what's out of view, and allocate nothing in the frame.
- Measure frame time while it runs. Lower resolution, shadows and distance by themselves when frames get slow, and raise them again when there's room.
- Load in the background behind a progress bar, and never stall in the middle of play.`,
  },
  {
    id: "games", title: "Games and simulations", on: true, for: "game",
    text: `Put a lot of detail into the world, as far as the frame rate allows:
- Several sizes of detail everywhere: large shapes, props, small clutter, surface texture. No bare planes, plain boxes or single flat colors, unless that's the style.
- Light with a direction, shadows, weather or time of day where they fit, and variation between things of the same kind.
- Movement and sound react to the player: impacts, footsteps, wind, water, animation that starts and stops with weight.
- Nothing passes through anything else, floats without support or breaks the laws of physics, unless the game is about that.
- Opponents use the player's own controls and physics, react late and err like people, and never get stuck or twitch.
- It's finished as a game: a start, a goal, rising difficulty, a pause, a way to try again, and controls that explain themselves.`,
  },
  {
    id: "difficulty", title: "Games: prove the challenge", on: true, for: "game",
    text: "Size every level from what the player can really do, and ask for nearly all of it on the hard ones. End with an extreme level. For games with difficulty tiers, measure first-attempt clears with real game rules and varied inputs. Test idle, casual, regular and expert players. Check each map for shortcuts with default assists, then check every checkpoint is recoverable. Show the measured results and distinguish simulations from human playtests. Use the difficulty piece and test/difficulty.mjs.",
  },
  {
    id: "light", title: "Light on CPU and memory", on: true,
    text: `Don't waste the computer it runs on:
- Do nothing while there's nothing to do: no busy loops or needless polling, and no animation in a hidden tab.
- Stop timers, listeners, workers and connections when they're no longer needed, and put a limit on every cache, list and queue that grows.
- Keep long work off the thread that draws the screen, and load big things only when they're needed.
- After an hour of use it should take no more memory than after a minute.`,
  },
  {
    id: "shared", title: "Shared code and libraries", on: true,
    text: `As little of the code as possible should be our own:
- Use what the app, and any library it shares with other apps, already has before writing it again, and keep each thing in one place.
- For anything beyond a few lines that others have solved well, use an established library: widely used, still maintained, under a license that allows it, and without known security holes.
- Use a library the way its docs show instead of wrapping or copying it, and remove your own code once a library does the job.
- Don't add a package for what the language, the browser or one already installed does.`,
  },
  {
    id: "safe", title: "Private and safe", on: true,
    text: `Treat what people enter as theirs:
- Collect only what a feature needs, and show it only to those who should see it, checked on the server each time.
- Validate everything that comes from outside, and limit how often and how much.
- Ask before deleting, and offer undo where that's possible.
- No trackers, ads or outside scripts unless they were asked for.`,
  },
  {
    id: "proof", title: "Finished means it works", on: true,
    text: `Hand over something that works from start to end:
- Follow the main path in the code from the first tap to the saved result, and then the ways it goes wrong: empty, slow, offline, twice, too much.
- Test the logic that would hurt if it were wrong, where the app has tests.
- No buttons that do nothing, no placeholder data, no "coming soon".
- Remove what the change left unused.`,
  },
  {
    id: "debugging", title: "Debugging", on: true, for: "debug",
    text: `When something is broken:
- Find the cause and show it in the evidence or the code before changing anything. Don't hide a symptom behind a retry, a timeout or an empty catch.
- Make the smallest change that removes the cause. Don't rebuild what works or change the design on the way.
- Look for the same mistake elsewhere in the app, and fix it there too if it's certain.
- If it's slow, stutters or keeps using more memory, look for work repeated on every frame or render, and for timers, listeners and objects that are never let go.
- Check for cybersecurity problems and secret leaks: hardcoded keys, tokens, passwords or private keys; .env files or secrets exposed in client code, logs, URLs or errors; missing auth/authorization checks, injection (SQL, command, XSS, SSRF, path traversal) or open redirects; and vulnerable packages (\`npm audit --omit=dev\`). Prefer established security libraries over hand-rolled crypto, auth or escaping.
- Leave a test for what broke where the app has tests.
- End with the cause in one sentence, what you changed, and how to tell that it's fixed.`,
  },
];

const opening = (i: Instruction) => i.text.trim().split("\n")[0].trim();
/** Whether it's in the list already, even under another name or with changes to the rest of its text. */
export const has = (list: Instruction[], p: Instruction) => list.some((i) => i.id === p.id || i.title.trim() === p.title || opening(i) === opening(p));
