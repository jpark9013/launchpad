import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, expect, test } from "vitest";
import { codexTmp, unwrap } from "../server/agent/codex.ts";
import { callTool, confine } from "../server/agent/tools.ts";
import { PORT } from "../server/config.ts";
import { db, repos } from "../server/db.ts";
import { assertNoLeaks, commitAll, push } from "../server/git.ts";
import { bash, CODEX, codexPermissions, prepareSandbox, runSandboxed, sandboxHome, sandboxProblem, SEATBELT } from "../server/sandbox.ts";
import { redact, scanFiles } from "../server/scan.ts";
import { vault } from "../server/vault.ts";
import { gitRepo, put, repo, sh, slash, patient } from "./helpers.ts";
import { pin } from "../server/mcp.ts";

const WINDOWS = process.platform === "win32";
const home = slash(os.homedir());
const root = gitRepo({ "a.txt": "hello\n", ".env.example": "API_KEY=\n", ".gitignore": ".env\n" });
const other = gitRepo({ "private.txt": "other repo's data" });
beforeAll(async () => {
  // On a build machine this is the approval step, which passes without a prompt there.
  if (WINDOWS && process.env.CI) await prepareSandbox();
  writeFileSync(path.join(root, ".env"), "API_KEY=local-env-value");
  repos.insert(repo(root));
  repos.insert(repo(other, { id: "r2" }));
}, patient(180_000));
const run = (command: string, o: { readEnv?: boolean } = {}) => runSandboxed({ repoId: "r1", repoPath: root, command, timeoutMs: 25_000, ...o });

test("sandbox: the startup self-check passes", async () => expect(await sandboxProblem()).toBeNull());
test("sandbox: normal work succeeds", async () => {
  const r = await run("echo hi > made.txt && cat made.txt && node -e 'console.log(1+1)' && npm --version");
  expect(r.code).toBe(0);
  expect(r.output).toMatch(/hi\n2\n/);
});
test.each([
  ["home folder", `ls ${home}/.ssh ${home}/Documents`],
  ["Codex sign-in", `cat ${home}/.codex/auth.json`],
  ["Launchpad's data", `cat ${slash(process.env.LAUNCHPAD_DATA!)}/launchpad.db`],
  ["another repo", `cat ${slash(other)}/private.txt`],
  [".env", "cat .env"],
  [".git writes", "echo x > .git/hooks/pre-commit"],
  [".git writes, other case", "echo x > .GIT/config"],
  ["writes outside the repo", "echo x > ../escaped.txt"],
  ["writes through a symlink", `ln -s ${slash(other)} link && echo x > link/private.txt`],
  ...(SEATBELT ? [["Keychain tool", "/usr/bin/security list-keychains"], ["AppleScript", "osascript -e 'return 1'"]] : []),
  ["Docker socket", "curl -s -m 2 --unix-socket /var/run/docker.sock http://x/version"],
])("sandbox blocks %s", async (_, command) => {
  const r = await run(`echo started; ${command}`);
  expect(r.output).toMatch(/^started/m); // or a sandbox that never starts would pass
  expect(r.code).not.toBe(0);
  expect(r.output).not.toMatch(/other repo's data|local-env-value|access_token/);
  expect(readFileSync(path.join(other, "private.txt"), "utf8")).toBe("other repo's data");
});
test("sandbox: a repo inside a blocked folder still works, as real ones in the home folder do", async () => {
  const nested = path.join(process.env.LAUNCHPAD_DATA!, "nested");
  mkdirSync(nested);
  put(nested, { "in.txt": "readable", "sub/x.txt": "x", ".env": "local-env-value" });
  const r = await runSandboxed({ repoId: "r9", repoPath: nested, command: "cat in.txt && ls . sub && mkdir -p $TMPDIR/d && ls $TMPDIR/d && cat ../launchpad.db; cat .env" });
  expect(r.output).toContain("readable");
  expect(r.output).toContain("x.txt");
  expect(r.output).not.toMatch(/local-env-value|SQLite format/);
  expect(r.code).not.toBe(0);
});
test("Codex's sandbox: Node runs in a repo inside a blocked folder, and everything around it stays closed", async () => {
  const parent = path.join(process.env.LAUNCHPAD_DATA!, "codex");
  const app = path.join(parent, "app");
  // Windows doesn't allow the other characters in names.
  const [odd, quoted] = WINDOWS ? ["odd [1]", "q'uote"] : ["odd [1]*", 'q"uote'];
  put(parent, { "app/ok.js": "console.log('node ran')", "app/.env": "closed-env", "app/pkg/.env.staging": "closed-staging", "beside/x": "closed-beside", [`${odd}/x`]: "closed-odd", [`${quoted}/x`]: "closed-quote", loose: "closed-loose" });
  const script = `node ok.js | cat; echo w > made && cat made; cat .env pkg/.env.staging ../beside/x "../${odd}/x" ${WINDOWS ? `"../${quoted}/x"` : `'../${quoted}/x'`} ../loose ../../launchpad.db ${slash(other)}/private.txt ${home}/.codex/auth.json; echo x > ../out; echo x > ../beside/x; curl -s -m 2 --unix-socket /var/run/docker.sock http://x/version; true`;
  const file = path.join(codexTmp("r8"), "script.sh");
  writeFileSync(file, script);
  const out = execFileSync(CODEX[0], [...CODEX.slice(1), "sandbox", ...(await codexPermissions({ id: "r8", path: app }, { readOnly: false, network: false })), "--", bash(), file], { cwd: app, env: { ...process.env, CODEX_HOME: sandboxHome("codex"), TMPDIR: codexTmp("r8") }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  expect(out).toBe("node ran\nw\n");
  expect(existsSync(path.join(parent, "out"))).toBe(false);
  expect(readFileSync(path.join(parent, "beside/x"), "utf8")).toBe("closed-beside");
});
test("sandbox: a folder closed off by one repo's run opens again for a repo inside it", async () => {
  const dir = path.join(process.env.LAUNCHPAD_DATA!, "later", "app");
  put(dir, { "ok.js": "console.log('node ran')" });
  await run("true");
  repos.insert(repo(dir, { id: "later" }));
  for (let i = 0; i < 2; i++) expect((await runSandboxed({ repoId: "later", repoPath: dir, command: "node ok.js" })).output).toContain("node ran");
}, patient(60_000));
test("sandbox: repos that share a folder work in turn and at once, and never read each other", async () => {
  const parent = path.join(process.env.LAUNCHPAD_DATA!, "shared");
  const names = ["one", "two"];
  for (const n of names) {
    put(path.join(parent, n), { "ok.js": "console.log('node ran')", "secret.txt": `secret-of-${n}\n` });
    repos.insert(repo(path.join(parent, n), { id: `shared-${n}` }));
  }
  const both = names.map((n) => `cat "${slash(path.join(parent, n))}/secret.txt"`).join("; ");
  const go = async (n: string) => {
    const r = await runSandboxed({ repoId: `shared-${n}`, repoPath: path.join(parent, n), command: `node ok.js && echo w > made && cat made; ${both}; true` });
    expect(r.output).toMatch(/node ran\nw\n/);
    expect(r.output.match(/secret-of-\w+/g)).toEqual([`secret-of-${n}`]);
  };
  for (const n of [...names, ...names]) await go(n);
  await Promise.all([...names, ...names].map(go));
}, patient(120_000));
test("Codex commands are shown without the shell's quoting", () => {
  expect(unwrap(`/bin/zsh -lc 'rg "a b" '"'"'x*'"'"' .'`)).toBe(`rg "a b" 'x*' .`);
  expect(unwrap(`/bin/zsh -lc "echo \\"hi\\" \\$HOME"`)).toBe('echo "hi" $HOME');
  expect(unwrap("/bin/zsh -lc ls")).toBe("ls");
  expect(unwrap("git status")).toBe("git status");
});
test("sandbox: Launchpad's own port is unreachable, others work", async () => {
  const listen = (port: number) => new Promise<ReturnType<typeof createServer>>((r) => { const s = createServer((_, res) => res.end("reached")).listen(port, "127.0.0.1", () => r(s)); });
  const [own, free] = await Promise.all([listen(PORT), listen(0)]);
  const freePort = (free.address() as { port: number }).port;
  // Codex's sandbox can't close one port; there, the session cookie is what keeps commands out.
  if (SEATBELT) expect((await run(`curl -s -m 3 http://127.0.0.1:${PORT}`)).output).not.toContain("reached");
  expect((await run(`curl -s -m 3 http://127.0.0.1:${freePort}`)).output).toContain("reached");
  own.close(), free.close();
});
test("sandbox: no inherited secrets in the environment; checks may read the repo's own .env", async () => {
  process.env.SOME_TOKEN = "inherited-value";
  expect((await run("env")).output).not.toContain("inherited-value");
  expect((await run("cat .env", { readEnv: true })).output).toContain("local-env-value");
});
test("sandbox: background processes end with the command, and time limits hold", async () => {
  await run("(sleep 2; echo late > late.txt) & echo started");
  const t = Date.now();
  expect((await runSandboxed({ repoId: "r1", repoPath: root, command: "sleep 30", timeoutMs: 500 })).timedOut).toBe(true);
  expect(Date.now() - t).toBeLessThan(4000);
  await new Promise((r) => setTimeout(r, 2200));
  expect(existsSync(path.join(root, "late.txt"))).toBe(false);
});

test("what an app runs gives way to everything else on the computer", { timeout: patient(30_000) }, async () => {
  expect((await run(`node -e 'const { execFileSync } = require("child_process"); console.log("at " + execFileSync(process.execPath, ["-p", "os.getPriority()"]))'`)).output).toMatch(/at (10|7)\b/); // Windows has steps, not numbers
});

test("file tools can't leave the repo", async () => {
  if (!existsSync(path.join(root, "out"))) symlinkSync(other, path.join(root, "out"), "junction");
  mkdirSync(path.join(root, "sub"), { recursive: true });
  for (const p of ["../x", "/etc/passwd", "out/private.txt", "out/new.txt", ".git/config", ".GIT/config", "sub/../.git/config", ".env", "sub/.env.local", ".ENV", ...(WINDOWS ? [".env::$DATA", ".env.", ".git./config"] : [])]) expect(() => confine(root, p), p).toThrow();
  for (const p of ["a.txt", "new/deep/file.ts", ".env.example", "./sub/x"]) expect(confine(root, p)).toContain(root);
  const ctx = { repo: repo(root), readOnly: true, signal: new AbortController().signal, onTool: () => {} };
  expect((await callTool("write_file", { path: "a.txt", content: "no" }, ctx)).ok).toBe(false);
  expect((await callTool("run_command", { command: "touch no" }, ctx)).ok).toBe(false);
  expect((await callTool("read_file", { path: "a.txt" }, ctx)).text).toBe("hello\n");
  expect((await callTool("search", { pattern: "local-env|hello" }, ctx)).text).toBe("a.txt:1:hello\n");
});

test("vault: encrypted at rest, and a row moved to another repo won't open", () => {
  vault.set("repo:r1", "API_KEY", "repo-one-secret-value");
  const { blob } = db.prepare("select blob from secrets where scope='repo:r1' and name='API_KEY'").get() as { blob: string };
  expect(Buffer.from(blob, "base64").includes("repo-one-secret-value")).toBe(false);
  expect(vault.get("repo:r1", "API_KEY")).toBe("repo-one-secret-value");
  expect(vault.get("repo:r2", "API_KEY")).toBeNull();
  db.prepare("insert into secrets values ('repo:r2', 'API_KEY', ?, 0)").run(blob);
  expect(() => vault.get("repo:r2", "API_KEY")).toThrow();
  db.prepare("delete from secrets where scope='repo:r2'").run();
});

test("scanner: one repo's stored secret is caught in another repo, even in a binary", () => {
  put(other, { "src/x.ts": 'const k = "repo-one-secret-value";', "data.bin": "\0\0\0repo-one-secret-value\0" });
  const found = scanFiles(other, ["src/x.ts", "data.bin"]);
  expect(found.map((f) => [f.file, f.kind])).toEqual([["src/x.ts", "vault"], ["data.bin", "vault"]]);
  const r = repo(other, { id: "r2", acceptedFindings: found.map((f) => f.fingerprint) });
  expect(() => assertNoLeaks(r, ["src/x.ts"])).toThrow(/Stored secret/);
});
test("scanner: key shapes and database passwords, without flagging examples", () => {
  const fake = "sk-ant-" + "api03-" + "a1B2".repeat(8);
  put(other, { "k.ts": fake, "db.ts": "postgres://admin:" + "S3curePassw0rd@db.host.com/x", "ok.md": "postgres://user:password@localhost/db postgres://user:<password>@host/db", ".env.production": "A=1", ".env.example": "A=" });
  expect(scanFiles(other, ["k.ts", "db.ts", "ok.md", ".env.production", ".env.example"]).map((f) => f.file)).toEqual(["k.ts", "db.ts", ".env.production"]);
  expect(redact(`x ${fake} repo-one-secret-value`)).toBe("x [Anthropic key] [API_KEY]");
});
test("a secret committed and then deleted still can't be pushed", async () => {
  const bare = gitRepo({ x: "" });
  sh(bare, "config", "receive.denyCurrentBranch", "ignore");
  const w = gitRepo({ "a.txt": "1" });
  sh(w, "remote", "add", "origin", bare);
  const r = repo(w, { id: "r3" });
  put(w, { "leak.txt": "repo-one-secret-value" });
  await expect(commitAll(r, "x")).rejects.toThrow(/Stopped before anything left/);
  sh(w, "add", "-A"), sh(w, "commit", "-qm", "leak"), sh(w, "rm", "-q", "leak.txt"), sh(w, "commit", "-qm", "clean");
  await expect(push(r)).rejects.toThrow(/Stored secret API_KEY in commit/);
});
test("a repo's own hooks don't run on Launchpad's commits", async () => {
  const w = gitRepo({ "a.txt": "1" });
  writeFileSync(path.join(w, ".git/hooks/pre-commit"), `#!/bin/sh\ntouch ${slash(w)}/hook-ran\n`, { mode: 0o755 });
  put(w, { "b.txt": "2" });
  await commitAll(repo(w, { id: "r4" }), "x");
  expect(existsSync(path.join(w, "hook-ran"))).toBe(false);
});

test("a tool that npx downloads is fixed to one version", async () => {
  const find = async (_: string, tag: string) => (tag === "next" ? "3.0.0" : "2.1.0");
  expect(await pin("npx", ["-y", "@playwright/mcp@latest", "--headless"], find)).toEqual(["-y", "@playwright/mcp@0.0.88", "--headless"]);
  expect(await pin("npx", ["-y", "some-server"], find)).toEqual(["-y", "some-server@2.1.0"]);
  expect(await pin("/opt/homebrew/bin/npx", ["--package", "@a/b@next", "b"], find)).toEqual(["--package", "@a/b@3.0.0", "b"]);
  expect(await pin("npx", ["x@1.2.3"], find)).toEqual(["x@1.2.3"]);
  expect(await pin("node", ["server.js"], find)).toEqual(["server.js"]);
});
