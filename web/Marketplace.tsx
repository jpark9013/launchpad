import { copy, paste } from "./native.ts";
import { ArrowLeft, ClipboardPaste, Copy, Plug, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Setup, Service, SignIn, Endpoint, Rooms } from "../server/types.ts";
import { appShape } from "../server/creation.ts";
import { api, useAction, WEB, type Connections } from "./api.ts";
import { Dot, Err, Section } from "./bits.tsx";
import { PLUGINS } from "../server/plugins.ts";
import { EndpointPart } from "./Endpoint.tsx";
import { PluginPart, pluginOf, Servers, type Server } from "./Plugins.tsx";
import { BUILT_IN, BuiltInPart, isBuiltIn, RoomsPart } from "./Rooms.tsx";

interface Info { name: string; about: string; key?: string; button?: string; forget?: string }
export const SERVICES: Record<Service, Info> = {
  chatgpt: { name: "ChatGPT plan", about: "Uses your ChatGPT plan. The Mac app downloads Codex on first use.", button: "Sign in with ChatGPT" },
  claudeplan: { name: "Claude plan", about: "Uses the limits of your Claude Pro or Max plan. No charge per use. Runs Anthropic's own Claude Code program (340 MB).", button: "Sign in to Claude" },
  googleplan: { name: "Google AI plan", about: "Uses Gemini within the limits of your Google account. No charge per use. Runs Google's own Antigravity program.", button: "Sign in to Google" },
  claude: { name: "Claude API", about: "Billed per use to your Claude Console account.", key: "https://platform.claude.com/settings/keys" },
  openai: { name: "OpenAI API", about: "Billed per use, separately from a ChatGPT plan. Needs a key.", key: "https://platform.openai.com/api-keys" },
  gemini: { name: "Gemini API", about: "Billed per use, separately from a Google AI plan. Needs a key.", key: "https://aistudio.google.com/apikey" },
  github: { name: "GitHub", about: "Keeps each app's code in a private repo." },
  vercel: { name: "Vercel", about: "Hosts the apps.", key: "https://vercel.com/account/settings/tokens" },
  fly: { name: "Fly.io", about: "Keeps bots, scrapers and other always-on programs running, for about $2 to $4 a month each. The free plan covers the first $5 once you add a card there.", key: "https://fly.io/tokens/create" },
  neon: { name: "Neon", about: "Gives each app that stores data its own Postgres database.", key: "https://console.neon.tech/app/settings/api-keys" },
};

/** Some sign-in tools end at an address on the computer they run on, which only works at home. */
const signsIn = (id: Service) => id !== "openai" && id !== "gemini" && !(WEB && (id === "neon" || id === "claude"));

export function ServiceRow({ id, c, reload, byKey }: { id: Service; c: Connections; reload: () => void; byKey?: boolean }) {
  const info = SERVICES[id];
  const now = c[id];
  const browser = !byKey && signsIn(id);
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
          {detail && <span className="mt-0.5 block break-words text-soft">{detail}</span>}
          {going && <Waiting flow={flow} name={info.name} />}
        </div>
        {going ? <button className="btn max-sm:ml-6.5" onClick={() => void stop()}>Cancel</button> : now.ok ? (
          <span className="flex items-center gap-4 max-sm:pl-6.5">
            {info.key && now.via === "key" && <button className="btn-link" aria-expanded={open} onClick={() => setOpen(!open)}>Replace key</button>}
            {id !== "github" && <button className="btn-link" disabled={busy} onClick={disconnect}>Disconnect</button>}
          </span>
        ) : (
          <span className="flex items-center gap-4 max-sm:pl-6.5">
            {id === "claude" && browser && <button className="btn-link" aria-expanded={open} onClick={() => setOpen(!open)}>Use a key</button>}
            {browser ? <button className="btn" disabled={busy} onClick={() => void signIn()}>{now.ready && flow.state !== "failed" ? "Use this account" : (info.button ?? `Sign in to ${info.name}`)}</button>
              : <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>Add key</button>}
          </span>
        )}
      </div>
      {open && info.key && <KeyForm id={id} name={info.name} url={info.key} done={() => (setOpen(false), setFlow({ state: "idle" }), reload())} />}
      <div className="mt-2 empty:hidden"><Err>{error || (flow.state === "failed" ? flow.error : "")}</Err></div>
    </div>
  );
}

export function Waiting({ flow, name }: { flow: SignIn; name: string }) {
  const [copied, setCopied] = useState(false);
  if (flow.state === "preparing") return <span className="mt-0.5 block text-soft">Getting ready. The first time can take a few minutes while its program downloads.</span>;
  return (
    <div role="status">
      <span className="mt-0.5 block text-soft">{WEB ? `Open the ${name} page below and finish signing in there.` : `Finish signing in on the ${name} page that opened in your browser.`}</span>
      {flow.code && (
        <span className="mt-2 flex flex-wrap items-center gap-3">
          <span>Enter this code:</span>
          <code className="rounded bg-sunk px-2 py-1 font-mono text-lg font-semibold tracking-wider select-all">{flow.code}</code>
          <button className="btn" onClick={() => void copy(flow.code!).then(() => setCopied(true), () => {})}><Copy className="size-4" /> {copied ? "Copied" : "Copy"}</button>
        </span>
      )}
      {flow.url && <a href={flow.url} target="_blank" rel="noreferrer" className="btn-link mt-1">{WEB ? `Open the ${name} page` : "Page didn't open? Open it here"}</a>}
    </div>
  );
}

function KeyForm({ id, name, url, done }: { id: Service; name: string; url: string; done: () => void }) {
  const [key, setKey] = useState("");
  const { busy, error, act } = useAction();
  const save = (value: string) => act(async () => (await api("PUT", `/api/connections/${id}`, { key: value.trim() }), setKey(""), done()));
  const useKey = () =>
    act(async () => {
      const text = (await paste().catch(() => Promise.reject(new Error("The browser didn't allow reading the clipboard. Paste into the box instead.")))).trim();
      if (text.length < 10 || text.length > 5000 || /\s/.test(text.replace(/^FlyV1 /, ""))) throw new Error("What you copied doesn't look like a key.");
      await api("PUT", `/api/connections/${id}`, { key: text });
      done();
    });
  return (
    <form className="@container mt-3 space-y-2" onSubmit={(e) => (e.preventDefault(), void save(key))}>
      <div className="actions">
        <a href={url} target="_blank" rel="noreferrer" className="btn">1. Create a key</a>
        <button type="button" className="btn" disabled={busy} onClick={() => void useKey()}><ClipboardPaste className="size-4" /> 2. Use the copied key</button>
      </div>
      <div className="flex gap-2">
        <input type="password" autoComplete="off" className="field min-w-0 flex-1" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Or paste the key here" aria-label={`${name} key`} />
        <button className="btn" disabled={busy || key.trim().length < 10}>{busy ? "Checking…" : "Save key"}</button>
      </div>
      <Err>{error}</Err>
    </form>
  );
}

const AI = ["chatgpt", "claudeplan", "googleplan", "claude", "openai", "gemini"] as const;
export const hasModel = (c: Connections) => AI.some((s) => c[s].ok);

const APPS = [
  { id: "vercel", category: "Hosting", about: "Publish websites and web apps." },
  { id: "fly", category: "Hosting", about: "Run bots, workers and scheduled jobs." },
  { id: "neon", category: "Data", about: "Store accounts and app data in Postgres." },
  { id: "google", category: "Authentication", about: "Let visitors sign in with Google." },
  { id: "discord", category: "Authentication", about: "Let visitors sign in with Discord." },
  { id: "mail", category: "Email", about: "Password resets, invitations and reminders, from your Gmail." },
  { id: "rooms", category: "Live", about: "Friends play or work together at the same moment." },
  { id: "files", category: "Built in", about: BUILT_IN.files.about },
  { id: "push", category: "Built in", about: BUILT_IN.push.about },
  { id: "places", category: "Built in", about: BUILT_IN.places.about },
  { id: "discord-posts", category: "Built in", about: BUILT_IN["discord-posts"].about },
] as const;

const PARTS = { google: "Google sign-in", discord: "Discord sign-in", mail: "Email" };
const isPart = (id: string): id is keyof typeof PARTS => Object.hasOwn(PARTS, id);

function useAddons() {
  const [data, setData] = useState<{ endpoint: Endpoint | null; rooms: Rooms; servers: Server[] }>();
  const { error, act } = useAction();
  useEffect(() => void act(async () => {
    const [g, r, m] = await Promise.all([api<{ endpoint: Endpoint | null }>("GET", "/api/endpoint"), api<{ rooms: Rooms }>("GET", "/api/rooms"), api<{ servers: Server[] }>("GET", "/api/mcp")]);
    setData({ ...g, ...r, ...m });
  }), []);
  return { data, error };
}

const HOME = "#/settings/marketplace";
type Entry = { name: string; href: string; ok?: boolean; category: string; about: string; /** The heading it's listed under. */ group: string };
function catalog(c: Connections, data: ReturnType<typeof useAddons>["data"]): Entry[] {
  const apps = APPS.map(({ id, ...app }) => ({
    ...app, name: isPart(id) ? PARTS[id] : id === "rooms" ? "Live rooms" : isBuiltIn(id) ? BUILT_IN[id].name : SERVICES[id].name, href: `${HOME}/${id}`, group: app.category === "Built in" ? "Built into your apps" : "For your apps",
    ok: isPart(id) ? data && Boolean(data.endpoint?.[id].on) : id === "rooms" ? data && Boolean(data.rooms.on) : isBuiltIn(id) ? !BUILT_IN[id].needs || c.vercel.ok : c[id].ok,
  }));
  const works = (s?: Server) => Boolean(s?.on && s.tools.length && s.login !== "again");
  const plugins = PLUGINS.map((p) => ({ name: p.name, about: p.about, category: "MCP", group: `Plugins for ${p.group.toLowerCase()}`, href: `${HOME}/mcp/${p.id}`, ok: data && works(data.servers.find((s) => s.name === p.id)) }));
  const own = (data?.servers ?? []).filter((s) => !pluginOf(s)).map((s) => ({
    name: s.name, about: s.tools.slice(0, 3).map((t) => t.name).join(", "), category: "MCP", group: "Added by you", href: `${HOME}/mcp`, ok: works(s),
  }));
  return [...apps, ...own, ...plugins];
}

function Status({ ok }: { ok?: boolean }) {
  return <span className={`inline-flex shrink-0 items-center gap-1.5 text-sm font-medium ${ok == null ? "text-soft" : ok ? "text-ok" : "text-bad"}`}>
    <Dot state={ok == null ? "idle" : ok ? "ok" : "bad"} />{ok == null ? "Unknown" : ok ? "Set up" : "Not set up"}
  </span>;
}

/** What apps and models can use besides what Launchpad brings. `item` is the one that's open, and `plugin` one of the tools for models. */
export function Marketplace({ c, reload, item, plugin }: { c: Connections; reload: () => void; item?: string; plugin?: string }) {
  const id = APPS.find((a) => a.id === item)?.id;
  const p = item === "mcp" ? PLUGINS.find((x) => x.id === plugin) : undefined;
  if (!id && item !== "mcp") return <Directory c={c} />;
  return (
    <div className="max-w-3xl">
      <a className="btn-link mb-5" href={HOME}><ArrowLeft className="size-4" /> Marketplace</a>
      <div>
        {p ? <PluginPart key={p.id} p={p} /> : item === "mcp" ? <Servers /> : id && isPart(id) ? <EndpointPart key={id} c={c} part={id} /> : id === "rooms" ? <RoomsPart c={c} /> : id && isBuiltIn(id) ? <BuiltInPart id={id} c={c} /> : id && (
          <Section key={id} title={SERVICES[id].name}>
            <div className="rounded-lg border border-line bg-panel"><ServiceRow id={id} c={c} reload={reload} /></div>
            {!c[id].ok && signsIn(id) && <details className="mt-3"><summary className="link">Use a key instead</summary><ServiceRow id={id} c={c} reload={reload} byKey /></details>}
          </Section>
        )}
      </div>
      <a href="#/new" className="btn mt-5">Back to new app</a>
    </div>
  );
}

const SHOWN = ["All", "For apps", "Plugins", "Connected"] as const;
function Directory({ c }: { c: Connections }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<(typeof SHOWN)[number]>("All");
  const { data, error } = useAddons();
  const entries = catalog(c, data).filter((x) =>
    (filter === "All" || (filter === "Connected" ? x.ok : (filter === "Plugins") === (x.category === "MCP"))) &&
    [x.name, x.category, x.group, x.about].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Section title="Marketplace" note="Services your apps run on, and plugins that give models more tools.">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="relative w-full sm:w-72"><Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-soft" /><input type="search" className="field pl-9" placeholder="Search" aria-label="Search the Marketplace" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        <div role="group" aria-label="Which ones" className="seg">{SHOWN.map((s) => <button key={s} aria-pressed={filter === s} onClick={() => setFilter(s)}>{s}</button>)}</div>
      </div>
      <Err>{error}</Err>
      {[...Map.groupBy(entries, (x) => x.group)].map(([group, list]) => (
        <section key={group} className="mt-7">
          <h3 className="mb-1 font-semibold">{group}</h3>
          <ul className="grid gap-x-8 sm:grid-cols-2 2xl:grid-cols-3">
            {list.map(({ name, href, ok, about }) => (
              <li key={href + name} className="border-t border-line">
                <a href={href} className="group flex h-full items-start gap-3 py-2.5">
                  <span className="min-w-0 flex-1"><span className="block font-medium break-words underline-offset-4 group-hover:underline">{name}</span><span className="block text-sm break-words text-soft">{about}</span></span>
                  {ok && group !== "Built into your apps" && <span className="flex items-center gap-1.5 text-sm font-medium text-ok"><Dot state="ok" />Connected</span>}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!entries.length && <p className="mt-5 text-soft">{data ? "Nothing here matches that." : "Loading…"}</p>}
      <p className="mt-7"><a className="btn" href={`${HOME}/mcp`}><Plug className="size-4" /> Add another MCP server</a></p>
    </Section>
  );
}

/** A named MCP is useful even when it hasn't been added yet. Never install it from a prompt. */
function suggestedTools(entries: Entry[], prompt: string, web: boolean, backend: boolean, loaded: boolean) {
  const named = new Set<string>();
  for (const match of prompt.matchAll(/\b([\w-]+) MCP\b|\bMCP(?: server)? (?:for |named )([\w-]+)|\bMCP:\s*([\w-]+)/gi)) {
    const name = match[2] || match[3] || match[1];
    if (!/^(a|an|any|the|with|use|using|my|your|from|add|to|and|enable|custom|via|their|this|all|for|connect|through|support|our|optional|include|helper)$/i.test(name)) named.add(name);
  }
  const suggestions = entries.filter((x) => x.category === "MCP" && (
    new RegExp(`\\b${x.name}\\b`, "i").test(prompt) ||
    (x.name === "Playwright" && (web || /scrap|browser/i.test(prompt))) ||
    (x.name === "Context7" && (backend || /api|library|framework|sdk|three\.js/i.test(prompt)))
  ));
  if (loaded) for (const name of named) {
    if (!suggestions.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
      suggestions.push({ name, href: `${HOME}/mcp`, ok: false, category: "MCP", group: "", about: "Add this server using its trusted URL or command." });
    }
  }
  return suggestions;
}

export function SetupReview({ prompt, setup, close, proceed, busy, error }: { prompt: string; setup: Setup; close: () => void; proceed: () => void; busy: boolean; error: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { data, error: offline } = useAddons();
  const [c, setC] = useState<Connections>();
  const [problem, setProblem] = useState("");
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    void api<Connections>("GET", "/api/connections").then(setC, (e) => setProblem(e.message));
    return () => dialog.close();
  }, []);
  const { kind, backend } = appShape(prompt, setup);
  const web = kind === "web";
  const entries = c ? catalog(c, data) : [];
  const services = entries.filter((x) => x.category === "Hosting" ? x.href.endsWith(web ? "/vercel" : "/fly") : backend && (x.category === "Data" || x.category === "Email" || (x.name === PARTS.google && !setup.passwordOnly)));
  const tools = suggestedTools(entries, prompt, web, backend, Boolean(data));
  const ai = c && hasModel(c);
  const rows = (title: string, items: Pick<Entry, "name" | "about" | "href" | "ok">[]) => (
    <section className="mt-3">
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {items.map((x, i) => <li key={i}><a className="flex items-center gap-3 px-3 py-2 hover:bg-sunk" href={x.href}>
          <span className="min-w-0 flex-1"><span className="block font-medium break-words">{x.name}</span><span className="block text-sm break-words text-soft">{x.about}</span></span>
          <Status ok={x.ok} />
        </a></li>)}
      </ul>
    </section>
  );
  return (
    <dialog ref={ref} aria-labelledby="review-title" onCancel={(e) => { e.preventDefault(); if (!busy) close(); }} className="m-auto overflow-hidden open:flex open:flex-col max-h-[90dvh] w-[min(34rem,94vw)] rounded-2xl bg-panel text-ink shadow-xl backdrop:bg-black/45">
      <div className="min-h-0 overflow-y-auto px-5 pt-4 pb-3">
        <div className="flex items-center justify-between"><h2 id="review-title" className="text-xl font-semibold">Review connections</h2><button className="tool" aria-label="Close" disabled={busy} onClick={close}><X className="size-5" /></button></div>
        <p className="text-soft">Based on your request. Open a row to set it up. Your draft is saved.</p>
        {!c && !problem && <p role="status" className="py-4">Checking connections…</p>}
        {c && <>
          {rows("Build and publish", [
            { name: "AI models", about: "Build the app", href: "#/settings/accounts", ok: ai },
            { name: "GitHub", about: SERVICES.github.about, href: "#/settings/accounts", ok: c.github.ok },
            ...services,
          ])}
          {!ai && <p className="mt-2 text-sm text-bad">Connect an AI model to start building.</p>}
          {setup.visitorAi && <p className="mt-2 text-sm text-soft">Visitors connect their own OpenRouter account inside the app.</p>}
          {tools.length ? rows("Plugins that fit, if you want them", tools) : <a className="link mt-4 inline-block" href={HOME}>Browse optional plugins</a>}
          {data && !setup.passwordOnly && backend && !data.endpoint?.google.on && <p className="mt-3 text-sm text-soft">Email and password work while Google sign-in is off.</p>}
          {ai && (!c.github.ok || services.some((x) => !x.ok && x.category !== "Authentication" && x.category !== "Email")) && <p className="mt-3 text-sm">You can build locally. Connect missing hosting, database or GitHub services before publishing.</p>}
        </>}
        <Err>{error || problem || offline}</Err>
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line bg-panel p-4">
        <button className="btn" disabled={busy} onClick={close}>Keep editing</button>
        <button className="btn-go" disabled={busy || !ai} onClick={proceed}>{busy ? "Starting…" : "Start build"}</button>
      </div>
    </dialog>
  );
}
