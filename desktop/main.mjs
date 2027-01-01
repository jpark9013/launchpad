// @ts-check
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { findRunning, stopRunning, tell } from "./running.mjs";
import { installation } from "./update.mjs";

/** Runs in the bundled Node. Decide which port to use before importing the server or opening its database. */
const data = /** @type {string} */ (process.env.LAUNCHPAD_DATA);
const first = Number(process.env.LAUNCHPAD_PORT ?? 4321);
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const input = createInterface({ input: process.stdin });
const closed = () => process.exit(0);
input.on("close", closed);

async function start() {
  const other = await findRunning(data, first);
  if (other) {
    let share = other.version === version;
    if (!share) {
      tell({ other: other.version ?? "an older version", version, working: other.working });
      const choice = await new Promise((resolve) => input.once("line", resolve));
      if (choice === "replace") await stopRunning(other);
      else if (choice === "share") share = true;
      else return closed();
    }
    if (share) {
      // The terminal owns this server. Closing the window leaves it running.
      tell({ link: other.link });
      input.on("line", (s) => {
        if (s === "quit") closed();
        if (s === "check") tell({ message: "Check for updates in the Launchpad running in your terminal." });
      });
      return;
    }
  }

  let port = first;
  while (!await free(port)) if (++port > first + 20) throw new Error(`Ports ${first} to ${first + 20} are all in use.`);
  process.env.LAUNCHPAD_PORT = String(port);
  process.env.LAUNCHPAD_DESKTOP = "1";
  process.env.LAUNCHPAD_NO_OPEN = "1";
  delete process.env.LAUNCHPAD_WEB;
  delete process.env.LAUNCHPAD_KEY_STDIN;
  delete process.env.LAUNCHPAD_INSTALLED;
  if (process.argv[2]) process.env.LAUNCHPAD_INSTALLED = JSON.stringify(installation(process.argv[2]));
  const { windowCommand } = await import("../server/index.ts");
  input.off("close", closed).on("close", () => windowCommand("disconnect"));
  input.on("line", windowCommand);
}

const free = (/** @type {number} */ port) =>
  new Promise((resolve) => {
    const s = createServer().once("error", () => resolve(false)).listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
  });

start().catch((e) => {
  tell({ error: String(e.message ?? e).replace(/k=[0-9a-f]+/g, "k=…") });
  input.off("close", closed).close();
  process.exitCode = 1;
});
