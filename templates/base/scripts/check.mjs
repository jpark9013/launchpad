// The gate every change passes before it ships: types, production build, then a real
// boot of the built server with HTTP requests against it.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer as createEndpoint } from "node:http";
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
// Stands in for the endpoint the apps share for Google sign-in, and answers with someone nobody invited.
const endpoint = createEndpoint((q, s) => s.setHeader("content-type", "application/json").end(JSON.stringify(q.url === "/api/token" ? { access_token: "check", token_type: "Bearer" } : { id: "check", name: "Check", email: "google@example.com", email_verified: true })));
await new Promise((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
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
  SIGN_IN_URL: `http://127.0.0.1:${endpoint.address().port}`,
  SIGN_IN_ID: "check",
  SIGN_IN_SECRET: "check",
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
if (existsSync("test/difficulty.mjs") && existsSync("common/difficulty/index.ts")) {
  step("first-attempt clears by skill level", ["--input-type=module", "-e", `
    import { checkDifficulty } from "./common/difficulty/index.ts";
    import { levels, play } from "./test/difficulty.mjs";
    console.table(await checkDifficulty(levels, play));
  `]);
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

    if (existsSync("app/api/workspace/route.ts") && readFileSync("app/api/workspace/route.ts", "utf8").includes("Launchpad workspace v1")) {
      const other = await signUp(invite);
      if (!other.ok) throw new Error("Could not register a second test account.");
      const second = other.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const workspace = (who, body) => get("/api/workspace", {
        method: body ? "POST" : "GET",
        headers: { cookie: who, origin: base, "content-type": "application/json" },
        body: body && JSON.stringify(body),
      });
      const expect = (ok, message) => { if (!ok) throw new Error("Workspace check failed. " + message); };
      expect((await workspace("")).status === 401, "Signed-out data was accessible.");
      const create = { action: "create", title: "Test record" };
      expect((await workspace(cookie, { ...create, userId: "someone" })).status === 400, "An owner was accepted from the client.");
      const forged = await get("/api/workspace", { method: "POST", headers: { cookie, origin: "https://other.invalid", "content-type": "application/json" }, body: JSON.stringify(create) });
      expect(forged.status === 403, "An unrelated origin could write records.");
      expect((await get("/api/workspace?page=-1", { headers: { cookie } })).status === 400, "Invalid page accepted.");
      const created = await workspace(cookie, create);
      expect(created.status === 201, "Could not create a record.");
      const { id } = await created.json();
      const edit = { action: "edit", title: "Edited", done: true, id };
      const drop = { action: "delete", id };
      expect((await workspace(second, edit)).status === 404 && (await workspace(second, drop)).status === 404, "Another account could change the record.");
      expect((await workspace(cookie, edit)).ok, "The owner could not edit.");
      expect((await workspace(cookie, { action: "settings", compact: true, model: "gemini" })).ok, "Could not save preferences.");
      const mine = await (await workspace(cookie)).json();
      const theirs = await (await workspace(second)).json();
      expect(mine.items[0]?.title === "Edited" && mine.items[0].done && mine.settings.compact && mine.settings.model === "gemini", "Saved data was missing.");
      expect(!theirs.items.length && !theirs.settings.compact && theirs.settings.model !== "gemini", "Private data crossed accounts.");
      expect((await workspace(cookie, drop)).ok && !(await (await workspace(cookie)).json()).items.length, "Delete did not persist.");
    }

    /** Where someone ends up after Google, or the status if the app doesn't send them there. */
    const google = async (requestSignUp, code = "") => {
      const start = await get("/api/auth/sign-in/social", {
        method: "POST",
        headers: { "content-type": "application/json", origin: base, "x-invite-code": code },
        body: JSON.stringify({ provider: "google", requestSignUp, callbackURL: "/", errorCallbackURL: "/sign-in" }),
      });
      const { url } = start.ok ? await start.json() : {};
      if (!url?.startsWith(env.SIGN_IN_URL)) return start.status;
      const cookie = start.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      return (await get(`/api/auth/callback/google?code=check&state=${new URL(url).searchParams.get("state")}`, { headers: { cookie } })).headers.get("location");
    };
    const uninvited = await google(false);
    // A status means the app has no Google sign-in, or a Google client of its own.
    if (typeof uninvited !== "number") {
      if (!uninvited.includes("signup_disabled") || (await google(true, "wrong-code")) !== 403) throw new Error("Google sign-in makes accounts without the invite code. In lib/auth.ts, set disableImplicitSignUp and have the invite code hook cover /sign-in/social with requestSignUp.");
      const invited = await google(true, invite);
      if (invited !== "/") throw new Error(`Google sign-up with an invite ended at ${invited}`);
    }
  }
  console.log("\nCHECK PASSED");
} catch (e) {
  fail(e.message);
  console.error(log.slice(-4000));
} finally {
  server.kill();
  endpoint.close();
  rmSync(".data/check", { recursive: true, force: true });
}
