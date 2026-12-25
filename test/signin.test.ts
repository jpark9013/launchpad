import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { readParts } from "../server/pipeline.ts";
import { crews, difficultyOf, type Task } from "../server/router.ts";
import { parseSignIn, takeNeonKey } from "../server/signin.ts";
import { guessKind, readPriority, sizeByRules } from "../server/triage.ts";

test("sign-in pages and codes are read from each tool's output", () => {
  expect(parseSignIn("github", "! First copy your one-time code: AB12-CD34\nOpen this URL to continue in your web browser: https://github.com/login/device\n")).toEqual({ url: "https://github.com/login/device", code: "AB12-CD34" });
  expect(parseSignIn("vercel", "  Visit https://vercel.com/oauth/device?user_code=ABCD-EFGH\n")).toMatchObject({ url: "https://vercel.com/oauth/device?user_code=ABCD-EFGH", code: "ABCD-EFGH" });
  expect(parseSignIn("neon", "Auth Url: https://oauth2.neon.tech/oauth2/auth?client_id=x\n")?.url).toBe("https://oauth2.neon.tech/oauth2/auth?client_id=x");
  expect(parseSignIn("claude", "https://platform.claude.com/oauth/authorize?code=true\n")?.url).toContain("platform.claude.com");
  expect(parseSignIn("fly", "Open this URL:\n\n    https://fly.io/app/auth/cli/abc123\n\n")?.url).toBe("https://fly.io/app/auth/cli/abc123");
  // Half an address isn't offered, and neither is any other site.
  expect(parseSignIn("claude", "https://platform.claude.com/oauth/auth")).toBeNull();
  expect(parseSignIn("vercel", "https://vercel.com.evil.example/x")).toBeNull();
  expect(parseSignIn("github", "https://evil.example/github.com/login/device")).toBeNull();
});

test("Neon's key is moved out of its file, not copied", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "launchpad-neon-"));
  mkdirSync(path.join(dir, "profiles"));
  writeFileSync(path.join(dir, "profiles/launchpad.json"), JSON.stringify({ api_key: "napi_x" }));
  expect(takeNeonKey(dir)).toBe("napi_x");
  expect(existsSync(dir)).toBe(false);
  expect(() => takeNeonKey(dir)).toThrow(/Paste one/);
});

test("the lead's list of parts is checked before anyone starts", () => {
  const block = (v: unknown) => `Here:\n\`\`\`json\n${typeof v === "string" ? v : JSON.stringify(v)}\n\`\`\``;
  expect(readParts(block({ parts: [{ name: "A", task: "t", level: 9 }] }), 3)).toEqual([{ name: "A", task: "t", files: [], level: 5, size: 3 }]);
  expect(readParts("no idea", 3)).toMatch(/no json/);
  expect(readParts(block("{oops"), 3)).toBeTypeOf("string");
  expect(readParts(block({ parts: Array(4).fill({ name: "A", task: "t" }) }), 3)).toMatch(/most is 3/);
});

test("Auto reads what matters from the request", () => {
  const of = (p: string, mode: "edit" | "ask" = "edit") => readPriority(p, mode, sizeByRules(p, 20_000)).priority;
  expect(of("quickly rename the header")).toBe("fast");
  expect(of("make this as cheap as possible: add a dark mode and settings page with profile photos")).toBe("cheap");
  expect(of("add a budget tracker page to the app with charts for each month and category")).not.toBe("cheap");
  expect(of("add password reset with email")).toBe("quality");
  expect(of("what does this repo do?", "ask")).toBe("fast");
});

test("bots and scrapers are recognised as always-on programs, sites aren't", () => {
  for (const p of ["an online chess bot that plays on lichess", "scrape apartment listings every 10 minutes and message me new ones", "a discord bot for my server", "a backend only service that watches for restocks"]) expect(guessKind(p), p).toBe("service");
  for (const p of ["a shared grocery list", "a dashboard that monitors my spending", "a chess game I can play with friends", "a website for my robotics club"]) expect(guessKind(p), p).toBe("web");
});

test("the instant estimate sees separate features as separable, and one long request as one", () => {
  const cafe = sizeByRules("A cafe site with a public menu page, an online ordering flow with a cart, a kitchen display that updates live, a staff rota with swaps, and sales reports with charts", 0, true);
  expect(cafe.parts).toBe(5);
  expect(Math.round(cafe.size)).toBeGreaterThanOrEqual(4);
  expect(sizeByRules("a tip splitter that remembers my last tip", 0, true).parts).toBe(1);
  expect(sizeByRules("change the button colour to blue and make the font bigger", 20_000).parts).toBe(1);
  expect(sizeByRules("add a login page, then use it to protect the reports page, the settings page and the billing page", 20_000).parts).toBe(1);
});

test("team size: dependent work never gets a team, the cap limits it, speed favours it", () => {
  const big: Task = { difficulty: difficultyOf(3), output: 22_000, context: 40_000 };
  expect(crews(big, 1, ["claude"], "balanced")).toHaveLength(1);
  const all = crews(big, 5, ["claude"], "balanced");
  expect(all).toHaveLength(5);
  expect(crews(big, 5, ["claude"], "balanced", { max: 3 })).toHaveLength(3);
  expect(crews(big, 5, ["claude"], "balanced", { cap: all[0].cost }).every((c) => c.cost <= all[0].cost || c.agents === 1)).toBe(true);
  const best = (p: "cheap" | "fast") => crews(big, 5, ["claude"], p).toSorted((a, b) => a.score - b.score)[0].agents;
  expect(best("fast")).toBeGreaterThanOrEqual(best("cheap"));
});
