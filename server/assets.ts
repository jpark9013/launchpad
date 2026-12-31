import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { Seen } from "./agent/tools.ts";
import { DATA_DIR } from "./config.ts";
import { isGame } from "./instructions.ts";
import { openBrowser } from "./tryout.ts";
import type { Repo } from "./types.ts";

/**
 * Models and sounds for games, all CC0, made by scripts/assets.mjs. They're too big to come with Launchpad,
 * so the first game downloads them once, and each app gets copies of only what it uses.
 */
const KIT = { name: "assets-1", sha256: "2eb11e359a88d237a3a71a5cb6a52cd76db58a894b9af3ee112c8694f3fc4dce", bytes: 23589550 };
const FROM = `https://github.com/jpark9013/launchpad/releases/download/${KIT.name}/assets.tar.gz`;
const HOME = () => process.env.LAUNCHPAD_ASSETS ?? path.join(DATA_DIR, "assets", KIT.name);

export interface Asset {
  id: string; kind: "model" | "sound"; words: string; file: string; /** Pictures the model is painted with. */ needs: string[]; bytes: number;
  clips?: string[]; parts?: string[]; /** Width, height and depth. */ size?: number[]; /** How far its lowest point is from its own zero. */ base?: number; tris?: number; seconds?: number;
}

let coming: Promise<void> | undefined;
/** Downloads the kit the first time. Everyone who asks meanwhile waits for the same download. */
export async function fetchKit(signal?: AbortSignal) {
  if (existsSync(path.join(HOME(), "index.json"))) return;
  if (process.env.LAUNCHPAD_ASSETS) throw new Error("LAUNCHPAD_ASSETS doesn't hold an asset kit.");
  coming ??= download().finally(() => (coming = undefined));
  await Promise.race([coming, new Promise<never>((_, no) => signal?.addEventListener("abort", () => no(signal.reason as Error), { once: true }))]);
}
async function download() {
  const r = await fetch(FROM, { signal: AbortSignal.timeout(180_000) });
  if (!r.ok) throw new Error(`The art kit couldn't be downloaded (${r.status}).`);
  const data = Buffer.from(await r.arrayBuffer());
  if (createHash("sha256").update(data).digest("hex") !== KIT.sha256) throw new Error("The art kit that was downloaded isn't the one this Launchpad expects.");
  const home = HOME(), partial = `${home}.${process.pid}`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  writeFileSync(`${partial}.tar.gz`, data);
  try {
    await promisify(execFile)("tar", ["-xzf", `${partial}.tar.gz`, "-C", partial, "--strip-components", "1"]);
    renameSync(partial, home);
  } finally {
    rmSync(`${partial}.tar.gz`, { force: true });
    rmSync(partial, { recursive: true, force: true });
  }
}

let read: { from: string; at: number; all: Asset[] } | undefined;
export function assets(): Asset[] {
  const from = path.join(HOME(), "index.json"), at = statSync(from).mtimeMs;
  if (read?.from !== from || read.at !== at) read = { from, at, all: JSON.parse(readFileSync(from, "utf8")) as Asset[] };
  return read.all;
}
/** The name an app's code uses: sounds leave out their folder. */
export const nameOf = (a: Asset) => a.id.replace(/^sounds\//, "");

/** Words people use for things the kit calls something else. */
const ALSO: Record<string, string> = { pistol: "blaster", gun: "blaster", rifle: "blaster repeater", enemy: "skeleton soldier", zombie: "skeleton", monster: "skeleton", house: "building home", footstep: "impact light", step: "impact light", explosion: "destroy impact heavy", coin: "coin star", ship: "space lander", crate: "crate box", win: "fanfare success", lose: "failure", click: "ui tap", person: "character", road: "road street", ui: "digital tone notification" };
const wordsIn = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1).map((w) => (w.length > 3 ? w.replace(/(?<!s)s$/, "") : w));

/** The best matches first. What a thing is called counts for more than what fits its whole pack. */
export function findAssets(words: string, kind: Asset["kind"], most = 30): Asset[] {
  const asked = wordsIn(words), more = asked.flatMap((w) => wordsIn(ALSO[w] ?? ""));
  const score = (a: Asset) => {
    const name = wordsIn(a.id), about = wordsIn(a.words), hit = (w: string, by: number) => (name.includes(w) ? 4 * by : name.some((n) => n.startsWith(w) || (w.length > 4 && n.includes(w))) ? 2.5 * by : about.includes(w) ? by : 0);
    return asked.reduce((n, w) => n + hit(w, 1), 0) + more.reduce((n, w) => n + hit(w, 0.5), 0) - name.length * 0.05;
  };
  const seen = new Set<string>();
  return assets().filter((a) => a.kind === kind).map((a) => ({ a, n: score(a) })).filter((x) => x.n > 0.6).sort((x, y) => y.n - x.n || x.a.id.localeCompare(y.a.id))
    .filter(({ a }) => { const plain = a.id.replace(COLOR, ""); return plain === a.id || (!seen.has(plain) && seen.add(plain)); }).slice(0, most).map((x) => x.a);
}
const COLOR = /-(blue|green|red|yellow)$/;
/** The same thing in other colours, which would only crowd out what else there is. */
const colors = (a: Asset) => (COLOR.test(a.id) ? assets().filter((b) => b.id !== a.id && COLOR.test(b.id) && b.id.replace(COLOR, "") === a.id.replace(COLOR, "")).map((b) => b.id.match(COLOR)![1]) : []);

/** Copies pieces into an app, with the pictures they need. Returns the names it doesn't know. */
export function copyAssets(dir: string, names: string[]) {
  const by = new Map(assets().map((a) => [nameOf(a), a])), unknown: string[] = [];
  for (const n of new Set(names.map((n) => n.replace(/^sounds\//, "").replace(/\.(glb|m4a)$/, "")))) {
    const a = by.get(n);
    if (!a) { unknown.push(n); continue; }
    for (const f of [a.file, ...a.needs]) {
      const to = path.join(dir, "public", f);
      mkdirSync(path.dirname(to), { recursive: true });
      if (!existsSync(to)) cpSync(path.join(HOME(), f), to);
    }
  }
  if (names.length > unknown.length) cpSync(path.join(HOME(), "LICENSES.txt"), path.join(dir, "public", "art-licenses.txt"));
  return unknown;
}
/** What the code of an app names from the kit. */
export function namedIn(sources: string[]) {
  const said = new Set(sources.flatMap((s) => [...s.matchAll(/["'`]([a-z0-9][a-z0-9/-]+)["'`]/g)].map((m) => m[1])));
  return assets().map(nameOf).filter((n) => said.has(n));
}

/* ---------- For models ---------- */

export const usesArt = (repo: Repo) => Boolean(repo.template) && repo.template !== "service" && !process.env.LAUNCHPAD_NO_ART && isGame(repo);
export const FindArt = z.object({ words: z.string().describe('What it should be, in a few plain words: "pine tree", "wooden crate", "heavy impact". The names of whole sets work too: "dungeon", "city", "space"'), kind: z.enum(["model", "sound"]).optional().describe("model is the default") });
export const UseArt = z.object({ names: z.array(z.string()).min(1).max(80).describe("Names exactly as find_art gave them") });

const about = (a: Asset) => a.kind === "sound"
  ? `${nameOf(a)}  ${a.seconds} s`
  : `${a.id}  ${a.size?.join(" x ")} (wide, high, deep)${Math.abs(a.base ?? 0) > 0.02 ? `, lowest point at ${a.base}` : ""}, ${a.tris} triangles, ${Math.round(a.bytes / 1000)} KB${colors(a).length ? `, also ending in ${colors(a).join(", ")}` : ""}${a.clips?.length ? `\n    animations: ${a.clips.join(", ")}` : ""}${(a.parts?.length ?? 0) > 1 ? `\n    parts: ${a.parts!.slice(0, 16).join(", ")}` : ""}`;

export async function findArt({ words, kind = "model" }: z.infer<typeof FindArt>, signal?: AbortSignal): Promise<string | Seen> {
  await fetchKit(signal);
  const found = findAssets(words, kind);
  if (!found.length) return `Nothing in the kit fits "${words}". Try a plainer word, or make it in code. The sets are: ${[...new Set(assets().filter((a) => a.kind === kind).map((a) => a.id.split("/")[kind === "model" ? 0 : 1].split("-")[0]))].join(", ")}.`;
  const text = `${found.length} ${kind}s, best first. use_art copies the ones you want into the app.\n\n${found.map(about).join("\n")}`;
  const sheet = kind === "model" ? await picture(found).catch(() => null) : null;
  return sheet ? { text, pictures: [sheet] } : text;
}
/** All of them side by side with their names, since a name says little about how something looks. */
async function picture(found: Asset[]) {
  const browser = await openBrowser();
  if (!browser) return null;
  try {
    const page = await browser.newPage({ viewport: { width: 1008, height: 200 } });
    const cells = found.map((a) => `<figure><img src="data:image/jpeg;base64,${readFileSync(path.join(HOME(), "thumbs", `${a.id.replace("/", "--")}.jpg`)).toString("base64")}"><figcaption>${a.id.replace("/", "/<wbr>")}</figcaption></figure>`);
    await page.setContent(`<style>body{margin:0;display:grid;grid-template-columns:repeat(6,1fr);gap:4px;padding:4px;background:#fff;font:13px system-ui}figure{margin:0;text-align:center}img{width:100%;height:128px;object-fit:contain}figcaption{overflow-wrap:anywhere}</style>${cells.join("")}`);
    return { type: "image/jpeg", data: (await page.screenshot({ type: "jpeg", quality: 75, fullPage: true })).toString("base64") };
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function useArt({ names }: z.infer<typeof UseArt>, repo: Repo, signal?: AbortSignal) {
  await fetchKit(signal);
  const unknown = copyAssets(repo.path, names), good = names.length - unknown.length;
  return `${good ? `Copied ${good}. Models are at /models/<name>.glb and sounds at /sounds/<name>.m4a.` : "Copied nothing."}${unknown.length ? ` The kit has nothing called ${unknown.join(", ")}: use find_art for the exact names.` : ""}`;
}
