import type { Run, Stage } from "../server/types.ts";

export type StepState = "done" | "now" | "failed" | "stopped" | "todo";

const NAMES: Partial<Record<Stage, string>> = { plan: "Plan", scaffold: "Set up", split: "Divide", team: "Team", build: "Build", check: "Check" };
/** Everything between finished code and a working address is one step to whoever is watching: Deploy. These say which part of it is going on. */
export const PARTS: Partial<Record<Stage, string>> = { commit: "Saving to GitHub", database: "Setting up the database", hosting: "Getting the hosting ready", deploy: "Uploading and building", live: "Checking that it works" };

/** Changes to Launchpad itself end in a pull request. Questions and plans don't build anything. */
export const stageName = (run: Pick<Run, "mode" | "plan" | "stages">, s: Stage) =>
  PARTS[s] ? (run.stages.includes("live") ? "Deploy" : "Pull request")
  : run.mode === "ask" && s === "build" ? (run.plan ? "Write the plan" : "Answer")
  : run.mode === "ask" && s === "plan" ? "Size it up"
  : NAMES[s]!;

/** What a part of deploying is doing. The detail is an address, or words of its own. */
export const partOf = (s: Stage, detail?: string) => (detail && /^https?:/.test(detail) ? `Checking ${detail.replace(/^https?:\/\/|\/$/g, "")}` : PARTS[s] && !/ /.test(detail ?? "") ? PARTS[s] : detail);

export function stepsOf(run: Pick<Run, "mode" | "plan" | "stages" | "stage" | "state">, passed: Set<Stage>): { name: string; state: StepState }[] {
  const names = [...new Set(run.stages.map((s) => stageName(run, s)))];
  const at = run.stage ? names.indexOf(stageName(run, run.stage)) : -1;
  const ends = { running: "now", failed: "failed", cancelled: "stopped", succeeded: "done" } as const;
  return names.map((name, i) => {
    if (i === at) {
      // A run can end well with the code saved but nothing online yet, such as before Vercel is connected.
      const short = run.state === "succeeded" && name === "Deploy" && !passed.has("live");
      return { name, state: short ? "stopped" : ends[run.state] };
    }
    // Fixing a failed deploy goes back to an earlier step, so what comes after it is still to do.
    return { name, state: i < at && run.stages.some((s) => passed.has(s) && stageName(run, s) === name) ? "done" : "todo" };
  });
}
