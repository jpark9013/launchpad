import type { Instruction } from "./types.ts";

/** What every app is asked for until the person decides otherwise. Settings offers the ones that aren't in their list. */
export const PRESETS: Instruction[] = [
  {
    id: "look", title: "No generic AI look", on: true,
    text: `Frontends must not look machine-made:
- Take the palette, type and layout from the app's own subject. No purple or blue gradients, glass effects, glowing blobs or emoji as icons.
- No centered hero over three cards, no pill badge above the headline, no grid of identical rounded boxes. Open on the working tool itself.
- Plain, specific wording. No slogans, no "seamless", "powerful" or "unlock", no invented numbers or testimonials.
- Few type sizes with real contrast between them, generous and uneven spacing, one accent color used sparingly.
- Animation only where it explains a change.
- No dots between words as separators.`,
  },
  {
    id: "games", title: "Games and simulations", on: true,
    text: `In games and simulations:
- Make the world, its movement and its sound as detailed as the subject allows.
- Nothing passes through anything else, floats without support or breaks the laws of physics, unless the game is about that.
- Build on an established engine for drawing, physics and collisions instead of writing your own.
- Hold 60 frames a second on an ordinary phone. Reuse objects, draw many alike at once, and lower the detail when frames get slow.`,
  },
  {
    id: "light", title: "Light on CPU and memory", on: true,
    text: `Don't waste the computer it runs on:
- Do nothing while there's nothing to do: no busy loops or needless polling, and no animation in a hidden tab.
- Stop timers, listeners, workers and connections when they're no longer needed, and put a limit on every cache, list and queue that grows.
- Keep long work off the thread that draws the screen, and load big things only when they're needed.`,
  },
  {
    id: "shared", title: "Shared code and libraries", on: true,
    text: `Write as little code of your own as the job allows:
- Use what the app, and any library it shares with other apps, already has before writing it again, and keep each thing in one place.
- For anything beyond a few lines that others have solved well, use an established library: widely used, still maintained, under a license that allows it, and without known security holes.
- Don't add a package for what the language, the browser or one already installed does.`,
  },
  {
    id: "debugging", title: "Debugging", on: true, for: "debug",
    text: `When something is broken:
- Find the cause and show it in the evidence or the code before changing anything. Don't hide a symptom behind a retry, a timeout or an empty catch.
- Look for the same mistake elsewhere in the app, and fix it there too if it's certain.
- If it's slow, stutters or keeps using more memory, look for work repeated on every frame or render, and for timers, listeners and objects that are never let go.
- Check for cybersecurity problems and secret leaks: hardcoded keys, tokens, passwords or private keys; .env files or secrets exposed in client code, logs, URLs or errors; missing auth/authorization checks, injection (SQL, command, XSS, SSRF, path traversal) or open redirects; and vulnerable packages (\`npm audit --omit=dev\`). Prefer established security libraries over hand-rolled crypto, auth or escaping.
- Leave a test for what broke where the app has tests.`,
  },
];
