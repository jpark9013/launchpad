import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/** Run with node scripts/startup.mjs. Each sample gets an empty database and ephemeral loopback port. */
if (process.argv[2] === "--sample") {
  if (!process.env.LAUNCHPAD_BENCH_DIR || !global.gc) throw new Error("Use node scripts/startup.mjs");
  Object.assign(process.env, {
    LAUNCHPAD_DATA: process.env.LAUNCHPAD_BENCH_DIR, LAUNCHPAD_WEB: "", LAUNCHPAD_NO_OPEN: "1",
    LAUNCHPAD_MASTER_KEY: randomBytes(32).toString("hex"), LAUNCHPAD_PORT: "0", LAUNCHPAD_NO_CHATGPT: "1",
  });
  console.log = () => {}; // Keep the local sign-in URL out of benchmark results.
  const start = performance.now();
  const cpu = process.cpuUsage();
  await import("../server/index.ts");
  const loadMs = Math.round(performance.now() - start);
  await delay(350);
  global.gc();
  const { user, system } = process.cpuUsage(cpu);
  const { rss, heapUsed } = process.memoryUsage();
  process.stdout.write(JSON.stringify({ loadMs, cpuMs: Math.round((user + system) / 1000), rssMiB: Math.round(rss / 1048576), heapMiB: Math.round(heapUsed / 1048576) }), () => process.exit(0));
} else {
  const samples = Array.from({ length: 5 }, () => {
    const dir = mkdtempSync(path.join(tmpdir(), "launchpad-benchmark-"));
    try {
      return JSON.parse(execFileSync(process.execPath, ["--expose-gc", import.meta.filename, "--sample"], {
        encoding: "utf8", timeout: 30_000, env: { ...process.env, LAUNCHPAD_BENCH_DIR: dir },
      }));
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  console.table(samples);
  console.log("Median", Object.fromEntries(Object.keys(samples[0]).map((key) => [key, samples.map((s) => s[key]).sort((a, b) => a - b)[2]])));
}
