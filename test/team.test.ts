import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { Repo } from "../server/types.ts";
import type { Turn } from "./fakes.ts";
import { launch } from "./harness.ts";
import { gitRepo } from "./helpers.ts";

const app = launch();
const { call, runTo } = app;
let repo: Repo;
let seen: string[] = [];

const write = (file: string, content: string): Turn => ({ calls: [{ name: "write_file", input: { path: file, content } }] });
const parts = (...p: [string, string][]): Turn => ({ text: `Groundwork is in.\n\`\`\`json\n${JSON.stringify({ parts: p.map(([name, file]) => ({ name, task: `Make ${file}`, files: [file], level: 2, size: 2 })) })}\n\`\`\`` });

/** Plays the lead and each teammate, told apart by what they were asked. */
function play(o: { split: Turn; work: (part: string, turn: number) => Turn; join?: (sent: string, turn: number) => Turn }) {
  const turns = new Map<string, number>();
  const next = (who: string) => (turns.set(who, (turns.get(who) ?? 0) + 1), turns.get(who)!);
  seen = [];
  app.script = ({ body }) => {
    const sent = JSON.stringify(body.messages);
    const part = /Your part is \\"([^"\\]+)/.exec(sent)?.[1];
    const who = part ?? (/merged into the files|reported back|do all of it yourself/.test(sent) ? "join" : "lead");
    const turn = next(who);
    seen.push(who);
    if (part) return o.work(part, turn);
    if (who === "lead") return turn === 1 && !o.split.calls ? o.split : turn === 1 ? { calls: o.split.calls } : { text: o.split.text };
    return o.join?.(sent, turn) ?? { text: "All connected." };
  };
}
const copies = () => execFileSync("git", ["worktree", "list"], { cwd: repo.path, encoding: "utf8" }).trim().split("\n");

beforeAll(async () => {
  const dir = gitRepo({ "a.txt": "one\n", "shared.txt": "top\nmiddle\nbottom\n" });
  await call("PUT", "/api/connections/claude", { key: "fake-claude-key-0123456789" });
  app.plan = { level: 3, size: 4, parts: 3 };
  repo = (await call("POST", "/api/repos", { paths: [dir] })).json.repos[0];
});

test("a team divides the work, does it side by side and joins it up", async () => {
  let together = 0;
  let most = 0;
  play({
    split: { ...parts(["Menu", "menu.txt"], ["Cart", "cart.txt"], ["Orders", "orders.txt"]), calls: write("types.txt", "shared types").calls },
    work: (part, turn) => (turn === 1 ? (most = Math.max(most, ++together), write(`${part.toLowerCase()}.txt`, part)) : (together--, { text: `${part} works.` })),
    join: (sent, turn) => (turn === 1 ? (expect(sent).toMatch(/Menu works/), expect(sent).toMatch(/Orders works/), write("index.txt", "joined")) : { text: "The shop works." }),
  });
  const { run, events } = await runTo({ mode: "edit", repoId: repo.id, prompt: "build a shop", agents: 3 });
  expect(run.error).toBeNull();
  expect(run.summary).toBe("The shop works.");
  expect(run.route).toMatchObject({ agents: 3 });
  expect(run.stages).toEqual(["plan", "split", "team", "build", "check"]);
  expect(run.team!.map((m) => [m.name, m.state, m.files])).toEqual([["Menu", "done", ["menu.txt"]], ["Cart", "done", ["cart.txt"]], ["Orders", "done", ["orders.txt"]]]);
  expect(run.changed.sort()).toEqual(["cart.txt", "index.txt", "menu.txt", "orders.txt", "types.txt"]);
  expect(most).toBeGreaterThan(1);
  // Each teammate's steps are labelled, and the lead's aren't.
  expect(new Set(events.flatMap((e) => (e.type === "tool" ? [e.data.agent] : [])))).toEqual(new Set([undefined, "a1", "a2", "a3"]));
  // Nothing is left behind, and undo treats the whole team's work as one change.
  expect(copies()).toHaveLength(1);
  expect(readdirSync(process.env.LAUNCHPAD_DATA!)).not.toContain(path.join("teams", run.id));
  expect((await call("POST", `/api/runs/${run.id}/undo`)).json.files).toHaveLength(5);
  expect(existsSync(path.join(repo.path, "menu.txt"))).toBe(false);
});

test("clashing edits reach the lead as conflict markers, and a teammate that fails is covered", async () => {
  play({
    split: parts(["Red", "shared.txt"], ["Blue", "shared.txt"], ["Lost", "lost.txt"]),
    work: (part, turn) => (part === "Lost" ? { error: 401 } : turn === 1 ? { calls: [{ name: "edit_file", input: { path: "shared.txt", old_text: "middle", new_text: part } }] } : { text: `${part} done.` }),
    join: (sent, turn) => {
      if (turn > 1) return { text: "Sorted." };
      expect(sent).toMatch(/changed the same lines in shared\.txt/);
      expect(sent).toMatch(/Lost: Make lost\.txt/);
      expect(readFileSync(path.join(repo.path, "shared.txt"), "utf8")).toMatch(/<<<<<<<[\s\S]*=======[\s\S]*>>>>>>>/);
      return write("shared.txt", "top\npurple\nbottom\n");
    },
  });
  const { run } = await runTo({ mode: "edit", repoId: repo.id, prompt: "recolour", agents: 3 });
  expect(run.error).toBeNull();
  expect(run.team!.map((m) => m.state)).toEqual(["done", "done", "failed"]);
  expect(run.summary).toBe("Sorted.");
  expect(run.changed).toEqual(["shared.txt"]);
  expect(copies()).toHaveLength(1);
  await call("POST", `/api/runs/${run.id}/undo`);
});

test("work that doesn't divide goes back to one agent", async () => {
  play({ split: parts(["Everything", "x.txt"]), work: () => ({ text: "unused" }), join: (_, turn) => (turn === 1 ? write("x.txt", "x") : { text: "Did it alone." }) });
  const { run } = await runTo({ mode: "edit", repoId: repo.id, prompt: "one thing", agents: 4 });
  expect(run.error).toBeNull();
  expect(run.summary).toBe("Did it alone.");
  expect(run.stages).toEqual(["plan", "build", "check"]);
  expect(run.route!.agents).toBe(1);
  await call("POST", `/api/runs/${run.id}/undo`);
});

test("a team answering a question can't change files", async () => {
  play({ split: parts(["Front", "a"], ["Back", "b"]), work: (part, turn) => (turn === 1 ? write("sneaky.txt", "x") : { text: `${part} looked.` }), join: () => ({ text: "Here's the answer." }) });
  const { run } = await runTo({ mode: "ask", repoId: repo.id, prompt: "how does it all fit?", agents: 2 });
  expect(run.summary).toBe("Here's the answer.");
  expect(existsSync(path.join(repo.path, "sneaky.txt"))).toBe(false);
});

test("the spending limit covers the whole team together", async () => {
  await call("PUT", "/api/prefs", { cap: 0.1 });
  play({ split: parts(["Red", "r.txt"], ["Blue", "b.txt"]), work: (part, turn) => write(`${part}${turn}.txt`, "again") });
  const { run } = await runTo({ mode: "edit", repoId: repo.id, prompt: "never ends", agents: 2 });
  expect(run.state).toBe("failed");
  expect(run.error).toMatch(/spending limit/);
  expect(run.cost).toBeLessThan(0.4);
  expect(copies()).toHaveLength(1);
  await call("PUT", "/api/prefs", { cap: 5 });
});

test("Auto picks a team for big separable work and one agent for a small change", async () => {
  const route = async (prompt: string) => (await call("POST", "/api/route", { prompt, repoId: repo.id, mode: "edit" })).json.route;
  const small = await route("change the button colour to blue");
  expect(small.agents).toBe(1);
  expect(small.priority).toBe("fast");
  const care = await route("fix how Stripe refunds are recorded in billing");
  expect(care.priority).toBe("quality");
  expect(care.priorityWhy).toMatch(/costly/);
  await call("PUT", "/api/prefs", { maxAgents: 1 });
  expect((await route("build a public menu page, an online ordering flow with a cart, a kitchen display that updates live, a staff rota with swaps, sales reports with charts, and a customer loyalty scheme")).agents).toBe(1);
  await call("PUT", "/api/prefs", { maxAgents: 5 });
});
