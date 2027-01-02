import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { expect, test } from "vitest";
import type { Repo, Run, RunEvent } from "../server/types.ts";
import type { Turn } from "./fakes.ts";
import { launch } from "./harness.ts";
import { gitRepo, patient, tmp } from "./helpers.ts";

const programs = tmp();
const stand = (name: string) => {
  mkdirSync(path.join(programs, name));
  writeFileSync(path.join(programs, name, "program.mjs"), readFileSync(path.join(import.meta.dirname, "plan-program.mjs")));
  return path.join(programs, name, "program.mjs");
};
const app = launch({ LAUNCHPAD_NO_LOOK: "", LAUNCHPAD_CLAUDE_CLI: stand("claude"), LAUNCHPAD_GOOGLE_CLI: stand("google") });
const { call, runTo } = app;
const results = () => {
  const db = new DatabaseSync(path.join(process.env.LAUNCHPAD_DATA!, "launchpad.db"), { readOnly: true });
  const all = db.prepare("select sum(wins) as wins, sum(losses) as losses from results where model != 'team'").get() as { wins: number | null; losses: number | null };
  db.close();
  return { wins: all.wins ?? 0, losses: all.losses ?? 0 };
};

test("a broken app goes back twice, stays offline and counts as a loss, until the person ships it or it's fixed", { timeout: patient(240_000) }, async () => {
  for (const s of ["claude", "vercel"]) expect((await call("PUT", `/api/connections/${s}`, { key: `fake-${s}-key-0123456789` })).status).toBe(200);
  app.plan = { name: "Tap", slug: "tap", description: "A tapping game", kind: "web", backend: false, access: "invite", secrets: [], brief: [], level: 2, size: 2, parts: 1 };
  const page = (cover: boolean, n: number) => `export default function Home() {\n  return <main><h1>Round ${n}</h1>${cover ? `<div style={{ position: "fixed", inset: "50% 0 0 0", zIndex: 5 }} />` : ""}<button style={{ position: "fixed", bottom: 20, right: 20, width: 90, height: 60 }}>Fire</button></main>;\n}\n`;
  const asked: string[] = [];
  let fix = false;
  let round = 0;
  let wrote = false;
  app.script = ({ body }): Turn => {
    if (JSON.stringify(body.system).includes("You try out apps")) {
      asked.push("judge");
      return { text: `\`\`\`json\n${JSON.stringify({ score: fix ? 8 : 4, broken: [], taste: fix ? [] : ["The heading says nothing."] })}\n\`\`\`` };
    }
    // The maker writes the page again each time it's sent back, and says so in the next turn.
    wrote = !wrote;
    if (!wrote) return { text: "Done." };
    asked.push(JSON.stringify(body.messages.at(-1)));
    return { calls: [{ name: "write_file", input: { path: "app/page.tsx", content: page(!fix, ++round) } }] };
  };
  const { run, events } = await runTo({ mode: "create", prompt: "a tapping game", agents: 1 });
  expect(run).toMatchObject({ state: "failed", stage: "try", url: null, trial: { score: 4, taste: ["The heading says nothing."] } });
  expect(run.trial!.broken).toEqual([expect.stringMatching(/“Fire” can be seen but not pressed\. Lying over it: <div>/)]);
  expect(run.error).toMatch(/isn't online.*ship it anyway/);
  expect(app.services.seen.deploys).toHaveLength(0);
  const builder = asked.filter((a) => a !== "judge");
  expect(builder).toHaveLength(3); // the first go, and two more
  expect(builder[1]).toMatch(/Broken, and it doesn't go online like this.*Fire.*Worth improving.*heading says nothing/s);
  expect(asked.filter((a) => a === "judge")).toHaveLength(3);
  expect(events.filter((e) => e.type === "stage").map((e) => (e.data as { stage: string }).stage).filter((s) => s === "check")).toHaveLength(3);
  expect(results()).toEqual({ wins: 0, losses: 1 });
  expect((await fetch(`${app.base}/api/runs/${run.id}/shots/phone`, { headers: { cookie: `launchpad=${app.token}` } })).headers.get("content-type")).toBe("image/jpeg");

  // Putting it online as it is stays the person's choice, and teaches nothing.
  expect((await app.call("POST", "/api/runs", { mode: "ship", repoId: run.repoId, prompt: "" })).json.error).toMatch(/isn't finished/);
  await app.call("POST", `/api/runs/${run.id}/leave`);
  const shipped = (await runTo({ mode: "ship", repoId: run.repoId, prompt: "" })).run;
  expect(shipped).toMatchObject({ state: "succeeded", error: null });
  expect(app.services.seen.deploys).toHaveLength(1);

  fix = true;
  const { run: small } = await runTo({ mode: "edit", repoId: run.repoId, prompt: "fix the button colour", agents: 1 });
  expect(small.state).toBe("succeeded");
  expect(small.trial).toBeUndefined(); // too small a change to go through all that
  expect(results()).toEqual({ wins: 0, losses: 1 });
  app.plan = { ...app.plan, size: 3, level: 3 };
  const { run: large } = await runTo({ mode: "edit", repoId: run.repoId, prompt: "add a second level and a score screen", agents: 1 });
  expect(large).toMatchObject({ state: "succeeded", trial: { broken: [], taste: [], score: 8 } });
  expect(results()).toEqual({ wins: 1, losses: 1 });
});

const later = async (id: string, ready: (r: Run) => unknown) => {
  for (let i = 0; i < 100; i++) {
    const { run } = (await call("GET", `/api/runs/${id}`)).json as { run: Run };
    if (ready(run)) return run;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("it never got there");
};
const said = async (id: string) => (await (await fetch(`${app.base}/api/runs/${id}/events`, { headers: { cookie: `launchpad=${app.token}` } })).text()).split("\n").filter((l) => l.startsWith("data: {")).map((l) => JSON.parse(l.slice(6)) as RunEvent).flatMap((e) => (e.type === "notice" ? [e.data.text] : []));

test("a run waits for its plan to refill, or goes on with a weaker model when told to", { timeout: patient(90_000) }, async () => {
  const does = (name: string, plan: object) => writeFileSync(path.join(programs, name, "plan.json"), JSON.stringify(plan));
  writeFileSync(path.join(programs, "google", "models"), "gemini-helium-high"); // what this Google plan includes
  await Promise.all(["claudeplan", "googleplan"].map(async (p) => {
    await call("POST", `/api/signin/${p}`);
    for (let i = 0; i < 100 && (await call("GET", `/api/signin/${p}`)).json.state !== "done"; i++) await new Promise((r) => setTimeout(r, 100));
  }));
  await call("DELETE", "/api/connections/claude");
  const connections = (await call("GET", "/api/connections")).json;
  expect([connections.claude.ok, connections.claudeplan.ok, connections.googleplan.ok]).toEqual([false, true, true]);
  const repo = (await call("POST", "/api/repos", { paths: [gitRepo({ "a.txt": "one\n" })] })).json.repos[0] as Repo;
  const hard = "Rewrite the whole realtime multiplayer sync engine: fix the race condition, the deadlock and the memory leak, encrypt everything and optimise the algorithm across all files";

  does("claude", { limit: 4, calls: [["write_file", { path: "b.txt", content: "two" }]], text: "Done on the good model." });
  does("google", { calls: [["write_file", { path: "c.txt", content: "three" }]], text: "Done on the weaker one." });
  const first = (await call("POST", "/api/runs", { mode: "edit", repoId: repo.id, prompt: hard, agents: 1 })).json.run as Run;
  const waiting = await later(first.id, (r) => r.waiting);
  expect(waiting).toMatchObject({ state: "running", waiting: { why: expect.stringContaining("Claude plan is at its limit until"), weaker: { label: expect.stringContaining("Helium") } } });
  expect(waiting.waiting!.weaker!.success).toBeLessThan(0.6);
  const done = await later(first.id, (r) => r.state !== "running");
  expect(done).toMatchObject({ state: "succeeded", summary: "Done on the good model.", waiting: null });
  expect(existsSync(path.join(repo.path, "c.txt"))).toBe(false);
  expect((await said(first.id)).join(" ")).toMatch(/this waits and then carries on by itself.*Carrying on\./);

  does("claude", { limit: 3000 });
  const second = (await call("POST", "/api/runs", { mode: "edit", repoId: repo.id, prompt: `${hard} once more`, agents: 1 })).json.run as Run;
  await later(second.id, (r) => r.waiting);
  expect((await call("POST", `/api/runs/${second.id}/weaker`)).status).toBe(200);
  expect(await later(second.id, (r) => r.state !== "running")).toMatchObject({ state: "succeeded", summary: "Done on the weaker one." });
  expect((await call("POST", `/api/runs/${second.id}/weaker`)).json.error).toMatch(/isn't waiting/);
});
