// @ts-check
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Versions come from commit messages: feat raises the middle number, fix and perf the last, "!" the first. */
const TYPES = "feat|fix|perf|refactor|docs|test|build|ci|chore|style|revert";
const HEAD = new RegExp(`^(${TYPES})(\\([\\w./-]+\\))?(!)?: \\S`);

export const wellFormed = (/** @type {string} */ message) => HEAD.test(message) || /^(Merge |Revert "|fixup! |squash! )/.test(message);

export function nextVersion(/** @type {string | null} */ last, /** @type {string[]} */ messages) {
  let bump = 0;
  for (const m of messages) {
    const [, type, , bang] = HEAD.exec(m) ?? [];
    if (bang || /^BREAKING[ -]CHANGE: /m.test(m)) bump = 3;
    else if (type === "feat") bump = Math.max(bump, 2);
    else if (type === "fix" || type === "perf") bump = Math.max(bump, 1);
  }
  if (!bump) return null;
  if (!last) return "1.0.0";
  const [a, b, c] = last.replace(/^v/, "").split(".").map(Number);
  return bump === 3 ? `${a + 1}.0.0` : bump === 2 ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
}

export function notes(/** @type {string[]} */ messages) {
  const list = (/** @type {RegExp} */ type) => messages.map((m) => m.split("\n")[0]).filter((m) => type.test(m)).map((m) => `- ${m.replace(/^[^:]+: /, "").replace(/^./, (x) => x.toUpperCase())}`);
  const [added, fixed] = [list(/^feat/), list(/^(fix|perf)/)];
  return `${added.length ? `### New\n${added.join("\n")}\n\n` : ""}${fixed.length ? `### Fixed\n${fixed.join("\n")}\n\n` : ""}### Which file\n- **Mac (Apple silicon):** the .dmg. The first time, macOS blocks it because it isn't signed with a paid Apple certificate: open it once, then go to System Settings, Privacy & Security, and choose Open Anyway.\n- **Windows:** the .exe. If SmartScreen appears, choose More info, then Run anyway.\n- **Linux:** the .deb for Ubuntu and Debian, otherwise the .AppImage.\n\nThe Mac file comes first. Linux and Windows are tested and built separately and added here when they pass, usually within a quarter of an hour.\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const [, , command, file] = process.argv;
  if (command === "message") {
    if (!wellFormed(readFileSync(file, "utf8"))) {
      console.error(`Start the message with a type, like "feat: add dark mode" or "fix: keep the window size".\nTypes: ${TYPES.replaceAll("|", ", ")}. feat and fix publish a new version.`);
      process.exit(1);
    }
  } else {
    let last = null;
    try {
      last = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*");
    } catch {
      // nothing released yet
    }
    const messages = git("log", "--no-merges", "--format=%B%x00", last ? `${last}..HEAD` : "HEAD").split("\0").map((m) => m.trim()).filter(Boolean);
    console.log(command === "notes" ? notes(messages) : (nextVersion(last, messages) ?? ""));
  }
}
