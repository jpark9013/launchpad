import { ArrowLeft, Bell, Boxes, Image, KeyRound, Mail, MapPin, Megaphone, MessagesSquare, Plug, ClipboardPaste, Copy, Search, Users, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Setup, Service, SignIn, Endpoint, Rooms } from "../server/types.ts";
import { appShape } from "../server/creation.ts";
import { api, useAction, WEB, type Connections } from "./api.ts";
import { Dot, Err, Page, Section, SERVICE_ICONS } from "./bits.tsx";
import { EndpointPart } from "./Endpoint.tsx";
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
            {info.key && now.via === "key" && <button className="link min-h-9" aria-expanded={open} onClick={() => setOpen(!open)}>Replace key</button>}
            {id !== "github" && <button className="link min-h-9 disabled:opacity-50" disabled={busy} onClick={disconnect}>Disconnect</button>}
          </span>
        ) : (
          <span className="flex items-center gap-4 max-sm:pl-6.5">
            {id === "claude" && browser && <button className="link min-h-9" aria-expanded={open} onClick={() => setOpen(!open)}>Use a key</button>}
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
          <button className="btn" onClick={() => void navigator.clipboard.writeText(flow.code!).then(() => setCopied(true), () => {})}><Copy className="size-4" /> {copied ? "Copied" : "Copy"}</button>
        </span>
      )}
      {flow.url && <a href={flow.url} target="_blank" rel="noreferrer" className="link mt-1 inline-flex min-h-9 items-center">{WEB ? `Open the ${name} page` : "Page didn't open? Open it here"}</a>}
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

interface Server { name: string; on: boolean; url?: string; command?: string; args?: string[]; secrets: string[]; tools: { name: string; reads: boolean }[] }
/** An exact version: this runs outside the sandbox, so new code only arrives with a reviewed change here. */
const POPULAR: [string, string, string][] = [
  ["Context7", "current documentation for most libraries", "https://mcp.context7.com/mcp"],
  ["Playwright", "a browser, to look at pages and click through them", "npx -y @playwright/mcp@0.0.88 --headless --isolated"],
];

const matches = (s: Server, what: string) => what === s.url ||
  (what.startsWith("npx ") && s.command === "npx" && what === [s.command, ...(s.args ?? [])].join(" "));

/** MCP servers, shared by every model. */
function Mcp() {
  const [servers, setServers] = useState<Server[] | null>(null);
  const [text, setText] = useState("");
  const [key, setKey] = useState("");
  const { busy, error, act } = useAction();
  const call = (method: string, path = "", body?: unknown) => act(async () => setServers((await api<{ servers: Server[] }>(method, `/api/mcp${path}`, body)).servers));
  const add = (what: string, secret = "") => act(async () => (setServers((await api<{ servers: Server[] }>("POST", "/api/mcp", { text: what, ...(secret ? { key: secret } : {}) })).servers), setText(""), setKey("")));
  useEffect(() => void call("GET"), []);
  if (!servers) return error ? <Err>{error}</Err> : <p className="text-soft">Loading…</p>;
  const has = (what: string) => servers.some((s) => matches(s, what));
  return (
    <div className="space-y-4">
      {servers.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
          {servers.map((s) => (
            <li key={s.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <span className="min-w-0 flex-1 basis-56">
                <span className="flex items-center gap-2.5"><Dot state={s.on ? "ok" : "idle"} /><span className="truncate font-medium">{s.name}</span><span className="shrink-0 text-soft">{s.on ? `${s.tools.length} ${s.tools.length === 1 ? "tool" : "tools"}` : "off"}</span></span>
                <span className="ml-5 block truncate font-mono text-xs text-soft" title={s.tools.map((t) => t.name).join(", ")}>{s.url ?? [s.command, ...(s.args ?? [])].join(" ")}</span>
              </span>
              <button className="btn" disabled={busy} aria-label={`${s.on ? "Turn off" : "Turn on"} ${s.name}`} onClick={() => void call("PATCH", `/${s.name}`, { on: !s.on })}>{s.on ? "Turn off" : "Turn on"}</button>
              <button className="btn" disabled={busy} aria-label={`Remove ${s.name}`} onClick={() => confirm(`Remove ${s.name}? Any key you gave it is deleted from Launchpad.`) && void call("DELETE", `/${s.name}`)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {POPULAR.some(([, , what]) => !has(what)) && (
        <ul className="space-y-3">
          {POPULAR.filter(([, , what]) => !has(what)).map(([name, about, what]) => <li key={name} className="flex flex-wrap items-center gap-x-3 gap-y-1"><button className="btn" disabled={busy} onClick={() => void add(what)}>Add {name}</button><span className="text-soft">{about}</span></li>)}
        </ul>
      )}
      <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), void add(text, key))}>
        <label className="block font-medium">Add another
          <textarea className="field mt-1 resize-y font-mono text-[13px] font-normal" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Its address, the command that starts it, or the { "mcpServers": … } block from its instructions'} spellCheck={false} />
        </label>
        <div className="flex flex-wrap gap-2">
          {/^https?:/.test(text.trim()) && <input type="password" autoComplete="off" className="field flex-1 basis-60" aria-label="Key, if it needs one" placeholder="Key, if it needs one" value={key} onChange={(e) => setKey(e.target.value)} />}
          <button className="btn" disabled={busy || text.trim().length < 3}>{busy ? "Trying it…" : "Add"}</button>
        </div>
      </form>
      <Err>{error}</Err>
    </div>
  );
}

const AI = ["chatgpt", "claudeplan", "googleplan", "claude", "openai", "gemini"] as const;
export const hasModel = (c: Connections) => AI.some((s) => c[s].ok);

const APPS = [
  { id: "vercel", icon: SERVICE_ICONS.vercel, category: "Hosting", about: "Publish websites and web apps." },
  { id: "fly", icon: SERVICE_ICONS.fly, category: "Hosting", about: "Run bots, workers and scheduled jobs." },
  { id: "neon", icon: SERVICE_ICONS.neon, category: "Data", about: "Store accounts and app data in Postgres." },
  { id: "google", icon: KeyRound, category: "Authentication", about: "Let visitors sign in with Google." },
  { id: "discord", icon: MessagesSquare, category: "Authentication", about: "Let visitors sign in with Discord." },
  { id: "mail", icon: Mail, category: "Email", about: "Password resets, invitations and reminders, from your Gmail." },
  { id: "rooms", icon: Users, category: "Live", about: "Friends play or work together at the same moment." },
  { id: "files", icon: Image, category: "Built in", about: BUILT_IN.files.about },
  { id: "push", icon: Bell, category: "Built in", about: BUILT_IN.push.about },
  { id: "places", icon: MapPin, category: "Built in", about: BUILT_IN.places.about },
  { id: "discord-posts", icon: Megaphone, category: "Built in", about: BUILT_IN["discord-posts"].about },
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

type Entry = { name: string; href: string; ok?: boolean; category: string; about: string; icon: React.ComponentType<{ className?: string }> };
function catalog(c: Connections, data: ReturnType<typeof useAddons>["data"]): Entry[] {
  const apps = APPS.map(({ id, ...app }) => ({
    ...app, name: isPart(id) ? PARTS[id] : id === "rooms" ? "Live rooms" : isBuiltIn(id) ? BUILT_IN[id].name : SERVICES[id].name, href: "#/marketplace/" + id,
    ok: isPart(id) ? data && Boolean(data.endpoint?.[id].on) : id === "rooms" ? data && Boolean(data.rooms.on) : isBuiltIn(id) ? !BUILT_IN[id].needs || c.vercel.ok : c[id].ok,
  }));
  const installed = data?.servers ?? [];
  const matched = new Set<string>();
  const mcp = POPULAR.map(([name, about, what]) => {
    const s = installed.find((s) => matches(s, what));
    if (s) matched.add(s.name);
    return { name, about, ok: data && Boolean(s?.on && s.tools.length), category: "MCP", href: "#/marketplace/mcp", icon: Boxes };
  });
  const extra = installed.filter((s) => !matched.has(s.name)).map((s) => ({
    name: s.name, about: s.tools.length + " tools · " + s.tools.slice(0, 3).map((t) => t.name).join(", "),
    ok: s.on && s.tools.length > 0, category: "MCP", href: "#/marketplace/mcp", icon: Plug,
  }));
  return [...apps, ...mcp, ...extra];
}

function Status({ ok }: { ok?: boolean }) {
  return <span className={`inline-flex shrink-0 items-center gap-1.5 text-sm font-medium ${ok == null ? "text-soft" : ok ? "text-ok" : "text-bad"}`}>
    <Dot state={ok == null ? "idle" : ok ? "ok" : "bad"} />{ok == null ? "Unknown" : ok ? "Set up" : "Not set up"}
  </span>;
}

export function Marketplace({ c, reload, item }: { c: Connections; reload: () => void; item?: string }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const id = APPS.find((a) => a.id === item)?.id;
  return (
    <Page title="Marketplace" note="Connect services for your apps and tools for your AI.">
      {id || item === "mcp" ? (
        <div className="max-w-3xl">
          <a className="link mb-5 inline-flex min-h-9 items-center gap-2" href="#/marketplace"><ArrowLeft className="size-4" /> All integrations</a>
          {item === "mcp" ? (
            <Section title="MCP servers" note="These tools run outside the sandbox and can see what models send them. Only add servers you trust. Enabling a server makes its tools available across apps.">
              <Mcp />
            </Section>
          ) : id && isPart(id) ? <EndpointPart key={id} c={c} part={id} /> : id === "rooms" ? <RoomsPart c={c} /> : id && isBuiltIn(id) ? <BuiltInPart id={id} c={c} /> : id && (
            <Section key={id} title={SERVICES[id].name}>
              <div className="rounded-lg border border-line bg-panel"><ServiceRow id={id} c={c} reload={reload} /></div>
              {!c[id].ok && signsIn(id) && <details className="mt-3"><summary className="link">Use a key instead</summary><ServiceRow id={id} c={c} reload={reload} byKey /></details>}
            </Section>
          )}
          <a href="#/new" className="btn mt-5">Back to new app</a>
        </div>
      ) : <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="relative w-full sm:w-72"><Search className="absolute top-3 left-3 size-4 text-soft" /><input type="search" className="field pl-9" placeholder="Search integrations" aria-label="Search integrations" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          <div className="flex flex-wrap gap-1">{["All", "Apps", "MCP", "Connected"].map((s) => <button key={s} className="min-h-9 rounded-md px-3 text-soft aria-pressed:bg-panel aria-pressed:font-medium aria-pressed:text-ink" aria-pressed={filter === s} onClick={() => setFilter(s)}>{s}</button>)}</div>
        </div>
        <Directory c={c} search={search} filter={filter} />
        <a className="btn mt-5" href="#/marketplace/mcp"><Plug className="size-4" /> Manage MCP servers</a>
      </>}
    </Page>
  );
}

function Directory({ c, search, filter }: { c: Connections; search: string; filter: string }) {
  const { data, error } = useAddons();
  const entries = catalog(c, data).filter((x) =>
    (filter === "All" || (filter === "Connected" ? x.ok : (filter === "MCP") === (x.category === "MCP"))) &&
    [x.name, x.category, x.about].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  return <>
    <Err>{error}</Err>
    <ul className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {entries.map(({ name, category, href, ok, about, icon: Icon }, i) => (
        <li key={i}>
          <a href={href} className="flex h-full flex-col rounded-xl border border-line bg-panel p-4 hover:border-soft">
            <span className="mb-4 flex items-center justify-between"><span className="grid size-10 place-items-center rounded-lg bg-sunk"><Icon className="size-5" /></span><Status ok={ok} /></span>
            <span className="text-xs font-medium text-soft">{category}</span>
            <span className="mt-0.5 text-lg font-semibold break-words">{name}</span>
            <span className="mt-1 text-sm break-words text-soft">{about}</span>
          </a>
        </li>
      ))}
    </ul>
    {!entries.length && <p className="text-soft">{data ? "No matching integrations." : "Loading…"}</p>}
  </>;
}

/** A named MCP is useful even when it hasn't been added yet. Never install it from a prompt. */
function suggestedTools(entries: Entry[], prompt: string, web: boolean, backend: boolean, loaded: boolean) {
  const named = new Set<string>();
  for (const match of prompt.matchAll(/\b([\w-]+) MCP\b|\bMCP(?: server)? (?:for |named )([\w-]+)|\bMCP:\s*([\w-]+)/gi)) {
    const name = match[2] || match[3] || match[1];
    if (!/^(a|an|any|the|with|use|using|my|your|from|add|to|and|enable|custom|via|their|this|all|for|connect|through|support|our|optional|include|helper)$/i.test(name)) named.add(name);
  }
  const lower = prompt.toLowerCase();
  const suggestions = entries.filter((x) => x.category === "MCP" && (
    lower.includes(x.name.toLowerCase()) ||
    (x.name === "Playwright" && (web || /scrap|browser/i.test(prompt))) ||
    (x.name === "Context7" && (backend || /api|library|framework|sdk|three\.js/i.test(prompt)))
  ));
  if (loaded) for (const name of named) {
    if (!suggestions.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
      suggestions.push({ name, href: "#/marketplace/mcp", ok: false, category: "MCP", icon: Plug, about: "Add this server using its trusted URL or command." });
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
          {tools.length ? rows("Suggested MCP tools · optional", tools) : <a className="link mt-4 inline-block" href="#/marketplace/mcp">Browse optional MCP tools</a>}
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
