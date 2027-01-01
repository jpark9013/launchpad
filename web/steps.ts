import type { HostedService, Repo, Run, Stage } from "../server/types.ts";
import type { Tone } from "./bits.tsx";

export type StepState = "done" | "now" | "failed" | "stopped" | "todo";
export interface Step { name: string; state: StepState; /** A service that gets the code from GitHub. These share the last column. */ fans?: boolean }

export const SERVICES: Record<HostedService, string> = { github: "GitHub", vercel: "Vercel", neon: "Neon", fly: "Fly.io" };
const NAMES: Partial<Record<Stage, string>> = { plan: "Plan", scaffold: "Build", split: "Build", team: "Build", build: "Build", check: "Check", try: "Try it", test: "Full tests" };
const ASKED: Partial<Record<Stage, string>> = { plan: "Size it up", split: "Divide", team: "Team", build: "Answer" };
/** What goes on between finished code and a working address. */
export const PARTS: Partial<Record<Stage, string>> = { commit: "Saving to GitHub", database: "Setting up the database", hosting: "Getting the hosting ready", deploy: "Uploading and building", live: "Checking that it works" };
const WORK: Partial<Record<Stage, string>> = { plan: "Planning", scaffold: "Setting up the app", split: "Dividing the work", team: "Agents are working side by side", build: "Writing the code", check: "Running the check", try: "Trying it out", test: "Running the full tests and building it" };
/** The part of it that happens at the services. */
const OUT = new Set<Stage>(["database", "hosting", "deploy", "live"]);

const hostOf = (services: HostedService[] = []) => services.find((s) => s === "vercel" || s === "fly");

/** Changes to Launchpad itself end in a pull request. Questions and plans don't build anything. */
export const stageName = (run: Pick<Run, "mode" | "plan" | "stages" | "services">, s: Stage) => {
  if (PARTS[s]) {
    if (!run.stages.includes("live")) return "Pull request";
    const host = hostOf(run.services);
    return s === "commit" ? "GitHub" : s === "database" ? "Neon" : host ? SERVICES[host] : "Deploy";
  }
  return run.mode !== "ask" ? NAMES[s]! : run.plan && s === "build" ? "Write the plan" : (ASKED[s] ?? NAMES[s]!);
};

/** What a part of deploying is doing. The detail is an address, or words of its own. */
export const partOf = (s: Stage, detail?: string) => (detail && /^https?:/.test(detail) ? `Checking ${detail.replace(/^https?:\/\/|\/$/g, "")}` : PARTS[s] && !/ /.test(detail ?? "") ? PARTS[s] : detail);

/** Kept runs from before `passed` was written down went through everything up to where they ended. */
export const passedOf = (run: Pick<Run, "passed" | "stage" | "stages">) => new Set(run.passed ?? run.stages.slice(0, run.stage ? run.stages.indexOf(run.stage) + 1 : 0));

/** Put the app online and changed no code, so it belongs in the deploy history and not in the chat. */
export const onlyShips = (run: Pick<Run, "mode" | "auto" | "changed">) => run.mode === "ship" && !run.auto && !run.changed.length;

/** Whether it got as far as trying to put the app online. The same rule as runs.deploys on the server. */
export const triesToShip = (run: Pick<Run, "mode" | "passed" | "stage" | "stages">) => run.stages.includes("live") && (run.mode === "ship" || passedOf(run).has("commit"));

/** The run across the top of an app's page: the one being looked at, or else what's going on, or else the last deploy. Questions and plans only count while they run. `fresh` is newer news of one of them. */
export function stripRun(runs: Run[], asked?: Run | null, fresh?: Run | null): Run | undefined {
  const now = (r: Run) => (r.id === fresh?.id ? fresh : r);
  const all = runs.map(now);
  const one = asked && now(asked);
  return one && (one.mode !== "ask" || one.state === "running") ? one : (all.find((r) => r.state === "running") ?? all.find(triesToShip));
}

/** What the person added while a run worked, once it's over. Until then its own view shows them. */
export const addedTo = (run: Pick<Run, "state" | "notes">) => (run.state === "running" ? [] : (run.notes ?? []).filter((n) => n.kind === "add"));

/** Where a run puts the app. Kept runs from before that was written down go by what the app has now, if anything. */
export function servicesOf(run: Pick<Run, "services" | "stages">, repo?: Pick<Repo, "flyApp" | "vercelProjectId" | "neonProjectId">): HostedService[] | undefined {
  const host = repo?.flyApp ? "fly" : repo?.vercelProjectId ? "vercel" : null;
  if (run.services || !host || !run.stages.includes("live")) return run.services;
  return [...(run.stages.includes("commit") ? ["github" as const] : []), ...(repo?.neonProjectId && run.stages.includes("hosting") ? ["neon" as const] : []), host];
}

const ENDS = { running: "now", failed: "failed", cancelled: "stopped", succeeded: "done" } as const;

/** The way from the plan to GitHub, and from there to each service. */
export function stepsOf(run: Pick<Run, "mode" | "plan" | "stages" | "stage" | "state" | "services"> & { needs?: string[] }, passed: Set<Stage>): Step[] {
  // Pressing Ship starts with finished code. If that has to be fixed after all, it goes through these too.
  const extra = (["build", "check", "try"] as Stage[]).filter((s) => !run.stages.includes(s) && (s === run.stage || passed.has(s)));
  const stages = [...extra, ...run.stages];
  const ships = stages.includes("live");
  const path = [...new Set(stages.filter((s) => !OUT.has(s)).map((s) => stageName(run, s)))];
  const out = Boolean(run.stage && OUT.has(run.stage));
  const at = out ? path.length : run.stage ? path.indexOf(stageName(run, run.stage)) : -1;
  const here = ENDS[run.state];

  const steps = path.map((name, i): Step => {
    // Fixing a failed deploy goes back to an earlier step, so what comes after it is still to do.
    const state = i === at ? here : i < at && stages.some((s) => passed.has(s) && stageName(run, s) === name) ? "done" : "todo";
    return { name, state: state === "done" && name === "GitHub" && run.needs?.includes("github") ? "stopped" : state };
  });
  if (!ships) return steps;
  const to = run.services?.filter((s) => s !== "github").map((s) => SERVICES[s]) ?? ["Deploy"];
  return [...steps, ...to.map((name): Step => {
    // A run can end well with the code pushed but nothing online yet, such as before Vercel is connected.
    if (!out) return { name, fans: true, state: run.state === "succeeded" && path[at] === "GitHub" ? "stopped" : "todo" };
    if (name !== "Neon") return { name, fans: true, state: here };
    // The database is made while the hosting is. If that fails, the host is what the error is about, or stands for it.
    if (run.stage === "deploy" || run.stage === "live") return { name, fans: true, state: passed.has("hosting") || passed.has("database") ? "done" : "todo" };
    return { name, fans: true, state: here === "failed" ? "stopped" : here };
  })];
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** What a run is doing, or which part of deploying it failed at. */
export function lineOf(run: Pick<Run, "mode" | "state" | "stage" | "doing" | "waiting">) {
  const { stage, doing = "" } = run;
  if (run.state === "failed" && stage && PARTS[stage]) {
    const part = partOf(stage, doing)!;
    return `Failed at: ${part[0].toLowerCase() + part.slice(1)}`;
  }
  if (run.state !== "running" || run.mode === "ask") return "";
  if (run.waiting) return run.waiting.until ? `Waiting until ${clock(run.waiting.until)}` : "Waiting for its turn";
  if (!stage) return "Getting started…";
  // While setting up and building, the detail is only a name: the app's, then the model's.
  const bare = stage === "scaffold" || (stage === "build" && !/ is /.test(doing));
  return `${(!bare && partOf(stage, doing)) || WORK[stage]}…`;
}

/** What came of a run for the app itself, and which services it's on, in words. */
export function outcomeOf(run: Run, repo?: Pick<Repo, "flyApp" | "vercelProjectId" | "neonProjectId">): { tone: Tone; said: string; to: string } {
  const passed = passedOf(run);
  const services = servicesOf(run, repo);
  const to = (services ?? []).filter((s) => s !== "github").toReversed().map((s) => SERVICES[s]).join(" and ");
  if (run.state === "running") return { tone: "busy", said: "Working", to };
  if (run.state === "failed" && run.trial?.broken.length && run.stage === "try") return { tone: "bad", said: "Not online yet", to };
  if (run.state === "failed") return { tone: "bad", said: "Failed", to };
  if (run.state === "cancelled") return { tone: "idle", said: "Stopped", to };
  if (run.stages.includes("live") && passed.has("live")) return { tone: "ok", said: !run.stages.includes("commit") ? "Put back online" : passed.has("deploy") ? "Deployed" : "Restarted", to };
  if (run.pull) return { tone: "ok", said: passed.has("test") && !run.next ? "Tested and built, ready to release" : "Pull request opened", to };
  if (!triesToShip(run)) return { tone: "ok", said: run.changed.length ? "Done" : "No files changed", to };
  if (to || !services || run.needs.includes("github")) return { tone: "idle", said: "Not online yet", to };
  return { tone: "ok", said: "Pushed to GitHub", to };
}
