// The gate every change passes before it ships: types, production build, then a real
// boot of the built server with HTTP requests against it.
import { spawn, spawnSync } from "node:child_process";
import { createECDH, randomBytes } from "node:crypto";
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
// Stands in for the endpoint the apps share for signing in with Google and for email. It answers with someone nobody invited, and keeps what's sent.
const post = [];
const endpoint = createEndpoint((q, s) => {
  if (q.url === "/api/mail") { let text = ""; q.on("data", (d) => (text += d)).on("end", () => { post.push(JSON.parse(text)); s.end("{}"); }); return; }
  s.setHeader("content-type", "application/json").end(JSON.stringify(q.url === "/api/token" ? { access_token: "check", token_type: "Bearer" } : { id: "check", name: "Check", email: "google@example.com", email_verified: true }));
});
await new Promise((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
const pushKey = createECDH("prime256v1");
pushKey.generateKeys();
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
  SIGN_IN_WITH: "google",
  MAIL_URL: `http://127.0.0.1:${endpoint.address().port}`,
  MAIL_ID: "check",
  MAIL_SECRET: "check",
  PUSH_PUBLIC_KEY: pushKey.getPublicKey("base64url"),
  PUSH_PRIVATE_KEY: pushKey.getPrivateKey("base64url"),
  CRON_SECRET: invite,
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
  // Every attempt has a seed of its own, so several processes can share them out and count the same.
  const share = `
    import { levels, play } from "./test/difficulty.mjs";
    const [n, of] = process.env.SHARE.split("/").map(Number);
    let i = 0;
    for (const level of levels) for (let seed = 1; seed <= 12; seed++) for (const player of ["idle", "casual", "regular", "expert"]) if (i++ % of === n) process.send([level.id, player, seed, await play(level, player, seed)]);
    process.disconnect();
    process.exit(0);`;
  step("first-attempt clears by skill level", ["--input-type=module", "-e", `
    import { spawn } from "node:child_process";
    import { availableParallelism } from "node:os";
    import { checkDifficulty } from "./common/difficulty/index.ts";
    import { levels, play } from "./test/difficulty.mjs";
    const of = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2))), won = new Map();
    await Promise.all(Array.from({ length: of }, (_, n) => new Promise((done, fail) => {
      const p = spawn(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(share)}], { env: { ...process.env, SHARE: n + "/" + of }, stdio: ["ignore", "inherit", "inherit", "ipc"] });
      p.on("message", ([level, player, seed, result]) => won.set([level, player, seed].join(), result));
      p.on("error", fail).on("close", (code) => (code ? fail(new Error("Playing the levels stopped with an error.")) : done()));
    })));
    console.table(await checkDifficulty(levels, (level, player, seed) => won.get([level.id, player, seed].join()) ?? play(level, player, seed)));
    process.exit(0);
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
    const password = randomBytes(12).toString("hex");
    const signUp = (code) =>
      get("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: base, "x-invite-code": code },
        body: JSON.stringify({ name: "Check", email: `check-${randomBytes(4).toString("hex")}@example.com`, password }),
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
    const { email } = session.user;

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

    if (existsSync("app/api/groups/[id]/sync/route.ts")) {
      if (!readFileSync("app/api/groups/[id]/sync/route.ts", "utf8").includes("Launchpad groups v1")) throw new Error("Keep app/api/groups and lib/groups.ts as they came. What the app keeps goes into data/kinds.ts.");
      const expect = (ok, message) => { if (!ok) throw new Error("Sharing check failed. " + message); };
      const say = async (who, method, url, body, from = base) => { const r = await get(url, { method, headers: { cookie: who, origin: from, "content-type": "application/json" }, body: body && JSON.stringify(body) }); return { status: r.status, cookie: r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), ...(await r.json().catch(() => ({}))) }; };
      const other = await signUp(invite), outsider = other.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const mine = (await say(cookie, "GET", "/api/groups")).groups?.[0], theirs = (await say(outsider, "GET", "/api/groups")).groups?.[0];
      expect(mine && theirs && mine.id !== theirs.id, "Each new account should begin with a group of its own.");
      const sync = (who, changes = [], since = 0, group = mine.id, from) => say(who, "POST", `/api/groups/${group}/sync`, { since, changes }, from);
      const put = (id, set, more) => ({ key: randomBytes(6).toString("hex"), id, kind: "check", set, at: Date.now(), ...more });
      expect((await sync(cookie, [put("check-one", { text: "First", other: "kept" })])).rows?.length, "Something added didn't come back.");
      for (const [what, r] of [["read or change", await sync(outsider, [put("check-one", { text: "Taken" })])], ["see the activity of", await say(outsider, "GET", `/api/groups/${mine.id}/activity`)], ["rename", await say(outsider, "PATCH", `/api/groups/${mine.id}`, { name: "Taken" })], ["delete", await say(outsider, "DELETE", `/api/groups/${mine.id}`)], ["see a picture of", await say(outsider, "GET", `/api/groups/${mine.id}/photos/${"x".repeat(24)}`)], ["take people out of", await say(outsider, "DELETE", `/api/groups/${mine.id}/people`, { who: "x" })]]) expect(r.status === 404, `Someone who wasn't invited could ${what} a group.`);
      expect((await sync("")).status === 401, "A group could be read without signing in.");
      expect((await sync(cookie, [], 0, mine.id, "https://other.invalid")).status === 403, "Another site could write to a group.");
      expect((await sync(cookie, [put("check-two", { text: 5 }), put("check-six", { text: "x" }, { kind: "nothing" })])).refused?.length === 2, "Something that doesn't fit data/kinds.ts was kept.");
      const guest = (code) => get("/api/auth/sign-in/anonymous", { method: "POST", headers: { "content-type": "application/json", origin: base, "x-invite-code": code, "x-name": "Guest" }, body: "{}" });
      expect((await guest("x".repeat(22))).status === 403, "Someone got in with a link that doesn't exist.");
      const came = await guest(mine.invite), link = came.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      expect(came.ok && (await sync(link)).status === 404, "A guest was in the group before joining it.");
      expect((await say(link, "POST", "/api/join", { link: mine.invite })).id === mine.id, "The invite link didn't let someone in.");
      const seen = await sync(link, [put("check-one", { text: "Second" }), put("check-three", { text: "Guest's" })]);
      expect(seen.people?.length === 2 && seen.rows.length === 2, "Someone who joined doesn't see what's there.");
      const [one] = (await sync(cookie, [], 1)).rows.filter((r) => r.id === "check-one");
      expect(one.data.text === "Second" && one.data.other === "kept", "A change to one field lost another.");
      expect((await say(link, "PATCH", `/api/groups/${mine.id}`, { newLink: true })).status === 403 && (await say(link, "DELETE", `/api/groups/${mine.id}`)).status === 403, "Someone who isn't the owner could do what only the owner may.");
      if (existsSync("lib/alerts.ts")) {
        const today = new Date().toISOString().slice(0, 10), alerts = `/api/groups/${mine.id}/alerts`, hour = new Date().getUTCHours();
        await sync(cookie, [put("check-due", { text: "Due today; bring cake", other: today })]);
        expect((await say(outsider, "GET", alerts)).status === 404 && (await say(link, "PUT", alerts, { changes: true, remindHour: hour, zone: "UTC", device: { endpoint: `${env.SIGN_IN_URL}/push`, p256dh: "x", auth: "x" } })).status === 400, "Notifications could be sent somewhere they shouldn't.");
        expect((await say(link, "PUT", alerts, { changes: true, remindHour: hour, zone: "UTC" })).status === 200, "Reminders couldn't be turned on.");
        const { feed, wants } = await say(link, "GET", alerts), ics = await (await get(feed)).text();
        expect(wants?.remindHour === hour && ics.includes("SUMMARY:Due today\\; bring cake"), "The calendar doesn't have what's in the group.");
        expect((await get(feed.replace(/.{5}\.ics$/, "xxxxx.ics"))).status === 404 && (await get("/api/remind")).status === 404, "A calendar or the reminders could be reached by guessing.");
        const remind = async () => (await (await get("/api/remind", { headers: { authorization: `Bearer ${invite}` } })).json()).sent;
        const [first, again] = [await remind(), await remind()];
        expect(first === 1 && again === 0, `Reminders went out ${first} and then ${again} times, instead of once.`);
      }
      const { invite: fresh } = await say(cookie, "PATCH", `/api/groups/${mine.id}`, { newLink: true });
      expect(fresh && fresh !== mine.invite && (await say(outsider, "POST", "/api/join", { link: mine.invite })).status === 404, "A replaced link still works.");
      const who = (await say(link, "GET", "/api/groups")).me.id;
      expect((await say(cookie, "DELETE", `/api/groups/${mine.id}/people`, { who })).status === 200 && (await sync(link)).status === 404, "Someone taken out can still get in.");
    }

    if (existsSync("lib/mail.ts")) {
      const expect = (ok, message) => { if (!ok) throw new Error("Password reset check failed. " + message); };
      const json = (url, body) => get(`/api/auth/${url}`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(body) });
      const [known, unknown] = [await json("request-password-reset", { email, redirectTo: "/reset" }), await json("request-password-reset", { email: "nobody@example.com", redirectTo: "/reset" })];
      expect(known.ok && known.status === unknown.status && (await known.text()) === (await unknown.text()), "The answer gives away who has an account.");
      for (let i = 0; i < 50 && !post.length; i++) await new Promise((r) => setTimeout(r, 100));
      expect(post.length === 1 && post[0].to === email && post[0].kind === "reset", "No email was sent to the one with an account.");
      const back = (await get(new URL(post[0].link).pathname + new URL(post[0].link).search)).headers.get("location") ?? "";
      const token = new URL(back, base).searchParams.get("token");
      expect(token && (await get(new URL(back, base).pathname)).ok, "The link in the email doesn't lead to a page for a new password.");
      expect((await json("reset-password", { token, newPassword: "another-password-here" })).ok, "The new password wasn't taken.");
      expect(!(await json("reset-password", { token, newPassword: "a-third-password-here" })).ok, "A link worked twice.");
      expect(!(await json("sign-in/email", { email, password })).ok && (await json("sign-in/email", { email, password: "another-password-here" })).ok, "The old password still works, or the new one doesn't.");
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
