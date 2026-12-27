import { repos } from "./db.ts";
import { busy, start } from "./pipeline.ts";
import { redact } from "./scan.ts";
import { release, source } from "./source.ts";

/** Puts all of these online side by side. One that can't go says why, and the rest go anyway. */
export async function shipAll(ids: string[]): Promise<{ started: string[]; failed: { id: string; name: string; error: string }[] }> {
  const started: string[] = [];
  const failed: { id: string; name: string; error: string }[] = [];
  await Promise.all([...new Set(ids)].map(async (id) => {
    const repo = repos.get(id);
    try {
      if (!repo) throw new Error("That repo is no longer tracked.");
      if (repo.self) {
        // Launchpad's debugger has a copy of the source as well, and that one is never released from here.
        if (source()?.id !== id) throw new Error("Sign in to GitHub in Settings with the account that owns Launchpad.");
        if (busy(id)) throw new Error("Wait for the current run to finish first.");
        await release(repo);
      } else start({ mode: "ship", repoId: id, prompt: "" });
      started.push(id);
    } catch (e) {
      failed.push({ id, name: repo?.name ?? "An app", error: redact((e as Error).message) });
    }
  }));
  return { started, failed };
}
