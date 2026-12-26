import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect } from "vitest";
import type { Run, RunEvent } from "../server/types.ts";
import { fakes, type Script } from "./fakes.ts";
import { tmp } from "./helpers.ts";

/** The real server in its own process, with every outside service faked. */
export function launch(env: Record<string, string> = {}, web = false) {
  const parent = tmp();
  const remotes = tmp();
  const PORT = 20_000 + Math.floor(Math.random() * 20_000);
  const base = `http://127.0.0.1:${PORT}`;
  let server: ChildProcess;
  let log = "";
  const app = {
    parent, remotes, base, port: PORT, token: "",
    services: undefined as unknown as Awaited<ReturnType<typeof fakes>>,
    script: (() => ({ text: "Done." })) as Script,
    plan: {} as object,
    async call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
      const r = await fetch(base + url, { method, redirect: "manual", headers: { cookie: `launchpad=${app.token}`, "x-launchpad": "1", "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      return { status: r.status, json: text.startsWith("{") ? JSON.parse(text) : text };
    },
    async runTo(body: object): Promise<{ run: Run; events: RunEvent[] }> {
      const started = await app.call("POST", "/api/runs", body);
      expect(started.json.error).toBeUndefined();
      const id = started.json.run.id;
      // Reading the stream to its end is also the test that it ends.
      const text = await (await fetch(`${base}/api/runs/${id}/events`, { headers: { cookie: `launchpad=${app.token}` } })).text();
      const events = text.split("\n").filter((l) => l.startsWith("data: {")).map((l) => JSON.parse(l.slice(6)) as RunEvent);
      const { run } = (await app.call("GET", `/api/runs/${id}`)).json;
      // Where the time went, for a build machine that's slower than expected.
      if (process.env.SHOW) for (const [i, e] of events.entries()) if (i && e.at - events[i - 1].at > 5000) console.log(`${Math.round((e.at - events[i - 1].at) / 1000)}s before`, e.type, JSON.stringify(e.data).slice(0, 200));
      if (process.env.SHOW && run.error) console.log(run.error, events.findLast((e) => e.type === "tool" && e.data.name === "check")?.data);
      return { run, events };
    },
  };
  beforeAll(async () => {
    app.services = await fakes((t) => app.script(t), () => app.plan);
    // A stand-in for `gh`: one account, repos that are plain folders, no network.
    const gh = path.join(tmp(), "gh.mjs");
    writeFileSync(gh, `import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2), root = ${JSON.stringify(remotes)};
const what = a.slice(0, 2).join(" ");
if (a.at(-1) === ".plan.name") console.log("free");
else if (what === "api user") console.log("tester");
else if (/^api repos\\/.*\\/issues\\?/.test(what)) console.log(existsSync(root + "/issues") ? readFileSync(root + "/issues", "utf8") : "[]");
else if (a.at(-1) === ".description" && existsSync(root + "/" + a[1].slice(6) + ".about")) console.log(readFileSync(root + "/" + a[1].slice(6) + ".about", "utf8"));
else if (a.at(-1) === ".permissions.push") console.log(existsSync(root + "/" + a[1].slice(6) + ".git"));
else if (what === "pr create") { appendFileSync(root + "/pulls", JSON.stringify(a) + "\\n"); console.log("https://github.com/" + a[a.indexOf("--repo") + 1] + "/pull/1"); }
else if (what === "pr view" && a.at(-1).includes("statusCheckRollup")) {
  const made = existsSync(root + "/pulls") ? readFileSync(root + "/pulls", "utf8").trim().split("\\n").map((l) => JSON.parse(l)).findLast((p) => p[p.indexOf("--head") + 1] === a[2]) : null;
  if (!made) { console.error('no pull requests found for branch "' + a[2] + '"'); process.exit(1); }
  const head = execFileSync("git", ["-C", root + "/" + a[a.indexOf("--repo") + 1] + ".git", "rev-parse", a[2]], { encoding: "utf8" }).trim();
  console.log(JSON.stringify({ state: existsSync(root + "/merged") ? "MERGED" : "OPEN", url: "https://github.com/x/pull/1", title: made[made.indexOf("--title") + 1], headRefOid: head, statusCheckRollup: [{ status: "COMPLETED", conclusion: "SKIPPED" }, existsSync(root + "/checks") ? { status: "COMPLETED", conclusion: readFileSync(root + "/checks", "utf8") } : { status: "IN_PROGRESS", conclusion: "" }] }));
}
else if (what === "pr merge") { appendFileSync(root + "/changed", a.join(" ") + "\\n"); writeFileSync(root + "/merged", ""); }
else if (what === "pr view") console.log(existsSync(root + "/merged") ? "MERGED" : "OPEN");
else if (a[0] === "workflow") appendFileSync(root + "/changed", a.join(" ") + "\\n");
else if (what.startsWith("api repos/")) process.exit(existsSync(root + "/" + a[1].slice(6) + ".git") ? 0 : 1);
else if (what === "repo create") { writeFileSync(root + "/" + a[2] + ".about", a[a.indexOf("--description") + 1] ?? ""); appendFileSync(root + "/created", a.join(" ") + "\\n"); execFileSync("git", ["init", "-q", "--bare", root + "/" + a[2] + ".git"]); }
else if (["repo archive", "repo unarchive", "repo edit"].includes(what)) appendFileSync(root + "/changed", a.join(" ") + "\\n");
else if (what === "repo delete") {
  if (existsSync(root + "/no-delete")) { console.error('HTTP 403: Must have admin rights to Repository. This API operation needs the "delete_repo" scope.'); process.exit(1); }
  renameSync(root + "/" + a[2] + ".git", root + "/" + a[2] + ".deleted");
}
else if (what === "api users/tester/settings/billing/usage/summary" && existsSync(root + "/billing")) console.log(JSON.stringify({ usageItems: [
  { product: "Actions", unitType: "Minutes", grossQuantity: 1000, grossAmount: 6, netAmount: 0 }, { product: "Actions", unitType: "GigabyteHours", grossQuantity: 5, grossAmount: 1, netAmount: 0 }] }));
else { console.error('gh: Not Found (HTTP 404) This API operation needs the "user" scope.'); process.exit(1); }
`);
    // Vercel's tool, asked only what the account has used.
    const vercelCli = path.join(tmp(), "vercel.mjs");
    writeFileSync(vercelCli, `if (process.argv.slice(2, 5).join(" ") !== "billing usage --json" || !process.env.VERCEL_TOKEN) process.exit(1);
console.log(JSON.stringify({ plan: "hobby", allowances: [{ name: "Fast Data Transfer", used: 95, limit: 100, unit: "GB", period: "rolling_30_days", overage: "blocked" }] }));`);
    // And for Fly.io's: it notes what it was given, and fails a deploy when told to.
    const flyctl = path.join(tmp(), "flyctl.mjs");
    writeFileSync(flyctl, `import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2), root = ${JSON.stringify(remotes)};
const what = a.slice(0, 2).join(" ");
const token = process.env.FLY_API_TOKEN;
if (what === "auth login") { console.log("Open this URL\\n\\n    https://fly.io/app/auth/cli/abc\\n"); writeFileSync(process.env.FLY_CONFIG_DIR + "/config.yml", "in"); }
else if (!token && !existsSync(process.env.FLY_CONFIG_DIR + "/config.yml")) { console.error("Error: no access token available"); process.exit(1); }
else if (what === "orgs list") console.log('{"other":"Other","personal":"Tester"}');
else if (what === "tokens create") console.log(JSON.stringify({ token: "FlyV1 fm2_minted" + "x".repeat(60) }));
else if (a[0] === "logs") console.log("app log line with " + token);
else if (a[0] === "deploy") {
  appendFileSync(root + "/fly-deploys", JSON.stringify({ args: a, files: readdirSync(".", { recursive: true }).sort() }) + "\\n");
  if (existsSync(root + "/fly-fail")) { const times = Number(readFileSync(root + "/fly-fail", "utf8") || 1); if (times > 1) writeFileSync(root + "/fly-fail", String(times - 1)); else rmSync(root + "/fly-fail"); console.error("Error: the build failed: missing module" + (existsSync(root + "/fly-says") ? readFileSync(root + "/fly-says", "utf8") : "")); process.exit(1); }
  console.log("deployed");
} else process.exit(1);
`);
    mkdirSync(path.join(remotes, "tester"));
    // Every build is an image of its own; going back names an old one.
    app.services.seen.fly.image = () => {
      const file = path.join(remotes, "fly-deploys");
      const all = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((l) => (JSON.parse(l) as { args: string[] }).args) : [];
      const last = all.at(-1);
      return last && (last.includes("--image") ? last[last.indexOf("--image") + 1] : `registry.fly.io/app:${all.length}`);
    };
    const fake = (s: string) => `http://127.0.0.1:${app.services.port}/${s}`;
    server = spawn(process.execPath, ["server/index.ts"], {
      env: {
        ...process.env,
        LAUNCHPAD_MASTER_KEY: randomBytes(32).toString("hex"), LAUNCHPAD_PARENT: parent, LAUNCHPAD_PORT: String(PORT), LAUNCHPAD_NO_OPEN: "1", LAUNCHPAD_LIVE_SCHEME: "http",
        // Never the real ChatGPT sign-in: its limits are the person's own.
        LAUNCHPAD_NO_CHATGPT: "1", LAUNCHPAD_GH: gh, LAUNCHPAD_VERCEL_CLI: vercelCli, LAUNCHPAD_FLYCTL: flyctl, LAUNCHPAD_FLY_URL: fake("fly"), LAUNCHPAD_FLY_HOST: `127.0.0.1:${app.services.port}`, LAUNCHPAD_VERCEL_AUTH: path.join(parent, "none.json"), ANTHROPIC_CONFIG_DIR: path.join(parent, "none"),
        LAUNCHPAD_ANTHROPIC_URL: fake("anthropic"), LAUNCHPAD_OPENAI_URL: fake("openai"), LAUNCHPAD_GEMINI_URL: fake("gemini"), LAUNCHPAD_VERCEL_URL: fake("vercel"), LAUNCHPAD_NEON_URL: fake("neon"), LAUNCHPAD_OPENROUTER_URL: fake("openrouter"), LAUNCHPAD_NO_BROWSER: "1",
        GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: `url.${remotes.replaceAll("\\", "/")}/.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/", GIT_CONFIG_KEY_1: "user.name", GIT_CONFIG_VALUE_1: "t", GIT_CONFIG_KEY_2: "user.email", GIT_CONFIG_VALUE_2: "t@example.com", ...(web ? { LAUNCHPAD_WEB: `http://localhost:${PORT}` } : {}), ...env,
      },
    });
    server.stdout!.on("data", (d) => (log += d));
    server.stderr!.on("data", (d) => (log += d));
    for (let i = 0; i < 300 && !log.includes(web ? "running at" : "?k="); i++) await new Promise((r) => setTimeout(r, 100));
    if (web && log.includes("running at")) return;
    const link = /\?k=([0-9a-f]+)/.exec(log);
    if (!link) throw new Error(`The server didn't start:\n${log}`);
    app.token = link[1];
    // The "Set it up" button. On a build machine the approval passes without a prompt.
    if (process.platform === "win32" && process.env.CI) expect((await app.call("POST", "/api/sandbox")).json.sandbox).toBeNull();
  }, 240_000);
  afterAll(() => {
    server?.kill();
    app.services?.close();
  });
  return app;
}
