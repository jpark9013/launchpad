import { settings } from "./db.ts";
import type { Instruction } from "./types.ts";

/** What holds for every app. Versions up to 1.3 kept a single text, which becomes the first block. */
export function forEveryApp(): Instruction[] {
  const before = settings.get("instructions", "").trim();
  return settings.get<Instruction[]>("instructionBlocks", before ? [{ id: "first", title: "General", text: before, on: true }] : []);
}

/** The ones that are on, as a model reads them. */
export const inWords = (list: Instruction[] = []) =>
  list.filter((i) => i.on && i.text.trim()).map((i) => (i.title.trim() ? `## ${i.title.trim()}\n${i.text.trim()}` : i.text.trim())).join("\n\n");
