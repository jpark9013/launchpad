import { ChevronRight } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { Service } from "../server/types.ts";
import { Appearance } from "./Appearance.tsx";
import { api, useAction, WEB, type Choice, type Connections, type LiveRepo } from "./api.ts";
import { Devices } from "./Devices.tsx";
import { Limits } from "./Limits.tsx";
import { hasModel, Marketplace, ServiceRow, SERVICES } from "./Marketplace.tsx";
import { Err, Page, Section } from "./bits.tsx";
import { Library } from "./Library.tsx";
import { Updates } from "./Update.tsx";
import { LocalChecks } from "./LocalChecks.tsx";
import { Instructions } from "./Instructions.tsx";
import { Self } from "./Self.tsx";
import { ReviewChoice, Reviewers, type Prefs as Habits } from "./Reviews.tsx";

/** In the order they're needed: what to connect first, then how the work is done, then this window and program. */
const GROUPS: Record<string, Record<string, string>> = {
  Accounts: { accounts: "AI & GitHub", marketplace: "Marketplace", limits: "Usage and limits" },
  "How apps are built": { runs: "Run setup", instructions: "Instructions", automation: "Automation", checks: "Local checks", library: "Common library" },
  Launchpad: { appearance: "Appearance", ...(WEB ? { devices: "Sign-in and devices" } : { updates: "Updates" }), about: "Launchpad itself" },
};
/** Lists and cards take all the room there is. What's read or filled in keeps to a width that suits it. */
const WIDE = new Set(["accounts", "marketplace", "limits", "instructions", "automation", "library"]);

export function SettingsPage({ connections: c, reload, section, item = [], repos }: { connections: Connections; reload: () => void; section?: string; /** What's open within that page. */ item?: string[]; repos: LiveRepo[] }) {
  const page = section && Object.values(GROUPS).some((g) => Object.hasOwn(g, section)) ? section : "accounts";
  const list = (ids: Service[]) => (
    <div className="divide-y divide-line rounded-lg border border-line bg-panel">
      {ids.map((id) => <ServiceRow key={id} id={id} c={c} reload={reload} />)}
    </div>
  );
  const metered: Service[] = ["claude", "openai", "gemini"];
  const using = metered.filter((id) => c[id].ok).map((id) => SERVICES[id].name);
  return (
    <Page title="Settings">
      <div className="xl:grid xl:grid-cols-[11rem_minmax(0,1fr)] xl:gap-9">
        <select aria-label="Settings page" className="field mb-6 xl:hidden" value={page} onChange={(e) => { location.hash = "#/settings/" + e.target.value; }}>
          {Object.entries(GROUPS).map(([group, pages]) => <optgroup key={group} label={group}>{Object.entries(pages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</optgroup>)}
        </select>
        <nav aria-label="Settings pages" className="hidden space-y-5 self-start xl:sticky xl:top-8 xl:block">
          {Object.entries(GROUPS).map(([group, pages]) => (
            <div key={group}>
              <p className="mb-1 px-3 text-sm text-soft">{group}</p>
              {Object.entries(pages).map(([id, label]) => (
                <a key={id} href={`#/settings/${id}`} aria-current={page === id ? "page" : undefined} className="flex min-h-9 items-center rounded-md px-3 whitespace-nowrap hover:bg-sunk aria-[current=page]:bg-panel aria-[current=page]:font-semibold">{label}</a>
              ))}
            </div>
          ))}
        </nav>
        <div className={`min-w-0 ${WIDE.has(page) ? "" : "max-w-3xl"}`} key={page}>
          {page === "accounts" && <>
            <SandboxWarning c={c} reload={reload} />
            <div className="sides">
              <Section title="AI models" note={hasModel(c) ? "Launchpad can switch between connected models when one reaches its limit." : "Connect your own AI to begin. Choose a plan or add an API key."}>
                {list(WEB ? ["chatgpt"] : ["chatgpt", "claudeplan", "googleplan"])}
                <Fold title="Pay per use instead" note={using.length ? `In use: ${using.join(", ")}` : "API accounts and keys"} open={WEB}>{list(metered)}</Fold>
              </Section>
              <Section title="Source control" note="Where the code of your apps is kept.">
                {list(["github"])}
                <p className="mt-4 text-soft">Hosting, databases, sign-in, email and plugins are in the <a className="link text-ink" href="#/settings/marketplace">Marketplace</a>.</p>
              </Section>
            </div>
          </>}
          {page === "marketplace" && <Marketplace c={c} reload={reload} item={item[0]} plugin={item[1]} />}
          {page === "limits" && <Limits />}
          {page === "appearance" && <Appearance />}
          {page === "devices" && WEB && <Devices />}
          {page === "instructions" && <Always instructions />}
          {page === "automation" && <div className="sides"><Always /><Section title="Reviewers" note="Models that look over your apps by themselves, on the schedule you set."><Reviewers repos={repos} /></Section></div>}
          {page === "library" && <Library />}
          {page === "checks" && <LocalChecks key={c.github.account} />}
          {page === "runs" && <Prefs />}
          {page === "about" && <Self />}
          {page === "updates" && !WEB && <Updates />}
        </div>
      </div>
    </Page>
  );
}

/** The older ways to connect, out of the way of the ones most people want. */
function Fold({ title, note, open, children }: { title: string; note: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="group mt-3" open={open}>
      <summary className="flex min-h-10 cursor-pointer list-none flex-wrap items-center gap-x-2 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 text-soft group-open:rotate-90" /><span className="font-medium">{title}</span><span className="text-soft">{note}</span>
      </summary>
      <div className="mt-1">{children}</div>
    </details>
  );
}

/** What holds for every app: standing instructions, auto-debug and the reviewer. */
function Always({ instructions }: { instructions?: boolean }) {
  const [p, setP] = useState<Habits | null>(null);
  const { busy, error, act } = useAction();
  useEffect(() => void act(async () => setP(await api<Habits>("GET", "/api/prefs"))), []);
  const wait = <p className="text-soft">{error || "Loading…"}</p>;
  const save = (patch: Partial<Habits>) => void act(async () => setP(await api<Habits>("PUT", "/api/prefs", patch)));
  if (instructions) return (
    <Section title="Instructions for every app" note="Turn rules on or off, or open one to edit it. Your request takes priority.">
      {p ? <Instructions presets value={p.instructions} save={(instructions) => api("PUT", "/api/prefs", { instructions })} /> : wait}
    </Section>
  );
  return (
      <Section title="Working by itself">
        {p ? <>
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1 size-4 accent-ink" checked={p.autoDebug} disabled={busy} onChange={(e) => save({ autoDebug: e.target.checked })} />
          <span><span className="font-medium">Debug automatically</span><span className="mt-0.5 block max-w-prose text-soft">When a deploy fails, a live app goes down or a button in it doesn't work, find the cause, fix it and deploy again. After every deploy and every six hours, Launchpad goes through each live app in a hidden browser, which costs no tokens. A crashed program is restarted first, which costs nothing. Then a cheap model reads only the telling part of the log, and a stronger one steps in if that isn't enough. It stops after two tries.</span></span>
        </label>
        <div className="mt-5">
          <p className="font-medium">Have another model review every app</p>
          <p className="mt-0.5 mb-3 max-w-prose text-soft">Set it per app under Reviewer on its page. This is for the ones you haven't set.</p>
          <ReviewChoice value={p.review} disabled={busy} onChange={(review) => save({ review })} />
        </div>
        <div className="mt-2 empty:hidden"><Err>{error}</Err></div>
        </> : wait}
      </Section>
  );
}

export function SandboxWarning({ c, reload }: { c: Connections; reload: () => void }) {
  const { busy, error, act } = useAction();
  if (!c.sandbox) return null;
  return (
    <div role="alert" className="mb-6 space-y-3 rounded-md border border-bad bg-panel px-4 py-3">
      <p className="max-w-prose"><strong className="font-semibold">Launchpad can't build on this computer yet.</strong> {c.sandbox}</p>
      {c.sandboxFixable && <button className="btn" disabled={busy} onClick={() => void act(async () => (await api("POST", "/api/sandbox"), reload()))}>{busy ? "Waiting for your approval…" : "Set it up"}</button>}
      <Err>{error}</Err>
    </div>
  );
}

const CHOICES: [Choice, string, string][] = [
  ["auto", "Auto", "Reads what you're after from each request, then picks one of the four below."],
  ["balanced", "Balanced", "Counts a follow-up prompt as worth about $2 of your time."],
  ["quality", "Best result", "Pays more to avoid a second try."],
  ["cheap", "Lowest cost", "Accepts more retries to spend less."],
  ["fast", "Fastest", "Counts every minute of waiting heavily."],
];

function Prefs() {
  const [p, setP] = useState<{ priority: Choice; cap: number | null; maxAgents: number; parent: string } | null>(null);
  const [cap, setCap] = useState("");
  const [parent, setParent] = useState("");
  const { error, act } = useAction();
  useEffect(() => {
    void act(async () => {
      const r = await api<NonNullable<typeof p>>("GET", "/api/prefs");
      (setP(r), setCap(r.cap?.toString() ?? ""), setParent(r.parent));
    });
  }, []);
  if (!p) return <Section title="How each run is set up"><p className="text-soft">{error || "Loading…"}</p></Section>;
  const save = (patch: Partial<typeof p>) =>
    act(async () => {
      const now = await api<typeof p>("PUT", "/api/prefs", patch);
      setP(now);
      setParent(now.parent);
    });
  return (
    <Section title="How each run is set up" note="For each request Launchpad estimates the odds of finishing in one go, the price and the time for every model, thinking level and team size, then takes the lowest total cost to finish. Results on your repos adjust the odds over time.">
      <fieldset className="space-y-1">
        <legend className="sr-only">Default priority</legend>
        {CHOICES.map(([v, l, d]) => (
          <label key={v} className="flex min-h-10 items-start gap-3 py-1">
            <input type="radio" name="priority" className="mt-1.5 size-4 accent-ink" checked={p.priority === v} onChange={() => void save({ priority: v })} />
            <span><span className="font-medium">{l}</span> <span className="text-soft">{d}</span></span>
          </label>
        ))}
      </fieldset>
      <label className="mt-4 flex flex-wrap items-center gap-3">
        <span className="font-medium">Largest team</span>
        <select value={p.maxAgents} onChange={(e) => void save({ maxAgents: Number(e.target.value) })} className="pick">
          {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n === 1 ? "One agent, never a team" : `${n} agents`}</option>)}
        </select>
      </label>
      <form className="mt-4" onSubmit={(e) => (e.preventDefault(), void save({ cap: cap.trim() ? Number(cap) : null }))}>
        <label className="font-medium" htmlFor="cap">Most to spend on one run, in dollars</label>
        <div className="mt-1 flex max-w-xs gap-2"><input id="cap" className="field" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, ""))} placeholder="No limit" /><button className="btn" disabled={cap.trim() === (p.cap?.toString() ?? "")}>Save</button></div>
        <p className="mt-1 text-soft">A run stops when it gets there and keeps its work. Leave empty for no limit.</p>
      </form>
      {!WEB && <form className="mt-4" onSubmit={(e) => (e.preventDefault(), void save({ parent }))}>
        <label className="font-medium" htmlFor="parent">Folder for new apps</label>
        <div className="mt-1 flex max-w-xl flex-wrap gap-2">
          <input id="parent" className="field flex-1 basis-60 max-sm:basis-full font-mono text-[13px]" value={parent} onChange={(e) => setParent(e.target.value)} />
          <button type="button" className="btn max-sm:flex-1" onClick={() => void act(async () => { const { folder } = await api<{ folder: string | null }>("POST", "/api/pick-folder"); if (folder) await save({ parent: folder }); })}>Choose…</button>
          <button className="btn max-sm:flex-1" disabled={!parent.trim() || parent === p.parent}>Save</button>
        </div>
      </form>}
      <div className="mt-2 empty:hidden"><Err>{error}</Err></div>
    </Section>
  );
}
