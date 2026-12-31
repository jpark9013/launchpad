import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { secretWith } from "../library/rooms/ticket.ts";
import { launch } from "./harness.ts";
import { gitRepo, patient } from "./helpers.ts";

const app = launch();
const { call, parent, remotes, runTo } = app;
const deploys = () => (existsSync(path.join(remotes, "fly-deploys")) ? readFileSync(path.join(remotes, "fly-deploys"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; files: string[] }) : []);

const MAIN = `import { every, need, start, store } from "./service.ts";
every("Play", "1m", async () => {
  if (!need("LICHESS_TOKEN")) return "No token yet";
  store.set("games", store.get("games", 0) + 1);
});
start();
`;
let repoId = "";

test("one prompt becomes a checked, running bot on Fly.io, once Fly.io is connected", { timeout: patient(240_000) }, async () => {
  expect((await call("PUT", "/api/connections/claude", { key: "fake-claude-key-0123456789" })).status).toBe(200);
  app.plan = { kind: "service", name: "Taken", slug: "taken", description: "Plays chess on Lichess.", backend: true, access: "invite", secrets: [{ name: "LICHESS_TOKEN", why: "to play as the bot" }], brief: ["Accept rapid games"], level: 3, size: 3, parts: 1 };
  app.script = ({ n }) => [{ calls: [{ name: "write_file", input: { path: "src/main.ts", content: MAIN } }] }, { text: "The bot plays." }][n] ?? { text: "Extra." };
  const first = await runTo({ mode: "create", prompt: "an online chess bot" });
  expect(first.run.error).toBeNull();
  expect(first.run.needs).toEqual(["fly"]);
  expect(deploys()).toEqual([]);
  repoId = first.run.repoId!;
  const dir = path.join(parent, "taken");
  expect(readFileSync(path.join(dir, "fly.toml"), "utf8")).toMatch(/primary_region = "[a-z]{3}"/);
  // A backend was planned, but these have their own storage: no accounts, no Postgres.
  expect(existsSync(path.join(dir, "db"))).toBe(false);

  // The browser sign-in, start to finish: a narrower token is kept and the sign-in itself is thrown away.
  await call("POST", "/api/signin/fly");
  for (let i = 0; i < 100 && (await call("GET", "/api/signin/fly")).json.state !== "done"; i++) await new Promise((r) => setTimeout(r, 100));
  expect((await call("GET", "/api/signin/fly")).json).toEqual({ state: "done" });
  expect((await call("GET", "/api/connections")).json.fly).toMatchObject({ ok: true, account: "Tester" });

  await call("PUT", `/api/repos/${repoId}/secrets/LICHESS_TOKEN`, { value: "lichess-secret-value" });
  writeFileSync(path.join(dir, ".env"), "LOCAL=only");
  const { run, events } = await runTo({ mode: "ship", repoId, prompt: "" });
  expect(run.error).toBeNull();
  expect(run.needs).toEqual([]);
  expect(run.url).toBe(`http://127.0.0.1:${app.services.port}`);
  const name = app.services.seen.fly.apps.at(-1)!;
  expect(name).toMatch(/^taken-[a-z0-9]+$/); // names are shared by everyone on Fly.io
  const [d] = deploys();
  expect(d.args).toEqual(expect.arrayContaining(["--app", name, "--remote-only", "--ha=false"]));
  expect(d.files).toEqual(expect.arrayContaining(["Dockerfile", "fly.toml", path.join("src", "main.ts")]));
  expect(d.files.filter((f) => f === ".env" || f.startsWith("node_modules") || f.startsWith(".git" + path.sep))).toEqual([]);
  expect(app.services.seen.fly.secrets).toEqual({ LICHESS_TOKEN: "lichess-secret-value" });
  expect([...app.services.seen.fly.auth].every((a) => a.startsWith("FlyV1 fm2_"))).toBe(true);
  expect(events.some((e) => e.type === "notice" && /about \$2\.19 a month/.test(e.data.text))).toBe(true);
  const kept = JSON.stringify(events) + JSON.stringify(app.services.seen.requests.filter((r) => r.path.startsWith("/anthropic")));
  expect(kept).not.toMatch(/lichess-secret-value|fm2_/);
});

test("its log can be read without showing keys, and it can be stopped and started", async () => {
  const { logs } = (await call("GET", `/api/repos/${repoId}/logs`)).json;
  expect(logs).toContain("app log line");
  expect(logs).not.toContain("fm2_");
  app.services.seen.power.length = 0;
  const paused = (await call("POST", `/api/repos/${repoId}/services`, { action: "pause", services: ["fly"] })).json.repo;
  expect(paused).toMatchObject({ paused: ["fly"], status: { health: null } });
  expect(paused.status.deployments[0]).toMatchObject({ source: "fly", state: "canceled" });
  const resumed = (await call("POST", `/api/repos/${repoId}/services`, { action: "resume", services: ["fly"] })).json.repo;
  expect(resumed.paused).toEqual([]);
  expect(resumed.status.deployments[0].state).toBe("ready");
  expect(app.services.seen.power).toEqual(["fly cordon", "fly uncordon"]);
  await call("DELETE", `/api/repos/${repoId}/secrets/LICHESS_TOKEN`);
  expect(app.services.seen.fly.secrets).toEqual({ LICHESS_TOKEN: null });
});

test("a failed deploy goes back to be fixed, and an oversized machine is refused", { timeout: patient(120_000) }, async () => {
  const dir = path.join(parent, "taken");
  writeFileSync(path.join(remotes, "fly-fail"), "");
  let step = 0;
  app.script = ({ body }) => (JSON.stringify(body.messages).includes("deployed to Fly.io and doesn't work there") && !step++ ? { calls: [{ name: "write_file", input: { path: "src/fix.ts", content: "export const fixed = true;\n" } }] } : { text: "Fixed." });
  const { run } = await runTo({ mode: "ship", repoId, prompt: "" });
  expect(run.error).toBeNull();
  expect(execFileSync("git", ["log", "--format=%s", "-1"], { cwd: dir, encoding: "utf8" })).toBe("Fix the Fly.io deploy\n");
  expect(deploys()).toHaveLength(3);

  const toml = readFileSync(path.join(dir, "fly.toml"), "utf8");
  writeFileSync(path.join(dir, "fly.toml"), toml.replace("256mb", "16gb"));
  expect((await runTo({ mode: "ship", repoId, prompt: "" })).run.error).toMatch(/more than 2 GB/);
  expect(deploys()).toHaveLength(3);
});

test("an imported bot with no web address deploys without its folder being touched", { timeout: patient(60_000) }, async () => {
  const dir = gitRepo({ "requirements.txt": "discord.py\n", "bot.py": "print('hi')\n" });
  const [repo] = (await call("POST", "/api/repos", { paths: [dir] })).json.repos;
  expect(repo.analysis).toMatchObject({ target: "fly", automatic: true });
  const { run, events } = await runTo({ mode: "ship", repoId: repo.id, prompt: "" });
  expect(run.error).toBeNull();
  expect(run.url).toBeNull();
  expect(events.some((e) => e.type === "notice" && e.data.text === "It's running on Fly.io.")).toBe(true);
  expect(deploys().at(-1)!.files).toEqual(["Dockerfile", "bot.py", "fly.toml", "requirements.txt"]);
  expect(existsSync(path.join(dir, "Dockerfile"))).toBe(false);
  // The person can send it elsewhere.
  expect((await call("PATCH", `/api/repos/${repo.id}`, { host: "vercel" })).json.repo.host).toBe("vercel");
  expect((await runTo({ mode: "ship", repoId: repo.id, prompt: "" })).run.needs).toEqual(["vercel"]);
});

test("removing it from Fly.io deletes that app and nothing else", async () => {
  const before = (await call("GET", `/api/repos/${repoId}`)).json.repo;
  const { repo, failed } = (await call("POST", `/api/repos/${repoId}/services`, { action: "remove", services: ["fly"], confirm: before.name })).json;
  expect(failed).toEqual([]);
  expect(repo).toMatchObject({ flyApp: null, liveUrl: null, github: before.github });
  expect(app.services.seen.gone).toEqual([before.flyApp]);
});

test("all apps share one room server, which each gets its own way into at Ship", { timeout: patient(120_000) }, async () => {
  const { seen } = app.services, before = deploys().length, rooms = async (method: string) => (await call(method, "/api/rooms")).json;
  await call("PUT", "/api/connections/vercel", { key: "fake-vercel-key-0123456789" });
  const dir = gitRepo({ "package.json": '{"name":"meet","dependencies":{"next":"16.0.0"}}', "app/page.tsx": "export default () => null;", "common/rooms/server.ts": "export {};" });
  const id = (await call("POST", "/api/repos", { paths: [dir] })).json.repos[0].id;
  const ship = async () => { const r = await runTo({ mode: "ship", repoId: id, prompt: "" }); expect(r.run.error).toBeNull(); return JSON.stringify(r.events).includes("can't meet in this app's live rooms yet"); };
  expect(await ship()).toBe(true);
  expect([seen.env.ROOMS_ID, (await rooms("GET")).rooms]).toEqual([undefined, { on: null, old: false, apps: [], without: [expect.any(String)] }]);

  writeFileSync(path.join(remotes, "fly-fail"), "");
  const had = [...seen.fly.apps];
  expect((await rooms("POST")).error).toMatch(/couldn't put the room server online/);
  expect([seen.fly.apps, (await rooms("GET")).rooms.on]).toEqual([had, null]); // nothing is left behind, or costs anything

  expect((await rooms("POST")).rooms).toMatchObject({ on: "live-rooms", old: false });
  expect(deploys().at(-1)!.files).toEqual(["Dockerfile", "fly.toml", "hub.ts", "main.ts", "package-lock.json", "package.json", "ticket.ts"]);
  expect(deploys()).toHaveLength(before + 2);
  expect(await ship()).toBe(false);
  expect(seen.env).toMatchObject({ ROOMS_URL: `ws://127.0.0.1:${app.services.port}`, ROOMS_ID: expect.stringMatching(new RegExp(`^[\\w-]{43}\\.${id}$`)) });
  // The room server can tell that id's secret from its own key, and the app never sees that key.
  expect(secretWith(seen.fly.secrets.ROOMS_KEY!)(seen.env.ROOMS_ID)).toBe(seen.env.ROOMS_SECRET);
  expect(Object.values(seen.env)).not.toContain(seen.fly.secrets.ROOMS_KEY);
  expect((await rooms("GET")).rooms).toMatchObject({ apps: [expect.any(String)], without: [] });

  expect((await rooms("DELETE")).rooms.on).toBeNull();
  expect(seen.fly.apps).toEqual(had);
  expect(await ship()).toBe(true);
  expect([seen.env.ROOMS_URL, seen.env.ROOMS_ID, seen.env.ROOMS_SECRET]).toEqual([undefined, undefined, undefined]);
});
