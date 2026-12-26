import { expect, test } from "vitest";
import { nextVersion, notes, wellFormed } from "../scripts/release.mjs";
import { ABOUT } from "../server/source.ts";
import { newer } from "../server/platform.ts";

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
