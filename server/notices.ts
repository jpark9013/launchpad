import type { Run } from "./types.ts";

export type RunSummary = Pick<Run, "id" | "repoId" | "mode" | "state" | "finishedAt"> & { message: string };
export type Notice = { title: string; body: string; route: string };
type Project = { id: string; name: string; self?: boolean; waiting: number };

/** Watch transitions only, so opening Launchpad never announces old work. */
export function notices() {
  let working = new Set<string>();
  let ready = new Map<string, number>();
  return (projects: Project[], runs: RunSummary[]) => {
    const found: Notice[] = [];
    for (const p of projects) {
      // A run that just ended has its own notification.
      if (ready.get(p.id) !== 0 || !p.waiting || runs.some((r) => r.repoId === p.id && Date.now() - (r.finishedAt ?? 0) < 120_000)) continue;
      found.push({ title: `${p.name} is ready to ship`, body: p.self ? "Its change passed the tests." : `${p.waiting} ${p.waiting === 1 ? "change isn't" : "changes aren't"} online yet.`, route: `/repo/${p.id}` });
    }
    for (const r of runs) {
      if (r.state === "running" || !working.has(r.id)) continue;
      const repo = projects.find((p) => p.id === r.repoId)?.name ?? "Launchpad";
      found.push({ title: `${repo}: ${{ succeeded: "done", failed: "failed", cancelled: "stopped" }[r.state]}`, body: r.message, route: `/run/${r.id}` });
    }
    ready = new Map(projects.map((p) => [p.id, p.waiting]));
    working = new Set(runs.filter((r) => r.state === "running").map((r) => r.id));
    return found;
  };
}
