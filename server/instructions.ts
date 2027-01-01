import { gameRequest } from "./creation.ts";
import { readFileSync } from "node:fs";
import path from "node:path";
import { settings } from "./db.ts";
import { has, PRESETS } from "./presets.ts";
import type { Instruction, Repo } from "./types.ts";

/** All of them go into every request, so there's a limit to how many and to all of them together. */
export const MOST_BLOCKS = 20;
export const MOST_TEXT = 20_000;

/** What holds for every app: the presets, until the person changes something. Versions up to 1.3 kept a single text, which becomes the first block. */
export function forEveryApp(): Instruction[] {
  const before = settings.get("instructions", "").trim();
  return settings.get<Instruction[]>("instructionBlocks", before ? [{ id: "first", title: "General", text: before, on: true }] : PRESETS);
}

/**
 * Presets that came with a newer version join a list the person has already made their own. Each is
 * offered once, so one they remove stays away, and an empty list stays empty.
 */
export function addNewPresets() {
  const list = settings.get<Instruction[] | null>("instructionBlocks", null);
  const seen = settings.get<string[] | null>("presetsSeen", null);
  // Before this was written down, a list with any of the first presets in it came from those.
  const first = ["look", "games", "light", "shared", "debugging"];
  const known = new Set(seen ?? (list?.some((i) => first.includes(i.id)) ? first : []));
  if (list?.length) {
    const next = [...list];
    for (const p of PRESETS) {
      const fits = next.length < MOST_BLOCKS && next.reduce((n, i) => n + i.text.length, p.text.length) <= MOST_TEXT;
      if (!known.has(p.id) && !has(next, p) && fits) next.push(p);
    }
    if (next.length > list.length) settings.set("instructionBlocks", next);
  }
  settings.set("presetsSeen", PRESETS.map((p) => p.id));
}

/** The ones that are on and meant for this kind of work, as a model reads them. */
export const inWords = (list: Instruction[] = [], work: "build" | "debug" = "build", game = true) =>
  list.filter((i) => i.on && i.text.trim() && (!i.for || i.for === work || (i.for === "game" && game))).map((i) => (i.title.trim() ? `## ${i.title.trim()}\n${i.text.trim()}` : i.text.trim())).join("\n\n");

/** Goes up when new games start with something the earlier ones should get as well. Home then offers to update those. */
export const GAMES = 1;
const ENGINES = /^(phaser|three|pixi\.js|@babylonjs\/core|babylonjs|@react-three\/fiber|@dimforge\/rapier.*|cannon-es|matter-js|planck|kaboom|kaplay|excalibur|melonjs|playcanvas|chess\.js|boardgame\.io)$/;
/** Whether it's a game or a simulation, from what it's called and what it's built with. */
export function isGame(repo: Pick<Repo, "path" | "name" | "description">): boolean {
  return gameRequest(`${repo.name} ${repo.description}`) || uses(repo, ENGINES);
}
/** Whether what's drawn in it is 3D, as in Launchpad's own 3D games. */
export const isSolid = (repo: Pick<Repo, "path">) => uses(repo, /^(three|@react-three\/fiber|@babylonjs\/core|babylonjs|playcanvas)$/);
function uses(repo: Pick<Repo, "path">, what: RegExp) {
  try {
    const { dependencies } = JSON.parse(readFileSync(path.join(repo.path, "package.json"), "utf8")) as { dependencies?: object };
    return Object.keys(dependencies ?? {}).some((d) => what.test(d));
  } catch {
    return false;
  }
}
