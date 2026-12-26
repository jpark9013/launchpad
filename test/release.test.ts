import { expect, test } from "vitest";
import { nextVersion, notes, wellFormed } from "../scripts/release.mjs";
import { repos, runs } from "../server/db.ts";
import { ABOUT } from "../server/source.ts";
import { newer } from "../server/platform.ts";
import type { Run, Stage } from "../server/types.ts";
import { lineOf, outcomeOf, passedOf, servicesOf, stageName, stepsOf, triesToShip } from "../web/steps.ts";
import { repo } from "./helpers.ts";

test("versions follow the commit messages", () => {
  expect(nextVersion(null, ["feat: first"])).toBe("1.0.0");
  expect(nextVersion("v1.2.3", ["fix: a", "docs: b"])).toBe("1.2.4");
  expect(nextVersion("v1.2.3", ["fix: a", "feat(web): b"])).toBe("1.3.0");
  expect(nextVersion("v1.2.3", ["feat!: new data format"])).toBe("2.0.0");
  expect(nextVersion("v1.2.3", ["fix: a\n\nBREAKING CHANGE: b"])).toBe("2.0.0");
  expect(nextVersion("v1.2.3", ["docs: a", "Fix the thing"])).toBeNull();
  expect(notes(["feat: teams of agents\n\nmore", "fix: crash", "ci: x"])).toMatch(/### New\n- Teams of agents\n\n### Fixed\n- Crash\n/);
});
test("commit messages need a type", () => {
  for (const ok of ["feat: x", "fix(web): x", "feat!: x", "Merge branch 'a'", 'Revert "feat: x"']) expect(wellFormed(ok)).toBe(true);
  for (const bad of ["added stuff", "feat:x", "feature: x", ""]) expect(wellFormed(bad)).toBe(false);
});
test("an update is offered only when it's really newer", () => {
  expect(newer("1.10.0", "1.9.9")).toBe(true);
  expect(newer("1.0.0", "1.0.0")).toBe(false);
  expect(newer("0.9.0", "1.0.0")).toBe(false);
  expect(newer("", "1.0.0")).toBe(false);
});

test("edits explain local checks and how to release the next feature", () => {
  expect(nextVersion("v1.5.9", ["feat: local checks"])).toBe("1.6.0");
  for (const text of ["npm run quick", ".githooks", "server/pipeline.ts", "Release it", "scripts/publish.mjs", "scripts/release.mjs"]) expect(ABOUT).toContain(text);
});

const SHIP: Stage[] = ["commit", "hosting", "deploy", "live"];
const EDIT: Stage[] = ["plan", "build", "check", ...SHIP];
const made = (over: Partial<Run>): Run => ({
  id: "x", repoId: "r1", mode: "edit", prompt: "", state: "running", stage: null, stages: EDIT, route: null, startedAt: 1000, finishedAt: null, cost: 0, tokensIn: 0, tokensOut: 0,
  summary: null, error: null, snapshot: null, after: null, changed: [], undone: false, needs: [], feedback: null, url: null, ...over,
});
/** A run at a stage, having gone through everything before it. */
const at = (stage: Stage, state: Run["state"], over: Partial<Run> = {}) => made({ stage, state, passed: (over.stages ?? EDIT).slice(0, (over.stages ?? EDIT).indexOf(stage) + 1), services: ["github", "neon", "vercel"], ...over });
const look = (run: Run) => stepsOf(run, passedOf(run)).map((s) => `${s.name} ${s.state}`);
const built = ["Plan done", "Build done", "Check done"];

test("GitHub leads to every service, and each says how far it is", () => {
  expect(look(at("commit", "running"))).toEqual([...built, "GitHub now", "Neon todo", "Vercel todo"]);
  expect(look(at("hosting", "running"))).toEqual([...built, "GitHub done", "Neon now", "Vercel now"]);
  for (const s of ["deploy", "live"] as const) expect(look(at(s, "running"))).toEqual([...built, "GitHub done", "Neon done", "Vercel now"]);
  expect(look(at("live", "succeeded"))).toEqual([...built, "GitHub done", "Neon done", "Vercel done"]);
  expect(stepsOf(at("live", "succeeded"), new Set()).map((s) => Boolean(s.fans))).toEqual([false, false, false, false, true, true]);
  expect(look(at("live", "succeeded", { services: ["github", "fly"] })).slice(3)).toEqual(["GitHub done", "Fly.io done"]);
  // The app isn't there yet while it's planned, so neither is where it goes.
  expect(look(at("plan", "running", { mode: "create", stages: ["plan", "scaffold", ...EDIT.slice(1)], services: undefined }))).toEqual(["Plan now", "Build todo", "Check todo", "GitHub todo", "Deploy todo"]);
  const team: Stage[] = ["plan", "scaffold", "split", "team", ...EDIT.slice(1)];
  for (const s of ["scaffold", "split", "team", "build"] as const) expect(look(at(s, "running", { stages: team })).slice(0, 3)).toEqual(["Plan done", "Build now", "Check todo"]);
  expect(stageName(made({}), "commit")).toBe("GitHub");
  expect(stageName(at("live", "running"), "deploy")).toBe("Vercel");
});

test("a deploy that fails, stops or has nowhere to go yet doesn't look finished", () => {
  expect(look(at("deploy", "failed"))).toEqual([...built, "GitHub done", "Neon done", "Vercel failed"]);
  expect(lineOf(at("deploy", "failed"))).toBe("Failed at: uploading and building");
  expect(look(at("hosting", "failed")).slice(4)).toEqual(["Neon stopped", "Vercel failed"]);
  expect(look(at("live", "cancelled")).slice(4)).toEqual(["Neon done", "Vercel stopped"]);
  const pushed = at("commit", "succeeded", { needs: ["vercel"] });
  expect(look(pushed)).toEqual([...built, "GitHub done", "Neon stopped", "Vercel stopped"]);
  expect(outcomeOf(pushed)).toEqual({ tone: "idle", said: "Not online yet", to: "Vercel and Neon" });
  expect(look(at("commit", "succeeded", { services: ["github"] }))).toEqual([...built, "GitHub done"]);
  expect(outcomeOf(at("commit", "succeeded", { services: ["github"] })).said).toBe("Pushed to GitHub");
  expect(look(at("live", "succeeded", { needs: ["github"] }))[3]).toBe("GitHub stopped");
  // Going back to fix it: what comes after is to do again.
  expect(look(at("build", "running", { passed: EDIT }))).toEqual(["Plan done", "Build now", "Check todo", "GitHub todo", "Neon todo", "Vercel todo"]);
  const ship = { mode: "ship" as const, stages: SHIP };
  expect(look(at("deploy", "running", ship))).toEqual(["GitHub done", "Neon done", "Vercel now"]);
  expect(look(at("build", "running", { ...ship, passed: ["commit", "hosting", "deploy", "build"] }))).toEqual(["Build now", "GitHub todo", "Neon todo", "Vercel todo"]);
  expect(look(at("deploy", "running", { ...ship, passed: [...SHIP, "build", "check"] }))).toEqual(["Build done", "Check done", "GitHub done", "Neon done", "Vercel now"]);
});

test("going back, pull requests, questions and old runs keep to what they did", () => {
  const back = at("live", "succeeded", { mode: "ship", stages: ["deploy", "live"], services: ["fly"] });
  expect(look(back)).toEqual(["Fly.io done"]);
  expect(outcomeOf(back)).toEqual({ tone: "ok", said: "Put back online", to: "Fly.io" });
  const pull = at("commit", "succeeded", { stages: ["plan", "build", "check", "commit"], services: undefined });
  expect(look(pull)).toEqual([...built, "Pull request done"]);
  expect(triesToShip(pull)).toBe(false);
  const ask = at("build", "running", { mode: "ask", stages: ["plan", "split", "team", "build"], services: undefined });
  expect(look(ask)).toEqual(["Size it up done", "Divide done", "Team done", "Answer now"]);
  // From before `passed` and `services`: what the app has now fills in, if that's known.
  const old = made({ stage: "live", state: "succeeded" });
  expect(look(old)).toEqual([...built, "GitHub done", "Deploy done"]);
  expect(servicesOf(old, { vercelProjectId: "p", neonProjectId: "n" })).toEqual(["github", "neon", "vercel"]);
  expect(servicesOf(made({ stages: ["deploy", "live"] }), { flyApp: "f", vercelProjectId: null, neonProjectId: null })).toEqual(["fly"]);
  expect(look(made({ stage: "deploy", state: "failed" })).at(-1)).toBe("Deploy failed");
});

test("the deploy history has what tried to go online, newest first, a page at a time", () => {
  for (const id of ["d1", "d2"]) repos.insert(repo(`/nowhere/${id}`, { id }));
  const add = (id: string, startedAt: number, over: Partial<Run>) => runs.insert(made({ id, repoId: "d1", startedAt, state: "succeeded", ...over }));
  add("old", 1, { stage: "live" });
  add("old-unfinished", 2, { stage: "check", state: "failed" });
  add("ship", 3, { mode: "ship", stages: ["check", ...SHIP], stage: "check", passed: ["check"], state: "failed" });
  add("mending", 4, { stage: "build", passed: [...EDIT], state: "failed" });
  add("nothing-changed", 5, { stage: "check", passed: ["plan", "build", "check"] });
  add("pull", 6, { stages: ["plan", "build", "check", "commit"], stage: "commit", passed: ["plan", "build", "check", "commit"] });
  add("ask", 7, { mode: "ask", stages: ["plan", "build"], stage: "build", passed: ["plan", "build"] });
  add("back", 8, { mode: "ship", stages: ["deploy", "live"], stage: "live", passed: ["deploy", "live"] });
  add("elsewhere", 9, { repoId: "d2", stage: "live" });
  const ids = (before?: number, limit?: number) => runs.deploys("d1", before, limit).map((r) => r.id);
  expect(ids()).toEqual(["back", "mending", "ship", "old"]);
  expect(ids(undefined, 2)).toEqual(["back", "mending"]);
  expect(ids(4)).toEqual(["ship", "old"]);
  // The strip on the page picks by the same rule.
  expect(runs.forRepo("d1").filter(triesToShip).map((r) => r.id)).toEqual(ids());
});
