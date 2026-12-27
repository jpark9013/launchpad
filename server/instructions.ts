import { settings } from "./db.ts";
import { PRESETS } from "./presets.ts";
import type { Instruction } from "./types.ts";

/** What holds for every app: the presets, until the person changes something. Versions up to 1.3 kept a single text, which becomes the first block. */
export function forEveryApp(): Instruction[] {
  const before = settings.get("instructions", "").trim();
  return settings.get<Instruction[]>("instructionBlocks", before ? [{ id: "first", title: "General", text: before, on: true }] : PRESETS);
}

/** The ones that are on and meant for this kind of work, as a model reads them. */
export const inWords = (list: Instruction[] = [], work: NonNullable<Instruction["for"]> = "build") =>
  list.filter((i) => i.on && i.text.trim() && (!i.for || i.for === work)).map((i) => (i.title.trim() ? `## ${i.title.trim()}\n${i.text.trim()}` : i.text.trim())).join("\n\n");
