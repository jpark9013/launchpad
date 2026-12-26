import { ClipboardPaste, Copy } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Service, SignIn } from "../server/types.ts";
import { Appearance } from "./Appearance.tsx";
import { api, useAction, type Choice, type Connections } from "./api.ts";
import { Dot, Err, Section } from "./bits.tsx";
import { Mcp } from "./Mcp.tsx";
import { Updates } from "./Update.tsx";
import { Cloud } from "./Cloud.tsx";
import { Self } from "./Self.tsx";
import { ReviewChoice, type Prefs as Habits } from "./Reviews.tsx";

interface Info { name: string; about: string; key?: string; button?: string; forget?: string }
const SERVICES: Record<Service, Info> = {
  chatgpt: { name: "ChatGPT plan", about: "Uses the limits of the ChatGPT plan you already pay for. No charge per use.", button: "Sign in with ChatGPT" },
  claude: { name: "Claude", about: "Billed per use to your Claude Console account.", key: "https://platform.claude.com/settings/keys" },
  openai: { name: "OpenAI API", about: "Billed per use, separately from a ChatGPT plan. OpenAI has no sign-in for this, so it needs a key.", key: "https://platform.openai.com/api-keys" },
  gemini: { name: "Gemini", about: "Google doesn't let other apps sign in for this, so it needs a key.", key: "https://aistudio.google.com/apikey" },
  github: { name: "GitHub", about: "Keeps each app's code in a private repo." },
  vercel: { name: "Vercel", about: "Hosts the apps.", key: "https://vercel.com/account/settings/tokens" },
  fly: { name: "Fly.io", about: "Keeps bots, scrapers and other always-on programs running, for about $2 to $4 a month each. The free plan covers the first $5 once you add a card there.", key: "https://fly.io/tokens/create" },
  neon: { name: "Neon", about: "Gives each app that stores data its own Postgres database.", key: "https://console.neon.tech/app/settings/api-keys" },
};

export function SettingsPage({ connections: c, reload }: { connections: Connections; reload: () => void }) {
  const list = (ids: Service[]) => (
    <div className="divide-y divide-line rounded-lg border border-line bg-panel">
      {ids.map((id) => <ServiceRow key={id} id={id} c={c} reload={reload} />)}
    </div>
  );
  return (
    <div className="mx-auto max-w-3xl p-5 md:p-8">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Settings</h1>
      <SandboxWarning c={c} reload={reload} />
      <Appearance />
      <Section title="AI models" note="Connect at least one. With more than one, Launchpad picks per request and can switch if a provider is down.">{list(["chatgpt", "claude", "openai", "gemini"])}</Section>
      <Section title="Getting online" note="GitHub and Vercel take an app from this computer to a public address. The other two are only for apps that need them.">{list(["github", "vercel", "neon", "fly"])}</Section>
      <Always />
      <Cloud />
      <Section title="Tools for every AI" note="MCP servers give models more to work with, such as documentation, a browser or your issue tracker. Claude, OpenAI, Gemini and ChatGPT all get the same ones. They run outside the sandbox and see what a model sends them, so add only ones you trust. When you only ask a question, models can use just the tools marked as changing nothing.">
        <Mcp />
      </Section>
      <Prefs />
      <Self />
      <Updates />
    </div>
  );
}

const STYLE = `Frontends must not look machine-made:
- Take the palette, type and layout from the app's own subject. No purple or blue gradients, glass effects, glowing blobs or emoji as icons.
- No centered hero over three cards, no pill badge above the headline, no grid of identical rounded boxes. Open on the working tool itself.
- Plain, specific wording. No slogans, no "seamless", "powerful" or "unlock", no invented numbers or testimonials.
- Few type sizes with real contrast between them, generous and uneven spacing, one accent color used sparingly.
- Animation only where it explains a change.`;

/** What holds for every app: standing instructions, auto-debug and the reviewer. */
function Always() {
  const [p, setP] = useState<Habits | null>(null);
  const [text, setText] = useState("");
  const { busy, error, act } = useAction();
  useEffect(() => void api<Habits>("GET", "/api/prefs").then((r) => (setP(r), setText(r.instructions)), () => {}), []);
  if (!p) return null;
  const save = (patch: Partial<Habits>) => void act(async () => setP(await api<Habits>("PUT", "/api/prefs", patch)));
  return (
    <>
      <Section title="Instructions for every app" note="Every model follows these, in apps you have now and ones you make later. A request wins where the two conflict.">
        <form onSubmit={(e) => (e.preventDefault(), save({ instructions: text }))}>
          <textarea className="field resize-y" rows={Math.min(14, Math.max(4, text.split("\n").length + 1))} aria-label="Instructions for every app" value={text} onChange={(e) => setText(e.target.value)} placeholder="Use British spelling. Prefer plain CSS. Support dark mode." />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button className="btn" disabled={busy || text.trim() === p.instructions}>{text.trim() === p.instructions && text.trim() ? "Saved" : "Save"}</button>
            {!text.includes(STYLE) && <button type="button" className="btn" onClick={() => setText([text.trim(), STYLE].filter(Boolean).join("\n\n"))}>Add "no generic AI look"</button>}
          </div>
        </form>
      </Section>
      <Section title="Working by itself">
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1 size-4 accent-ink" checked={p.autoDebug} disabled={busy} onChange={(e) => save({ autoDebug: e.target.checked })} />
          <span><span className="font-medium">Debug automatically</span><span className="block max-w-prose text-soft">When a deploy fails, a live app goes down or a button in it doesn't work, find the cause, fix it and deploy again. After every deploy and every six hours, Launchpad goes through each live app in a hidden browser, which costs no tokens. A crashed program is restarted first, which costs nothing. Then a cheap model reads only the telling part of the log, and a stronger one steps in if that isn't enough. It stops after two tries.</span></span>
        </label>
        <div className="mt-5">
          <p className="font-medium">Have another model review every app</p>
          <p className="mb-2 max-w-prose text-soft">Set it per app under Reviewer on its page. This is for the ones you haven't set.</p>
          <ReviewChoice value={p.review} disabled={busy} onChange={(review) => save({ review })} />
        </div>
        <div className="mt-2"><Err>{error}</Err></div>
      </Section>
    </>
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

function ServiceRow({ id, c, reload }: { id: Service; c: Connections; reload: () => void }) {
  const info = SERVICES[id];
  const now = c[id];
  const browser = id !== "openai" && id !== "gemini";
  const [flow, setFlow] = useState<SignIn>({ state: "idle" });
  const [open, setOpen] = useState(false);
  const { busy, error, act } = useAction();
  const going = flow.state === "preparing" || flow.state === "waiting";

  const take = useCallback((s: SignIn) => (setFlow(s), s.state === "done" && reload()), [reload]);
  // Picks a sign-in back up if the page was left while it was going.
  useEffect(() => void (browser && api<SignIn>("GET", `/api/signin/${id}`).then((s) => s.state !== "done" && setFlow(s), () => {})), [id, browser]);
  useEffect(() => {
    if (!going) return;
    const t = setInterval(() => void api<SignIn>("GET", `/api/signin/${id}`).then(take, () => {}), 1200);
    return () => clearInterval(t);
  }, [going, id, take]);

  const signIn = () => act(async () => take(await api<SignIn>("POST", `/api/signin/${id}`)));
  const stop = () => act(async () => (await api("DELETE", `/api/signin/${id}`), setFlow({ state: "idle" })));
  const disconnect = () => confirm(`Stop using ${info.name} in Launchpad?`) && void act(async () => (await api("DELETE", `/api/connections/${id}`), setFlow({ state: "idle" }), reload()));

  const detail = going ? null
    : now.ok ? `Connected${now.account ? ` as ${now.account}` : now.via === "key" ? " with a key" : ""}`
    : browser && now.ready ? `This computer is already signed in to ${now.ready}.`
    : info.about;
  return (
    <div className="px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Dot state={now.ok ? "ok" : going ? "busy" : "idle"} />
        <div className="min-w-0 flex-1 basis-60">
          <span className="font-semibold">{info.name}</span>
          {detail && <span className="block text-soft">{detail}</span>}
          {going && <Waiting flow={flow} name={info.name} />}
        </div>
        {going ? <button className="btn" onClick={() => void stop()}>Cancel</button> : now.ok ? (
          <span className="flex items-center gap-4">
            {info.key && now.via === "key" && <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>Replace key</button>}
            {id !== "github" && <button className="link" disabled={busy} onClick={disconnect}>Disconnect</button>}
          </span>
        ) : (
          <span className="flex items-center gap-4">
            {browser && info.key && <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>Use a key</button>}
            {browser ? <button className="btn" disabled={busy} onClick={() => void signIn()}>{now.ready && flow.state !== "failed" ? "Use this account" : (info.button ?? `Sign in to ${info.name}`)}</button>
              : <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>Add key</button>}
          </span>
        )}
      </div>
      {open && info.key && <KeyForm id={id} name={info.name} url={info.key} done={() => (setOpen(false), setFlow({ state: "idle" }), reload())} />}
      <Err>{error || (flow.state === "failed" ? flow.error : "")}</Err>
    </div>
  );
}

export function Waiting({ flow, name }: { flow: SignIn; name: string }) {
  const [copied, setCopied] = useState(false);
  if (flow.state === "preparing") return <span className="block text-soft">Getting ready. The first time can take a minute while a sign-in tool downloads.</span>;
  return (
    <div role="status">
      <span className="block text-soft">Finish signing in on the {name} page that opened in your browser.</span>
      {flow.code && (
        <span className="mt-2 flex flex-wrap items-center gap-3">
          <span>Enter this code:</span>
          <code className="rounded bg-sunk px-2 py-1 font-mono text-lg font-semibold tracking-wider select-all">{flow.code}</code>
          <button className="btn" onClick={() => void navigator.clipboard.writeText(flow.code!).then(() => setCopied(true), () => {})}><Copy className="size-4" /> {copied ? "Copied" : "Copy"}</button>
        </span>
      )}
      {flow.url && <a href={flow.url} target="_blank" rel="noreferrer" className="link mt-2 inline-block">Page didn't open? Open it here</a>}
    </div>
  );
}

function KeyForm({ id, name, url, done }: { id: Service; name: string; url: string; done: () => void }) {
  const [key, setKey] = useState("");
  const { busy, error, act } = useAction();
  const save = (value: string) => act(async () => (await api("PUT", `/api/connections/${id}`, { key: value.trim() }), setKey(""), done()));
  const paste = () =>
    act(async () => {
      const text = (await navigator.clipboard.readText().catch(() => Promise.reject(new Error("The browser didn't allow reading the clipboard. Paste into the box instead.")))).trim();
      if (text.length < 10 || text.length > 5000 || /\s/.test(text.replace(/^FlyV1 /, ""))) throw new Error("What you copied doesn't look like a key.");
      await api("PUT", `/api/connections/${id}`, { key: text });
      done();
    });
  return (
    <form className="mt-3 space-y-2" onSubmit={(e) => (e.preventDefault(), void save(key))}>
      <div className="flex flex-wrap items-center gap-2">
        <a href={url} target="_blank" rel="noreferrer" className="btn">1. Create a key</a>
        <button type="button" className="btn" disabled={busy} onClick={() => void paste()}><ClipboardPaste className="size-4" /> 2. Use the copied key</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input type="password" autoComplete="off" className="field flex-1 basis-60" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Or paste the key here" aria-label={`${name} key`} />
        <button className="btn" disabled={busy || key.trim().length < 10}>{busy ? "Checking…" : "Save key"}</button>
      </div>
      <Err>{error}</Err>
    </form>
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
    api<NonNullable<typeof p>>("GET", "/api/prefs").then((r) => (setP(r), setCap(r.cap?.toString() ?? ""), setParent(r.parent)), () => {});
  }, []);
  if (!p) return null;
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
        <select value={p.maxAgents} onChange={(e) => void save({ maxAgents: Number(e.target.value) })} className="min-h-9 rounded-md border border-line bg-panel px-2">
          {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n === 1 ? "One agent, never a team" : `${n} agents`}</option>)}
        </select>
      </label>
      <form className="mt-4" onSubmit={(e) => (e.preventDefault(), void save({ cap: cap.trim() ? Number(cap) : null }))}>
        <label className="font-medium" htmlFor="cap">Most to spend on one run, in dollars</label>
        <div className="mt-1 flex max-w-xs gap-2"><input id="cap" className="field" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, ""))} placeholder="No limit" /><button className="btn">Save</button></div>
        <p className="mt-1 text-soft">A run stops when it gets there and keeps its work. Leave empty for no limit.</p>
      </form>
      <form className="mt-4" onSubmit={(e) => (e.preventDefault(), void save({ parent }))}>
        <label className="font-medium" htmlFor="parent">Folder for new apps</label>
        <div className="mt-1 flex max-w-xl flex-wrap gap-2">
          <input id="parent" className="field flex-1 basis-60 font-mono text-[13px]" value={parent} onChange={(e) => setParent(e.target.value)} />
          <button type="button" className="btn" onClick={() => void act(async () => { const { folder } = await api<{ folder: string | null }>("POST", "/api/pick-folder"); if (folder) await save({ parent: folder }); })}>Choose…</button>
          <button className="btn" disabled={!parent.trim() || parent === p.parent}>Save</button>
        </div>
      </form>
      <div className="mt-2"><Err>{error}</Err></div>
    </Section>
  );
}
