import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "service-"));
const { need, store } = await import("../src/service.ts");

test("values are kept, and missing ones fall back", () => {
  assert.equal(store.get("n", 1), 1);
  store.set("n", { a: 2 });
  assert.deepEqual(store.get("n", null), { a: 2 });
});
test("a missing setting is undefined, not an error", () => {
  assert.equal(need("SURELY_NOT_SET"), undefined);
});
