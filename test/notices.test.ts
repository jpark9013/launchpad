import { expect, test } from "vitest";
import { notices, type RunSummary } from "../server/notices.ts";

test("opening, polling, and a deploy after a run don't repeat a notification", () => {
  const changes = notices();
  const project = { name: "Lists", id: "a", waiting: 0 };
  const ready = { ...project, waiting: 2 };
  const run: RunSummary = { id: "one", repoId: "a", mode: "edit", state: "running", message: "", finishedAt: null };
  const done = { ...run, state: "succeeded" as const, finishedAt: Date.now(), message: "Saved." };
  expect(changes([ready], [done])).toEqual([]);
  expect(changes([project], [run])).toEqual([]);
  expect(changes([ready], [done])).toEqual([{ title: "Lists: done", body: "Saved.", route: "/run/one" }]);
  expect(changes([ready], [done])).toEqual([]);
  expect(changes([project], [])).toEqual([]);
  expect(changes([ready], [])).toEqual([{ title: "Lists is ready to ship", body: "2 changes aren't online yet.", route: "/repo/a" }]);
});
