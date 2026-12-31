import { isGame } from "./instructions.ts";
import type { Repo } from "./types.ts";

/** What "good" means for an app from here. Whoever builds it and whoever tries it out both go by this. */
const ANY = [
  "The first screen is the thing itself, and someone who has never seen it knows what to do within five seconds.",
  "The main thing it's for works from start to finish on a phone, without a dead end.",
  "Everything that can be seen can be read and pressed: nothing cut off, overlapping, too small or too faint.",
  "It looks designed for this subject. Spacing, type and colour are consistent on every screen.",
  "Every press visibly does something at once.",
];
const GAME = [
  "Playing starts within two presses, and the first minute teaches the controls without a wall of text.",
  "Moving feels immediate and has weight, and the camera never gets lost, jitters or goes through walls.",
  "Things you hit, collect or lose are seen and heard at that moment.",
  "The place you play in looks like somewhere: shapes, light and colour make clear what is what and where to go.",
  "There's a goal, a way to lose or fall short, and a reason to play once more. It isn't won by standing still.",
  "On a phone the thumbs reach every control and don't hide what matters. With keyboard and mouse the usual keys work.",
  "Pause, restart and sound off work at any moment, and coming back finds the progress saved.",
  "It draws at a steady 60 frames a second here.",
];
const TOOL = [
  "Adding the first thing takes a few seconds, and an empty screen says how.",
  "What you add, change or tick off is still there after a reload.",
  "Mistakes can be undone, or are asked about first when they can't.",
  "Wrong or missing input gets a plain sentence beside the field, and nothing typed is lost.",
  "It still reads well with thirty things in it, and with one very long name.",
  "Things done every day take one press, without opening a menu.",
];
export const pointsFor = (repo: Repo): string[] => [...ANY, ...(isGame(repo) ? GAME : TOOL)];
