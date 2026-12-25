// The gate every change passes before it ships: types, tests, then a real start that must
// answer and stop cleanly.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";

const port = await new Promise((resolve) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const data = path.resolve(".data/check");
rmSync(data, { recursive: true, force: true });
mkdirSync(data, { recursive: true });
const env = { ...process.env, LAUNCHPAD_CHECK: "1", PORT: String(port), DATA_DIR: data };

function step(name, args) {
  console.log(`\n> ${name}`);
  if (spawnSync(process.execPath, args, { stdio: "inherit", env }).status !== 0) {
    console.error(`\nCHECK FAILED at: ${name}`);
    process.exit(1);
  }
}
if (readFileSync("src/main.ts", "utf8").includes("LAUNCHPAD_PLACEHOLDER")) {
  console.error("\nCHECK FAILED: src/main.ts is still the template placeholder");
  process.exit(1);
}
for (const f of ["Dockerfile", "fly.toml"]) if (!existsSync(f)) (console.error(`\nCHECK FAILED: ${f} is missing`), process.exit(1));
step("types", ["node_modules/typescript/bin/tsc"]);
step("tests", ["--test"]);

console.log("\n> start, answer and stop");
const app = spawn(process.execPath, ["src/main.ts"], { env });
let log = "";
app.stdout.on("data", (d) => (log += d));
app.stderr.on("data", (d) => (log += d));
const ended = new Promise((r) => app.on("exit", (code, signal) => r({ code, signal })));
const get = (p) => fetch(`http://127.0.0.1:${port}${p}`, { signal: AbortSignal.timeout(10_000) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let up = false;
  for (let i = 0; i < 60 && !up && app.exitCode === null; i++) {
    up = await get("/health").then((r) => r.ok, () => false);
    if (!up) await wait(250);
  }
  if (!up) throw new Error("/health never answered 200");
  const page = await get("/");
  if (page.status >= 400) throw new Error(`GET / returned ${page.status}`);
  await wait(3000); // long enough for the first run of each job to bring it down
  if (app.exitCode !== null) throw new Error("the program stopped by itself soon after starting");
  app.kill("SIGTERM");
  const end = await Promise.race([ended, wait(8000)]);
  if (!end) throw new Error("it didn't stop within 8 seconds of being asked to");
  // Windows can only stop a program outright, so there is no clean stop to look at.
  if (process.platform !== "win32" && end.code !== 0) throw new Error(`it stopped with code ${end.code ?? end.signal}, expected 0`);
  console.log("\nCHECK PASSED");
} catch (e) {
  console.error(`\nCHECK FAILED: ${e.message}\n${log.slice(-4000)}`);
  process.exitCode = 1;
} finally {
  app.kill("SIGKILL");
  rmSync(data, { recursive: true, force: true, maxRetries: 5 });
}
