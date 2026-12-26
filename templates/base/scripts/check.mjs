// The gate every change passes before it ships: types, production build, then a real
// boot of the built server with HTTP requests against it.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";

const fullstack = existsSync("db/schema.ts");
const port = await new Promise((resolve) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const base = `http://localhost:${port}`;
const invite = randomBytes(6).toString("hex");
// Never touch a real database from the check.
const { DATABASE_URL: _ignored, AI_FREE_DAILY: _off, ...clean } = process.env;
const env = {
  ...clean,
  NEXT_TELEMETRY_DISABLED: "1",
  LAUNCHPAD_CHECK: "1",
  PGLITE_DIR: ".data/check",
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  BETTER_AUTH_URL: base,
  ACCESS_MODE: "invite",
  INVITE_CODE: invite,
  CHATGPT_CLIENT_ID: "oaiapp_check",
};

function step(name, args) {
  console.log(`\n> ${name}`);
  const r = spawnSync(process.execPath, args, { stdio: "inherit", env });
  if (r.status !== 0) {
    console.error(`\nCHECK FAILED at: ${name}`);
    process.exit(1);
  }
}

function fail(message) {
  console.error(`\nCHECK FAILED: ${message}`);
  process.exitCode = 1;
}

if (readFileSync("app/page.tsx", "utf8").includes("LAUNCHPAD_PLACEHOLDER")) {
  fail("app/page.tsx is still the template placeholder");
  process.exit(1);
}
// Through Node, because Windows can't start the shims in node_modules/.bin directly.
const next = "node_modules/next/dist/bin/next";
if (fullstack) step("migrations match db/schema.ts", ["node_modules/drizzle-kit/bin.cjs", "generate"]);
step("production build", [next, "build"]);
step("types", ["node_modules/typescript/bin/tsc", "--noEmit"]);

console.log("\n> boot and request");
rmSync(".data/check", { recursive: true, force: true });
const server = spawn(process.execPath, [next, "start", "-p", String(port), "-H", "127.0.0.1"], { env });
let log = "";
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));

const get = (path, init) => fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(20_000), ...init });
try {
  let up = false;
  for (let i = 0; i < 80 && !up && server.exitCode === null; i++) {
    up = await get("/api/health").then((r) => r.ok, () => false);
    if (!up) await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) throw new Error("/api/health never returned 200");

  const home = await get("/");
  if (home.status >= 400) throw new Error(`GET / returned ${home.status}`);
  if (!home.headers.get("content-security-policy")) throw new Error("security headers are missing");

  if (existsSync("app/api/ai/[action]/route.ts")) for (const [account, page] of [["openrouter", "https://openrouter.ai/auth?"], ["chatgpt", "https://auth.openai.com/api/accounts/authorize?"]]) {
    const signIn = await get(`/api/ai/connect?with=${account}&back=//elsewhere.example`);
    const to = signIn.headers.get("location") ?? "";
    if (!to.startsWith(page) || !to.includes("code_challenge_method=S256") || !/httponly/i.test(signIn.headers.get("set-cookie") ?? "")) {
      throw new Error("/api/ai/connect must send visitors to sign in with their own AI account. Leave app/api/ai as it was.");
    }
  }

  if (fullstack) {
    const signUp = (code) =>
      get("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: base, "x-invite-code": code },
        body: JSON.stringify({ name: "Check", email: `check-${randomBytes(4).toString("hex")}@example.com`, password: randomBytes(12).toString("hex") }),
      });
    const refused = await signUp("wrong-code");
    if (refused.status !== 403) throw new Error(`sign-up with a bad invite code returned ${refused.status}, expected 403`);
    const ok = await signUp(invite);
    if (!ok.ok) throw new Error(`sign-up returned ${ok.status}: ${await ok.text()}`);
    const cookie = ok.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const signedIn = await get("/", { headers: { cookie } });
    if (signedIn.status >= 400) throw new Error(`GET / while signed in returned ${signedIn.status}`);
    const session = await (await get("/api/auth/get-session", { headers: { cookie } })).json();
    if (!session?.user) throw new Error("no session after sign-up");
  }
  console.log("\nCHECK PASSED");
} catch (e) {
  fail(e.message);
  console.error(log.slice(-4000));
} finally {
  server.kill();
  rmSync(".data/check", { recursive: true, force: true });
}
