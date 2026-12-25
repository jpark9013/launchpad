import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { KEYS } from "./connections.ts";
import { repos, settings } from "./db.ts";
import * as fly from "./deploy/fly.ts";
import { projectUsage } from "./deploy/neon.ts";
import { gh, githubAccount } from "./git.ts";
import { redact } from "./scan.ts";
import { vercelToken } from "./signin.ts";
import { tool } from "./tools.ts";
import type { HostUsage } from "./types.ts";
import { vault } from "./vault.ts";

/**
 * How much of each hosting account is used. Every service tells a different amount: Vercel all of
 * it, Neon per database, GitHub once it's allowed, Fly.io nothing beyond what is running.
 */
const run = promisify(execFile);
const day = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
type Reading = Omit<HostUsage, "service" | "label">;

async function vercel(): Promise<Reading> {
  // Its command-line tool is the only documented way to this. LAUNCHPAD_VERCEL_CLI is for the tests.
  const [file, ...first] = process.env.LAUNCHPAD_VERCEL_CLI ? [process.execPath, process.env.LAUNCHPAD_VERCEL_CLI] : await tool("vercel");
  const team = settings.get<string | null>("vercelTeam", null);
  const link = "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fusage";
  const { stdout } = await run(file, [...first, "billing", "usage", "--json", ...(team ? ["--scope", team] : [])], { env: { ...process.env, VERCEL_TOKEN: (await vercelToken()) ?? "", NO_COLOR: "1" }, timeout: 60_000, maxBuffer: 16e6, windowsHide: true })
    .catch((e: Error & { stderr?: string }) => Promise.reject(new Error(e.stderr?.trim().split("\n").at(-1) || "its command-line tool didn't answer.")));
  const r = JSON.parse(stdout.slice(stdout.indexOf("{"))) as { plan?: string; allowances?: { name: string; used: number; limit: number | null; unit: string; period?: string; overage?: string }[] };
  const items = (r.allowances ?? []).map((a) => ({ name: a.name, used: a.used, limit: a.limit, unit: a.unit }));
  const blocks = r.allowances?.some((a) => a.overage === "blocked");
  return { plan: r.plan ?? null, items, link, note: !items.length ? "Vercel didn't list any allowances for this plan." : `${r.allowances![0].period === "rolling_30_days" ? "Counted over the last 30 days." : ""}${blocks ? " Going over takes that feature offline until it falls back under." : ""}`.trim() || null };
}

/** Neon's Free plan as of December 2026: per project, and 100 projects. */
const NEON_FREE = { compute: 100, egress: 5, storage: 1, projects: 100 };
async function neon(): Promise<Reading> {
  const { total, each } = await projectUsage();
  const plan = each[0]?.plan ?? null;
  const free = !plan || plan.startsWith("free");
  const resets = each.flatMap((p) => p.resets ?? [])[0];
  // The allowances are per database, so the fullest ones are what matters.
  const share = (p: (typeof each)[number]) => Math.max(p.compute / NEON_FREE.compute, p.egress / NEON_FREE.egress, p.storage / (p.storageLimit ?? NEON_FREE.storage));
  const items = [
    { name: "Databases", used: total, limit: free ? NEON_FREE.projects : null, unit: "projects" },
    ...each.toSorted((a, b) => share(b) - share(a)).slice(0, 4).flatMap((p) => [
      { name: `${p.name}: compute`, used: p.compute, limit: free ? NEON_FREE.compute : null, unit: "CU-hours" },
      { name: `${p.name}: storage`, used: p.storage, limit: free ? (p.storageLimit ?? NEON_FREE.storage) : null, unit: "GB" },
      { name: `${p.name}: data sent`, used: p.egress, limit: free ? NEON_FREE.egress : null, unit: "GB" },
    ]),
  ];
  return { plan: free ? "free" : plan, items, link: "https://console.neon.tech/app/billing", note: [each.length > 4 && "Showing the four databases closest to a limit.", resets && `Refills ${day(resets)}.`, free ? "A database that uses up its compute or data stops until then." : "Usage is billed; there's no fixed allowance."].filter(Boolean).join(" ") };
}

async function flyio(): Promise<Reading> {
  const apps = repos.all().flatMap((r) => (r.flyApp ? [r.flyApp] : []));
  const costs = await Promise.all(apps.map((a) => fly.monthlyCost(a).catch(() => null)));
  const known = costs.reduce<number>((t, c) => t + (c ?? 0), 0);
  return {
    plan: null, link: "https://fly.io/dashboard/personal/billing",
    items: [{ name: "Apps running for a whole month", used: known, limit: 5, unit: "$" }],
    note: `An estimate from the ${apps.length} ${apps.length === 1 ? "app" : "apps"} Launchpad runs there: Fly.io doesn't share real usage. The free plan covers the first $5 a month once a card is on file; past that it bills.${costs.includes(null) ? " Some machine sizes aren't priced in." : ""}`,
  };
}

/** GitHub's Actions credit per month, and package and artifact storage, by plan. */
const GITHUB: Record<string, [credit: number, storage: number]> = { free: [12, 0.5], pro: [18, 1] };
async function github(): Promise<Reading> {
  const login = await githubAccount();
  const link = "https://github.com/settings/billing/usage";
  try {
    const { usageItems = [] } = JSON.parse(await gh(["api", `users/${login}/settings/billing/usage/summary`])) as { usageItems?: { product: string; unitType: string; grossQuantity: number; grossAmount: number; netAmount: number }[] };
    const plan = (await gh(["api", "user", "-q", ".plan.name"]).catch(() => "")).trim() || "free";
    const [credit] = GITHUB[plan] ?? [null];
    const minutes = usageItems.filter((i) => /actions/i.test(i.product) && /minute/i.test(i.unitType));
    const sum = (of: typeof usageItems, k: "grossQuantity" | "grossAmount" | "netAmount") => of.reduce((t, i) => t + i[k], 0);
    const billed = sum(usageItems, "netAmount");
    return {
      plan, link, note: "Refills on the 1st. Mac minutes use the credit about ten times as fast as Linux ones. Public repos are free.",
      items: [
        { name: "Actions credit", used: sum(minutes, "grossAmount"), limit: credit, unit: "$" },
        { name: "Actions minutes", used: sum(minutes, "grossQuantity"), limit: null, unit: "minutes" },
        ...(billed > 0 ? [{ name: "Billed on top", used: billed, limit: null, unit: "$" }] : []),
      ],
    };
  } catch (e) {
    if (!/scope|404|403/i.test((e as Error).message)) throw e;
    return { plan: null, items: [], link, allow: true, note: "GitHub shows this only with an extra permission, named \"user\", which also covers editing your profile. Launchpad only reads usage with it." };
  }
}

const SOURCES: { service: HostUsage["service"]; label: string; on: () => Promise<boolean>; read: () => Promise<Reading>; link: string }[] = [
  { service: "vercel", label: "Vercel", on: async () => vault.has("provider", KEYS.vercel), read: vercel, link: "https://vercel.com/dashboard/usage" },
  { service: "neon", label: "Neon", on: async () => vault.has("provider", KEYS.neon), read: neon, link: "https://console.neon.tech" },
  { service: "fly", label: "Fly.io", on: async () => vault.has("provider", KEYS.fly), read: flyio, link: "https://fly.io/dashboard" },
  { service: "github", label: "GitHub", on: async () => Boolean(await githubAccount()), read: github, link: "https://github.com/settings/billing/usage" },
];

let last: { at: number; hosts: HostUsage[] } | undefined;
let reading: Promise<HostUsage[]> | undefined;
export async function hostUsage(fresh = false): Promise<HostUsage[]> {
  if (!fresh && last && Date.now() - last.at < 10 * 60_000) return last.hosts;
  reading ??= Promise.all(SOURCES.map(async (s): Promise<HostUsage[]> => {
    if (!(await s.on())) return [];
    const base = { service: s.service, label: s.label };
    return [await s.read().then((r) => ({ ...base, ...r }), (e: Error) => ({ ...base, plan: null, items: [], link: s.link, note: `Couldn't read it: ${redact(e.message).split("\n")[0].slice(0, 200)}` }))];
  })).then((all) => (last = { at: Date.now(), hosts: all.flat() }).hosts).finally(() => (reading = undefined));
  return reading;
}
