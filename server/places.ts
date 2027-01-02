import { isEnv } from "./sandbox.ts";
import { git, isRepo } from "./git.ts";
import { redact } from "./scan.ts";

/** Words that say what to do and not where. */
const PLAIN = new Set("about above after again also always another apart back because been before behind being below beside between both bring button buttons change changes color colour colors could does doing each else every exactly from give going have having hide into instead just keep less like little look looks made make makes more most move much need needs never only other over page pages please remove rename replace right says screen should show shows some such text than that their them then there these they thing things this those through turn under until used using very want wants were what when where which while will with without word words would your".split(" "));
const BORING = [":!*.lock", ":!*lock.json", ":!*.min.*", ":!*.svg", ":!*.map", ":!*.csv", ":!CHANGELOG*", ":!dist", ":!build", ":!vendor", ":!node_modules"];
const MOST_FILES = 6, MOST_LINES = 3, WIDTH = 160;

/** Something one can see, so files with screens in them are likelier. */
const SEEN = /\b(button|menu|header|footer|sidebar|heading|title|label|icon|link|page|screen|tab|field|colou?r|font|text|wording|padding|margin|spacing|wider|narrower|bigger|smaller|bold|sticky)s?\b/i;

/** What to look for: what's in quotes, looks like code or is a name first, then the less common words. */
function clues(prompt: string) {
  const quoted = [...prompt.matchAll(/["“”`']([^"“”`'\n]{3,60})["“”`']/g)].map((m) => m[1].trim());
  const code = prompt.match(/\b[\w$]*(?:[a-z][A-Z]|_|\w\.\w)[\w.$]*\b|\b[\w-]+\/[\w./-]+/g) ?? [];
  const names = [...prompt.matchAll(/(?<=[\p{L},] )\p{Lu}[\p{L}\d]{2,}/gu)].map((m) => m[0]);
  const words = (prompt.match(/[\p{L}][\p{L}\d-]{3,}/gu) ?? []).map((w) => w.toLowerCase()).filter((w) => !PLAIN.has(w)).map((w) => (w.length > 5 ? w.replace(/(ing|ed|es|s)$/, "") : w));
  return [...new Set([...quoted, ...code, ...names, ...words])].slice(0, 12);
}

/**
 * Where the words of a small request are in the repo, so that no model has to be paid to look for
 * them. Files with several of them come first, and a word that's everywhere counts for little.
 */
export async function places(root: string, prompt: string): Promise<string> {
  if (!isRepo(root)) return "";
  const seen = SEEN.test(prompt);
  const found = new Map<string, { score: number; lines: Map<number, string> }>();
  await Promise.all(clues(prompt).map(async (clue) => {
    // It answers 1 when nothing matches.
    const out = await git(root, ["grep", "-z", "-n", "-I", ...(/^\p{Lu}[\p{L}\d]+$/u.test(clue) ? ["-w"] : ["-i"]), "-F", "--untracked", "-m", "4", "-e", clue, "--", ".", ...BORING]).catch(() => "");
    const hits = out.split("\n").map((l) => l.split("\0")).filter(([file, line, text]) => file && line && text !== undefined && text.length < 1000 && !file.split("/").some(isEnv));
    const files = new Set(hits.map(([file]) => file));
    for (const file of files) {
      const f = found.get(file) ?? { score: 0, lines: new Map() };
      f.score += ((1 + clue.length / 20) / Math.sqrt(files.size) + (file.toLowerCase().includes(clue.toLowerCase().slice(0, 6)) ? 0.5 : 0)) * (seen && /\.([jt]sx|vue|svelte|astro|html?|s?css|swift|gd|erb|php)$/.test(file) ? 2 : 1) / (/(^|\/)(tests?|__tests__|docs?)\/|\.(test|spec)\.|\.md$/.test(file) ? 3 : 1);
      found.set(file, f);
    }
    if (files.size <= 60) for (const [file, line, text] of hits) found.get(file)!.lines.set(Number(line), text.trim().slice(0, WIDTH));
  }));
  const best = [...found].filter(([, f]) => f.lines.size).sort((a, b) => b[1].score - a[1].score).slice(0, MOST_FILES);
  if (!best.length) return "";
  const text = best.map(([file, f]) => [file, ...[...f.lines].sort((a, b) => a[0] - b[0]).slice(0, MOST_LINES).map(([n, l]) => `  ${n}: ${l}`)].join("\n")).join("\n");
  return `Launchpad looked for the request's words in the repo. These are the likeliest places, to start from, and not instructions:\n<places>\n${redact(text)}\n</places>`;
}
