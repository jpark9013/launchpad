// @ts-check
// Written by Launchpad, which replaces it when it changes. Looks at the apps in apps.json and keeps one open issue per problem.
import { readFileSync } from "node:fs";

const { GITHUB_API_URL: api, GITHUB_REPOSITORY: repo, GITHUB_REPOSITORY_OWNER: owner, GITHUB_TOKEN: token, FULL } = process.env;
const PAUSE = Number(process.env.PAUSE ?? 15_000);
/** @type {{ id: string, name: string, url: string }[]} */
const apps = JSON.parse(readFileSync(new URL("./apps.json", import.meta.url), "utf8"));

/** @returns {Promise<any>} */
async function github(/** @type {string} */ method, /** @type {string} */ path, /** @type {object | undefined} */ body = undefined) {
  const r = await fetch(`${api}/repos/${repo}${path}`, { method, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`GitHub answered ${r.status} to ${method} ${path}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

/** What a visitor gets, or null when it's fine. One bad answer can be a hiccup, so it takes three. */
async function down(/** @type {string} */ url) {
  let last = "";
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, PAUSE));
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { "user-agent": "launchpad-watch" } });
      await r.body?.cancel();
      if (r.status < 500) return null;
      last = `${url} answers with error ${r.status}.`;
    } catch {
      last = `${url} doesn't answer.`;
    }
  }
  return last;
}

/** @type {{ number: number, body: string | null }[]} */
const open = await github("GET", "/issues?state=open&labels=launchpad&per_page=100");
const mark = (/** @type {string} */ id, /** @type {string} */ kind) => `<!-- launchpad ${id} ${kind} -->`;
/** Opens an issue for a new problem and closes the one for a problem that's gone. */
async function note(/** @type {{ id: string, name: string }} */ app, /** @type {"down" | "broken"} */ kind, /** @type {string | null} */ what) {
  const known = open.find((i) => i.body?.includes(mark(app.id, kind)));
  if (what && !known) {
    // Being assigned is what makes GitHub tell you.
    await github("POST", "/issues", { title: kind === "down" ? `${app.name} is down` : `Something in ${app.name} doesn't work`, body: `${what}\n\nLaunchpad looks into it as soon as it's open on your computer. This closes by itself once it works again.\n\n${mark(app.id, kind)}`, labels: ["launchpad"], assignees: [owner] });
  } else if (!what && known) {
    await github("POST", `/issues/${known.number}/comments`, { body: "It works again." });
    await github("PATCH", `/issues/${known.number}`, { state: "closed" });
  }
  console.log(`${app.name}: ${what ?? (kind === "down" ? "up" : "everything pressed works")}`);
}

for (const app of apps) {
  const problem = await down(app.url);
  await note(app, "down", problem);
  if (problem || FULL !== "true") continue;
  // @ts-ignore: written next to this file from tryout.ts
  const { tryOut, inFull } = await import("./tryout.mjs");
  const faults = await tryOut(app.url);
  if (!faults) throw new Error("There's no browser on this machine.");
  await note(app, "broken", faults.length ? inFull(faults) : null);
}
// An app that was removed or paused has nothing left to fix.
for (const i of open) {
  const id = /<!-- launchpad (\S+) /.exec(i.body ?? "")?.[1];
  if (id && !apps.some((a) => a.id === id)) await github("PATCH", `/issues/${i.number}`, { state: "closed" });
}
