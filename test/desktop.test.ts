import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { expect, onTestFinished, test } from "vitest";
import { repos } from "../server/db.ts";
import { repo, tmp } from "./helpers.ts";

/** Talk to the same Node process as the native window, without interacting with a person's desktop. */
function desktop(preload = "") {
  const gh = path.join(tmp(), "gh.mjs");
  writeFileSync(gh, "process.exit(1);");
  const child = spawn(process.execPath, ["--input-type=module", "-e", `${preload}\nawait import("./desktop/main.mjs");`], {
    env: { ...process.env, LAUNCHPAD_GH: gh, LAUNCHPAD_NO_CHATGPT: "1", LAUNCHPAD_DESKTOP: "1" },
  });
  const closed = once(child, "exit");
  onTestFinished(() => { if (child.exitCode === null) child.kill(); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => {
    for (;;) {
      const line = await lines.next();
      if (line.done) throw new Error("The desktop server stopped.");
      if (line.value.startsWith("\x1e")) return JSON.parse(line.value.slice(1));
    }
  };
  return { next, send: (s: string) => child.stdin.write(s + "\n"), disconnect: () => child.stdin.end(), closed };
}

test("a quit warning lets the window keep working or stop a run before exiting", async () => {
  // One running job. Shutdown has to signal it before the process exits.
  const app = desktop(`
    import { active } from "./server/run/common.ts";
    const abort = new AbortController();
    active.set("busy", { abort, repoId: null });
    abort.signal.addEventListener("abort", () => active.delete("busy"));
    process.on("exit", () => { if (!abort.signal.aborted) process.exitCode = 2; });
  `);
  const { link } = await app.next();
  expect(new URL(link).hostname).toBe("127.0.0.1");
  for (const answer of ["stay", "confirm"]) {
    app.send("quit");
    expect(await app.next()).toEqual({ working: 1 });
    app.send(answer);
  }
  expect(await app.closed).toEqual([0, null]);
});

test("a change in shipping status reaches the Dock and a lost window stops the server", async () => {
  const app = desktop();
  const { link } = await app.next();
  const status = (waiting: number) => ({ checkedAt: Date.now(), exists: true, isGit: true, branch: "main", dirty: 0, ahead: 0, behind: 0, lastCommit: null, health: null, deployments: [], problem: null, waiting });
  const r = repos.insert(repo(tmp(), { status: status(2) }));
  expect(await app.next()).toEqual({ badge: 2 });
  repos.update(r.id, { status: status(0) });
  expect(await app.next()).toEqual({ badge: 0 });
  app.disconnect();
  expect(await app.closed).toEqual([0, null]);
  await expect(fetch(new URL(link).origin)).rejects.toThrow();
});
