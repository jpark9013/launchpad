import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";
import { evidence } from "../server/evidence.ts";
import { tryOut } from "../server/tryout.ts";

const HOME = `<!doctype html><title>Shop</title>
<nav><a href="/about">About</a> <a href="https://example.com/">Elsewhere</a></nav>
<button onclick="call('POST','/login')">Sign in with ChatGPT</button>
<button onclick="call('POST','/refused')">Save</button>
<button onclick="call('POST','/deleted')">Delete everything</button>
<button onclick="menu.hidden=false">Menu</button>
<div id="menu" hidden><button onclick="missing()">Show totals</button></div>
<form><input required><button>Go</button></form>
<p role="alert" id="say"></p>
<script>async function call(method, url) { const r = await fetch(url, { method }); say.textContent = (await r.json()).error }</script>`;
const asked: string[] = [];
const server = createServer((q, s) => {
  asked.push(q.url!);
  const json = (code: number, error: string) => s.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify({ error }));
  if (q.url === "/login") return json(502, "Could not reach OpenAI.");
  if (q.url === "/refused") return json(401, "Could not save. Sign in first.");
  if (q.url === "/favicon.ico") return s.writeHead(404).end();
  s.writeHead(200, { "content-type": "text/html" }).end(q.url === "/about" ? "<h1>About</h1><script>null.x</script>" : HOME);
});
beforeAll(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", r)));
afterAll(() => void server.close());

test("a browser finds what breaks for a visitor, without pressing anything it shouldn't", { timeout: 90_000 }, async () => {
  const faults = (await tryOut(`http://127.0.0.1:${(server.address() as AddressInfo).port}`))!;
  const said = faults.map((f) => `${f.did}. ${f.saw}`);
  expect(said).toHaveLength(3);
  expect(said).toContainEqual(expect.stringMatching(/Pressed “Sign in with ChatGPT” on \/\. POST \/login answered with error 502.*Could not reach OpenAI/));
  expect(said).toContainEqual(expect.stringMatching(/Pressed “Menu”, then “Show totals” on \/\. The page threw an error.*missing/));
  expect(said).toContainEqual(expect.stringMatching(/about.*null/i));
  expect(asked).toContain("/refused"); // being refused is the app working
  expect(asked).not.toContain("/deleted");
});

test("a long log comes down to the lines that matter", () => {
  const log = [...Array.from({ length: 3000 }, (_, i) => `#12 ${i}.1 npm http fetch package ${i}`), "Error: Cannot find module 'left-pad'", "    at start.js:1", ...Array.from({ length: 3000 }, (_, i) => `[info] tick ${i}`)].join("\n");
  const kept = evidence(log);
  expect(kept).toContain("left-pad");
  expect(kept).toContain("tick 2999");
  expect(kept.length).toBeLessThan(6100);
});
