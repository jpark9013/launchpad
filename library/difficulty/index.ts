/** A profile controls inputs only. Never change the physics, win condition, or map for the bot. */
export type Profile = "idle" | "casual" | "regular" | "expert";
export interface Level { id: string; tier: "easy" | "normal" | "hard" | "extreme" }
type Play = (level: Level, profile: Profile, seed: number) => boolean | Promise<boolean>;
const trials = 12;

/**
 * Every profile sees the same seeds. An attempt is one go by the game's own rules, and a clear is what the game calls winning:
 * falls cost what they cost a player, and nothing is tried twice. Extreme is for people who come back for a map, so an expert often fails it too.
 */
export async function checkDifficulty(levels: readonly Level[], play: Play) {
  if (!levels.length || !levels.some((l) => l.tier === "hard" || l.tier === "extreme")) throw new Error("Include the hardest playable challenges.");
  const seen = new Set<string>();
  const failures: string[] = [];
  const report = [];
  for (const level of levels) {
    if (!level.id || seen.has(level.id) || !["easy", "normal", "hard", "extreme"].includes(level.tier)) throw new Error("Use distinct level IDs and valid tiers.");
    seen.add(level.id);
    const wins = { idle: 0, casual: 0, regular: 0, expert: 0 };
    for (let seed = 1; seed <= trials; seed++) {
      for (const player of Object.keys(wins) as Profile[]) {
        const result = await play(level, player, seed);
        if (typeof result !== "boolean") throw new Error("play must return whether this attempt won.");
        if (result) wins[player]++;
      }
    }
    report.push({ ...level, trials, ...wins });
    const fail = (reason: string) => failures.push(`${level.id} (${level.tier}) ${reason}. Clears out of ${trials} ${JSON.stringify(wins)}`);
    if (wins.idle) fail("can be won without input");
    if (wins.expert < (level.tier === "extreme" ? 1 : 6)) fail("needs a reliable winning route with normal controls");
    if (level.tier === "easy" && wins.casual < 7) fail("needs a gentler introduction");
    if (level.tier === "normal" && wins.regular < 6) fail("needs a more forgiving middle step");
    if (level.tier === "hard" && (wins.casual > 2 || wins.regular > 5 || wins.expert - wins.regular < 4)) {
      fail("needs more skill separation. Combine mechanics and close shortcuts");
    }
    if (level.tier === "extreme" && (wins.casual || wins.regular > 1 || wins.expert > 9)) fail("is no harder than hard. Ask for more at once, and more precisely");
  }
  if (failures.length) throw new Error(failures.join("\n"));
  return report;
}
