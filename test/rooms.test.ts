import { spawn } from "node:child_process";
import { symlinkSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Refused, Room } from "../library/rooms/client.ts";
import { credentials, read, secretWith, sign, type Ticket } from "../library/rooms/ticket.ts";
import { roomFiles } from "../server/rooms.ts";
import { put, tmp } from "./helpers.ts";

/** The room server exactly as it goes online. */
const KEY = "k".repeat(64), dir = tmp();
let port = 0, server: ReturnType<typeof spawn>;
const start = () => new Promise<void>((resolve, reject) => {
  server = spawn(process.execPath, ["main.ts"], { cwd: dir, env: { ...process.env, ROOMS_KEY: KEY, PORT: String(port), HOST: "127.0.0.1" }, stdio: ["ignore", "ignore", "inherit"] });
  server.once("error", reject);
  const ask = () => fetch(`http://127.0.0.1:${port}/health`).then(() => resolve(), () => setTimeout(ask, 50));
  ask();
});
beforeAll(async () => {
  put(dir, roomFiles());
  symlinkSync(path.resolve("node_modules"), path.join(dir, "node_modules"));
  port = await new Promise<number>((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
  await start();
});
const all: Room[] = [];
afterAll(() => { for (const r of all) r.leave(); server.kill(); });

const app = credentials("app1", KEY);
const ticket = (room: string, id: string, over: Partial<Ticket> = {}) => sign({ app: app.id, room, id, name: id.toUpperCase(), max: 8, keeps: "host", until: Date.now() + 60_000, ...over }, app.secret);
const enter = (room: string, id: string, over?: Partial<Ticket>) => {
  const r = new Room(async () => ({ url: `ws://127.0.0.1:${port}`, ticket: ticket(room, id, over) }));
  all.push(r);
  return r;
};
const until = (what: () => unknown) => vi.waitFor(() => { if (!what()) throw new Error("not yet"); }, { timeout: 12_000, interval: 20 });

test("people in a room hear each other, see who's there, and find what it keeps when they come later", async () => {
  const a = enter("one", "a");
  await until(() => a.hosting);
  const b = enter("one", "b"), other = enter("two", "x");
  await until(() => b.now.standing === "in" && a.now.people.length === 2 && other.hosting);
  const heard: unknown[] = [];
  for (const r of [a, b, other]) r.hear((what, from) => heard.push([r.now.me, what, from]));
  a.say({ go: 1 });
  b.say("to you", "host");
  a.say("nobody", "gone");
  await until(() => heard.length === 2);
  expect(heard).toEqual(expect.arrayContaining([["b", { go: 1 }, "a"], ["a", "to you", "b"]]));
  a.keep("seed", 7);
  a.keep("old", 1);
  a.keep("old", null);
  b.keep("seed", 8); // only the host may
  b.show({ ready: true });
  await until(() => a.now.people.find((p) => p.id === "b")?.shows);
  const c = enter("one", "c");
  await until(() => c.now.standing === "in");
  expect(c.now).toMatchObject({ host: "a", kept: { seed: 7 }, people: [{ id: "a", name: "A" }, { id: "b", shows: { ready: true } }, { id: "c" }] });
  expect(Math.abs(c.time() - Date.now())).toBeLessThan(200);

  a.leave();
  await until(() => b.hosting && c.now.host === "b");
  b.keep("seed", 9);
  await until(() => c.now.kept.seed === 9);
  expect(heard).toHaveLength(2);
});

test("a full room, a second window, a refusal and a forged ticket each end the right way", async () => {
  const a = enter("small", "a", { max: 2 }), b = enter("small", "b", { max: 2 });
  await until(() => a.now.people.length === 2);
  const c = enter("small", "c", { max: 2 });
  await until(() => c.now.standing === "full");
  const again = enter("small", "b", { max: 2 });
  await until(() => again.now.standing === "in" && b.now.standing === "elsewhere");
  expect(a.now.people.map((p) => p.id)).toEqual(["a", "b"]);
  const no = new Room(async () => { throw new Refused("There's no game with that code."); });
  await until(() => no.now.standing === "refused");
  expect(no.now.reason).toBe("There's no game with that code.");

  const closed = (first: string) => new Promise<number>((r) => { const s = new WebSocket(`ws://127.0.0.1:${port}`); s.onopen = () => s.send(first); s.onclose = (e) => r(e.code); });
  const t = ticket("small", "z"), changed = `${Buffer.from(Buffer.from(t.split(".")[0], "base64url").toString().replace('"z"', '"a"')).toString("base64url")}.${t.split(".")[1]}`;
  expect(await Promise.all([closed("hello"), closed(changed), closed(ticket("small", "z", { until: 1 })), closed(sign({ ...(read(t, secretWith(KEY)) as Ticket), app: "x".repeat(43) + ".app1" }, app.secret))])).toEqual([4001, 4001, 4001, 4001]);
});

test("whoever sends far too much is put out, and the others play on", async () => {
  const a = enter("flood", "a");
  await until(() => a.hosting);
  const s = new WebSocket(`ws://127.0.0.1:${port}`), out = new Promise<number>((r) => (s.onclose = (e) => r(e.code)));
  await new Promise((r) => (s.onopen = r));
  s.send(ticket("flood", "b"));
  for (let i = 0; i < 400; i++) s.send('{"do":"say","what":1}');
  expect(await out).toBe(4000);
  await until(() => a.now.people.length === 1);
  expect(a.now.standing).toBe("in");
});

test("after the room server starts anew, everyone is back in the room with what it kept", { timeout: 40_000 }, async () => {
  const a = enter("back", "a");
  await until(() => a.hosting);
  const b = enter("back", "b");
  await until(() => b.now.standing === "in");
  a.keep("score", [3, 2]);
  a.show("red");
  await until(() => b.now.kept.score);
  const gone = new Promise((r) => server.once("exit", r));
  server.kill();
  await gone;
  await until(() => a.now.standing === "lost" && b.now.standing === "lost");
  await start();
  await until(() => a.now.standing === "in" && b.now.standing === "in" && a.now.people.length === 2);
  await until(() => a.now.kept.score && b.now.kept.score && b.now.people.find((p) => p.id === "a")?.shows === "red");
  expect([a.now.host, b.now.host].every((h) => h === a.now.host)).toBe(true);
});
