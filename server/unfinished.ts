import { runs } from "./db.ts";
import type { Repo, Unfinished } from "./types.ts";

/** Once it's being put online the work itself is done, and what's left is to ship it. Launchpad's own changes end in a pull request instead. */
const SHIPPING = new Set(["commit", "database", "hosting", "deploy", "live"]);

/**
 * What was asked for and isn't done: the newest change asked for in each chat, if it was stopped or
 * failed. Shipping then would put it online without it, or with half of it. Continuing it, asking
 * for something else in its chat, undoing it or leaving it out settles it. In an app, so does
 * whatever went online after it. In Launchpad itself, one that got as far as the pull request is in
 * it, and there the full tests decide.
 */
export function unfinished(repo: Pick<Repo, "id" | "self">): Unfinished[] {
  const chats = new Set<string>();
  const left: Unfinished[] = [];
  for (const { thread, mode, auto, settled, online, stage, ...r } of runs.history(repo.id)) {
    if (online && !repo.self) break;
    if (auto || (mode !== "edit" && mode !== "create") || chats.has(thread)) continue;
    chats.add(thread);
    if ((r.state === "failed" || r.state === "cancelled") && !settled && (repo.self || !SHIPPING.has(stage ?? ""))) left.push(r as Unfinished);
  }
  return left;
}

/** Why an app can't go online now, whoever asks. */
export function blocked(repo: Pick<Repo, "id" | "self" | "name" | "paused">) {
  if (repo.paused?.length) return `${repo.name} is paused. Press Resume on its page first.`;
  const left = unfinished(repo).length;
  return left ? `${left === 1 ? "A request" : `${left} requests`} in ${repo.name} ${left === 1 ? "isn't" : "aren't"} finished. Continue ${left === 1 ? "it" : "them"} or leave ${left === 1 ? "it" : "them"} out first.` : null;
}

/** Leaves a request at that. What it had changed so far stays in the folder, for the next request. */
export function leaveOut(id: string) {
  const r = runs.get(id);
  if (!r || (r.state !== "failed" && r.state !== "cancelled")) throw new Error("There's nothing left to do there.");
  return runs.update(id, { dropped: true });
}
