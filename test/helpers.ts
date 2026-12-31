import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Repo } from "../server/types.ts";

export const tmp = () => realpathSync.native(mkdtempSync(path.join(process.env.LAUNCHPAD_DATA ? path.dirname(process.env.LAUNCHPAD_DATA) : tmpdir(), "launchpad-repo-")));
export const put = (root: string, files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), text);
  }
};
export const sh = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" });
export function gitRepo(files: Record<string, string>) {
  const root = tmp();
  sh(root, "init", "-q", "-b", "main");
  put(root, files);
  sh(root, "add", "-A");
  sh(root, "commit", "-qm", "first");
  return root;
}
export const repo = (p: string, over: Partial<Repo> = {}): Repo => ({
  id: "r1", name: "r", path: p, origin: "imported", description: "", createdAt: 0, github: null, autoShip: false, template: null, access: null, vercelProjectId: null, neonProjectId: null,
  liveUrl: null, checkCommand: null, neededSecrets: [], analysis: null, status: null, acceptedFindings: [], ...over,
});
/** A path as bash wants it, on Windows too. */
export const slash = (p: string) => p.replaceAll("\\", "/");
/** Windows runs sandboxed commands several times slower than the others. */
export const patient = (ms: number) => (process.platform === "win32" ? ms * 4 : ms);

/** Stands in for scripts/publish.mjs in a pretend copy of Launchpad's source. */
export const publish = (remotes: string) => `import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
const root = ${JSON.stringify(remotes)};
const [, , , head, only, folder] = process.argv;
if (only === "test") {
  rmSync(folder, { recursive: true, force: true });
  console.log("== Testing");
  await new Promise((r) => setTimeout(r, 6000));
  if (existsSync(root + "/broken")) { console.error("one test failed"); process.exit(1); }
  mkdirSync(folder);
  writeFileSync(folder + "/build.json", JSON.stringify({ head, main: execFileSync("git", ["-C", root + "/jpark9013/launchpad.git", "rev-parse", "main"], { encoding: "utf8" }).trim(), version: "1.6.0" }));
  console.log("== Tested 1.6.0");
  process.exit();
}
console.log("== Merging");
await new Promise((r) => setTimeout(r, 3000));
writeFileSync(root + "/published", JSON.stringify({ args: process.argv.slice(2), own: Object.keys(process.env).filter((k) => k.startsWith("LAUNCHPAD_")) }));
writeFileSync(root + "/merged", "");
console.log("== Published 1.6.0");
`;
