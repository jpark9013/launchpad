import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { LENT } from "../server/agent/tools.ts";
import { copyAssets, fetchKit, findAssets, namedIn, useArt } from "../server/assets.ts";
import { flowsFor, pointsFor } from "../server/checklists.ts";
import { type Kit, kitFor, sampleFor, THEMES } from "../server/creation.ts";
import { createPrompt, judgePrompt } from "../server/prompts.ts";
import { writeTemplate } from "../server/scaffold.ts";
import type { Plan } from "../server/triage.ts";
import { firstPicks, requestFor, TEMPLATES } from "../web/templates.ts";
import { repo, tmp } from "./helpers.ts";

const asked = (id: string) => { const t = TEMPLATES.find((t) => t.id === id)!; return requestFor(t, firstPicks(t)); };
const start = (id: string) => kitFor(asked(id), { from: id });

test("a request begins from the starter that suits it, and from none where one would be in the way", () => {
  expect(Object.fromEntries(["shooter", "racing", "flight", "ramps", "sandbox", "horror", "chess", "platformer", "groceries"].map((id) => [id, sampleFor(asked(id))]))).toEqual({ shooter: "walk", racing: "drive", flight: "fly", ramps: "surf", sandbox: "walk", horror: "walk", chess: null, platformer: null, groceries: null });
  for (const said of ["make a surf game with hard maps", "csgo bhop maps", "bunny hop game", "A surf and bhop game like in Counter-Strike"]) expect(sampleFor(said), said).toBe("surf");
  for (const said of ["A surfing game where you ride ocean waves", "A 2D bhop game", "An app to surf the web"]) expect(sampleFor(said), said).toBeNull();
  expect(sampleFor("A 2D racing game with pixel art")).toBeNull();
  expect(sampleFor("A site about 3D printing")).toBeNull();
  expect(start("trip")).toEqual({ theme: "trail", group: "trip", groups: "trips", solo: false });
  expect(start("habits")).toMatchObject({ solo: true });
  for (const id of ["chess", "blog", "price", "assistant", "landing", "weather"]) expect(start(id), id).toBeNull();
  expect(kitFor("Track my reading list and what I thought of each book", {})).toBeTruthy();
  expect(kitFor("Track my reading list", { session: "memory" })).toBeNull();
  expect(kitFor("A game where you do chores", {})).toBeNull();
  expect(kitFor("A landing page for my habit tracker", {})).toBeNull();
  expect(kitFor(asked("groceries").replace(/$/, " It's compact, showing a lot at once."), { from: "groceries" })?.theme).toBe("ledger");
});

test("every template with a starter says what good means, and both who builds it and who tries it hear that", () => {
  const with3d = TEMPLATES.filter((t) => t.kind === "web" && sampleFor(asked(t.id))), daily = TEMPLATES.filter((t) => start(t.id));
  expect(with3d).toHaveLength(7);
  expect(daily).toHaveLength(17);
  for (const t of [...with3d, ...daily]) {
    const r = repo(tmp(), { from: t.id, name: t.name, description: t.group === "Games" ? "A game" : "" }), points = pointsFor(r);
    expect(flowsFor(r).length, t.id).toBeGreaterThan(1);
    expect(points.length, t.id).toBeGreaterThan(17);
    expect(new Set(points).size).toBe(points.length);
  }
  const r = repo(tmp(), { from: "split", name: "Even" }), plan = { kind: "web", backend: true, name: "Even", secrets: [], brief: [] } as unknown as Plan;
  const told = createPrompt("Split bills", plan, pointsFor(r), flowsFor(r), null, start("split")), tried = judgePrompt("Split bills", pointsFor(r), flowsFor(r), false, "");
  for (const text of [told, tried]) (expect(text).toContain("Cents are never lost or invented"), expect(text).toContain("Settle up, mark a payment"));
  expect(told).toContain("data/kinds.ts");
  expect(told).not.toContain("components/workspace.tsx");
  expect(flowsFor(repo(tmp(), { name: "Imported" }))).toEqual([]);
});

const plan = { kind: "web" as const, name: "Our Things", description: "What we have", slug: "our-things" };
const read = (dir: string, f: string) => readFileSync(path.join(dir, f), "utf8");
/** Installing goes by the lockfile alone, so one that's behind package.json would stop every new app. */
function sound(dir: string) {
  const { dependencies, devDependencies } = JSON.parse(read(dir, "package.json")), lock = JSON.parse(read(dir, "package-lock.json")).packages;
  expect(lock[""].dependencies).toEqual(dependencies);
  expect(lock[""].devDependencies).toEqual(devDependencies);
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
  expect(files.filter((f) => /package\.patch|\.append\.md|lock\.accounts|\/samples\//.test(f))).toEqual([]);
  for (const f of files.filter((f) => /\.(tsx?|mjs|json|md|css)$/.test(f) && !/(package-lock\.json|check\.mjs)$/.test(f))) expect(/__APP_\w+|LAUNCHPAD_PLACEHOLDER/.exec(readFileSync(f, "utf8"))?.[0], f).toBeUndefined();
}

test("an everyday app starts whole, on the device alone or shared", () => {
  for (const backend of [false, true]) {
    const dir = path.join(tmp(), "app"), kit: Kit = { theme: "enamel", group: "household", groups: "households", solo: false };
    writeTemplate(dir, { ...plan, backend }, { kit });
    sound(dir);
    expect(read(dir, "app/globals.css")).toContain('"../themes/enamel.css"');
    expect(read(dir, "lib/app.ts")).toMatch(new RegExp(`color: "${THEMES.enamel}"[\\s\\S]*group: "household",\\s+groups: "households"[\\s\\S]*solo: false`));
    expect(existsSync(path.join(dir, "app/api/groups/[id]/sync/route.ts"))).toBe(backend);
    expect(existsSync(path.join(dir, "app/api/workspace"))).toBe(false);
    expect(readdirSync(path.join(dir, "themes")).filter((f) => f.endsWith(".css")).map((f) => f.slice(0, -4)).sort()).toEqual(Object.keys(THEMES).sort());
    expect(read(dir, "AGENTS.md")).not.toContain("workspace");
    if (backend) expect(readdirSync(path.join(dir, "drizzle")).filter((f) => f.endsWith(".sql"))).toEqual(["0000_start.sql"]);
  }
});

/** A kit of a few pieces, in the form the real one has. */
function smallKit() {
  const home = tmp(), piece = (id: string, words: string, kind = "model") => ({ id, kind, words, file: kind === "model" ? `models/${id}.glb` : `${id}.m4a`, needs: kind === "model" ? ["models/city/colors.png"] : [], bytes: 1000, size: [1, 2, 1], tris: 100 });
  const all = [piece("arena/tree", "arena nature"), piece("halloween/tree-pine-orange", "halloween nature"), piece("skeletons/skeleton-minion", "skeletons undead"), piece("city/house-blue", "city building"), piece("city/house-red", "city building"), piece("sounds/ui-tap", "interface", "sound")];
  for (const f of all.flatMap((a) => [a.file, ...a.needs])) (mkdirSync(path.dirname(path.join(home, f)), { recursive: true }), writeFileSync(path.join(home, f), "x"));
  (writeFileSync(path.join(home, "index.json"), JSON.stringify(all)), writeFileSync(path.join(home, "LICENSES.txt"), "CC0"));
  vi.stubEnv("LAUNCHPAD_ASSETS", home);
  onTestFinished(() => void vi.unstubAllEnvs());
}

test("a 3D game starts whole, with the art its code names and tests of its own", () => {
  smallKit();
  for (const sample of ["walk", "drive", "fly", "surf"] as const) for (const backend of [false, true]) {
    const dir = path.join(tmp(), "game");
    writeTemplate(dir, { ...plan, backend }, { sample, playtest: true });
    sound(dir);
    for (const f of ["game/index.tsx", "engine/game.ts", "test/difficulty.mjs", "common/difficulty/index.ts", "common/game-loop", "common/perf-meter/index.ts", "components/meter.tsx"]) expect(existsSync(path.join(dir, f)), f).toBe(true);
    expect(read(dir, "tsconfig.json")).toContain('"allowImportingTsExtensions": true');
    // The performance display takes room at the top, and every game has to leave it.
    expect(read(dir, "game/hud.tsx"), sample).toContain("var(--meter)");
  }
});

test("the art kit finds things by the words people use, and copies only what it has", async () => {
  smallKit();
  expect(findAssets("pine tree", "model").map((a) => a.id)).toEqual(["halloween/tree-pine-orange", "arena/tree"]);
  expect(findAssets("zombies", "model")[0].id).toBe("skeletons/skeleton-minion");
  expect(findAssets("house", "model").map((a) => a.id)).toEqual(["city/house-blue"]); // the red one is mentioned beside it
  expect(findAssets("tap", "model")).toEqual([]);
  const dir = tmp();
  expect(copyAssets(dir, ["arena/tree", "arena/tree.glb", "sounds/ui-tap", "../../secret", "arena/nothing"])).toEqual(["../../secret", "arena/nothing"]);
  expect(readdirSync(path.join(dir, "public"), { recursive: true }).map(String).filter((f) => /\.\w+$/.test(f)).sort()).toEqual(["art-licenses.txt", "models/arena/tree.glb", "models/city/colors.png", "sounds/ui-tap.m4a"]);
  expect(await useArt({ names: ["arena/nothing"] }, repo(dir))).toContain("The kit has nothing called arena/nothing");
  expect(namedIn(['art.model("arena/tree")', "sound.play('ui-tap')", '"unknown/thing"'])).toEqual(["arena/tree", "ui-tap"]);
  expect(LENT).toEqual(expect.arrayContaining(["look", "find_art", "use_art"]));
});

test("a download that isn't the kit is thrown away", async () => {
  const wrong = Buffer.from("not the kit");
  vi.stubGlobal("fetch", async () => new Response(wrong));
  onTestFinished(() => void vi.unstubAllGlobals());
  await expect(fetchKit()).rejects.toThrow("isn't the one this Launchpad expects");
  const home = path.join(process.env.LAUNCHPAD_DATA!, "assets");
  expect(existsSync(home) ? readdirSync(home) : []).toEqual([]);
});
