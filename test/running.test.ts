import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { findRunning, stopRunning } from "../desktop/running.mjs";
import { launch } from "./harness.ts";
import { patient, tmp } from "./helpers.ts";

const app = launch();

test("the desktop app recognises a Launchpad that's already running, and can close it", { timeout: patient(30_000) }, async () => {
  const data = tmp();
  expect(await findRunning(data, app.port)).toBeNull();
  // Something else's server, or one on other data, is left alone.
  writeFileSync(path.join(data, "session-token"), "0".repeat(64));
  expect(await findRunning(data, app.port)).toBeNull();
  writeFileSync(path.join(data, "session-token"), app.token);
  const found = await findRunning(data, app.port);
  expect(found).toMatchObject({ port: app.port, working: 0, version: expect.stringMatching(/^\d+\.\d+\.\d+$/) });
  await stopRunning(found!);
  expect(await findRunning(data, app.port)).toBeNull();
});
