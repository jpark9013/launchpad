import { execFileSync } from "node:child_process";
import { patterns } from "../server/patterns.ts";

/** Stops a commit that adds anything shaped like a key. Only added lines count. */
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256e6 });
let file = "";
let bad = 0;
const report = (what: string) => (bad++, console.error(`  ${what} in ${file}`));
for (const f of git("diff", "--cached", "--name-only", "--diff-filter=ACR", "-z").split("\0")) {
  if (/(^|\/)\.env(\.|$)/.test(f) && !/\.(example|sample|template)$/.test(f)) ((file = f), report("Environment file"));
}
for (const line of git("diff", "--cached", "--no-ext-diff", "--no-color", "--unified=0").split("\n")) {
  if (line.startsWith("+++ ")) file = line.slice(6);
  else if (line.startsWith("+")) for (const [what, re] of patterns) if (re.test(line)) report(what);
}
if (bad) {
  console.error("Commit stopped: take these out first. If one was ever pushed, replace it at the service too.");
  process.exit(1);
}
