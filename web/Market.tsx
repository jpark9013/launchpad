import { ArrowLeft, Check, ChevronRight, Plug, Search } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { shelf as Shelved } from "../server/market.ts";
import type { Plugin } from "../server/plugins.ts";
import { api, host, useAction, WEB } from "./api.ts";
import { Err } from "./bits.tsx";
import { PluginPart, Signing, useCalls } from "./Plugins.tsx";

export type Shelf = ReturnType<typeof Shelved>;
type SkillPlugin = Shelf["plugins"][number];
export const HOME = "#/settings/marketplace";

/** The shelf only changes with an update, so it's fetched once for as long as the window is open. */
let fetched: Promise<Shelf> | undefined;
export function useShelf() {
  const [shelf, setShelf] = useState<Shelf>();
  const [error, setError] = useState("");
  useEffect(() => {
    let here = true;
    fetched ??= api<Shelf>("GET", "/api/market");
    fetched.then((s) => here && setShelf(s), (e) => ((fetched = undefined), here && setError(e.message)));
    return () => { here = false; };
  }, []);
  return { shelf, error };
}

/** What Launchpad itself sets up for apps, shown among the plugins. */
export interface AppService { id: string; name: string; about: string; href: string; ok?: boolean; icon?: string; mark?: ReactNode }

/** A picture, or the first letter while there's none. It takes the same room either way. */
export function Icon({ src, name, mark, big }: { src?: string | null; name: string; mark?: ReactNode; big?: boolean }) {
  const [gone, setGone] = useState(false);
  const size = big ? "size-16 rounded-xl text-2xl" : "size-11 rounded-lg text-lg";
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center overflow-hidden border border-line font-semibold ${size} ${src && !gone ? "bg-white" : "bg-sunk text-soft"}`}>
      {src && !gone ? <img src={src} alt="" width={big ? 48 : 32} height={big ? 48 : 32} loading="lazy" decoding="async" className={`${big ? "size-12" : "size-8"} rounded object-contain`} onError={() => setGone(true)} /> : mark ?? name.replace(/[^\p{L}\p{N}]/gu, "").charAt(0).toUpperCase()}
    </span>
  );
}

interface Row { key: string; kind: "plugins" | "mcps"; name: string; about: string; by?: string; cat: string; icon?: string | null; mark?: ReactNode; href: string; /** What's searched besides the name. */ words: string; state: "none" | "added" | "off" | "again" | "waiting" | "old"; /** Done right here. Without it the button opens the page. */ act?: () => Promise<void>; verb: string }

const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
/** How well something fits what was typed: its name first, then the start of a word, then anywhere. Zero when a word is missing. */
function fit(r: Row, wanted: string[]) {
  const name = plain(r.name);
  let score = 0;
  for (const w of wanted) {
    const at = name === w ? 12 : name.startsWith(w) ? 9 : name.includes(` ${w}`) ? 7 : ` ${r.words}`.includes(` ${w}`) ? 3 : name.includes(w) ? 2 : w.length > 3 && r.words.includes(w) ? 1 : 0;
    if (!at) return 0;
    score += at;
  }
  return score;
}

const KINDS = { plugins: "Plugins", mcps: "MCPs", added: "Installed" } as const;
type Tab = keyof typeof KINDS;
/** Where somebody was, for when they come back from an entry. */
const view: { tab: Tab; q: string; cat: string; shown: number } = { tab: "plugins", q: "", cat: "", shown: 0 };
const SOME = 6, PAGE = 60;

export function Store({ apps, offline }: { apps: AppService[]; offline: string }) {
  const { shelf, error } = useShelf();
  const { data, error: lost, reload, call, error: failed } = useCalls();
  const [, again] = useState(0);
  const set = (patch: Partial<typeof view>) => (Object.assign(view, { shown: PAGE }, patch), again((n) => n + 1));
  const [working, setWorking] = useState("");
  const { tab, q, cat } = view;

  const connected = new Map(data?.servers.map((s) => [s.name, s]));
  const added = new Map(data?.plugins.map((p) => [p.id, p]));
  const fromPlugin = (p: SkillPlugin): Row => {
    const a = added.get(p.id);
    return {
      key: `plugin ${p.id}`, kind: "plugins", name: p.name, about: p.about, by: p.by, cat: p.cat, icon: p.icon, href: `${HOME}/plugin/${p.id}`, words: plain(`${p.about} ${p.by} ${p.cat} ${p.skills.join(" ")}`),
      state: !a ? "none" : a.old ? "old" : a.on ? "added" : "off", verb: "Install", act: () => call("POST", `/api/market/${p.id}`),
    };
  };
  const fromServer = (p: Plugin): Row => {
    const s = connected.get(p.id), login = data?.logins[p.id];
    // One that has to be told something first, or warns about something, opens its page instead.
    const straight = !p.from && !p.note && (p.how === "open" || (p.how === "login" && !WEB));
    return {
      key: `mcp ${p.id}`, kind: "mcps", name: p.name, about: p.about, by: p.by, cat: p.cat, icon: p.icon, href: p.from ? `${HOME}/find/${encodeURIComponent(p.from)}` : `${HOME}/mcp/${p.id}`, words: plain(`${p.about} ${p.by ?? ""} ${p.cat}`),
      state: login && !login.error ? "waiting" : !s ? "none" : s.login === "again" ? "again" : s.on ? "added" : "off", verb: "Connect", ...(straight ? { act: () => call("POST", `/api/plugins/${p.id}`, {}) } : {}),
    };
  };
  const fromApp = (a: AppService): Row => ({ key: `app ${a.id}`, kind: "plugins", name: a.name, about: a.about, by: "Launchpad", cat: FOR_APPS, icon: a.icon, mark: a.mark, href: a.href, words: plain(`${a.about} app apps hosting`), state: a.ok ? "added" : "none", verb: "Set up" });

  const first = { plugins: new Map(shelf?.first.plugins.map((id, i) => [`plugin ${id}`, i])), mcps: new Map(shelf?.first.mcps.map((id, i) => [`mcp ${id}`, i])) };
  const placed = (r: Row) => first[r.kind].get(r.key) ?? 999;
  const rows = {
    plugins: [...apps.map(fromApp), ...(shelf?.plugins.map(fromPlugin) ?? [])],
    mcps: shelf?.mcps.map(fromServer) ?? [],
  };
  const known = new Set(shelf?.mcps.map((p) => p.id));
  const own = (data?.servers ?? []).filter((s) => !known.has(s.name)).map((s): Row => ({
    key: `own ${s.name}`, kind: "mcps", name: s.title ?? s.name, about: s.tools.slice(0, 4).map((t) => t.name).join(", "), by: "added by you", cat: "", icon: s.icon, href: `${HOME}/mcp`, words: plain(s.tools.map((t) => t.name).join(" ")), state: s.login === "again" ? "again" : s.on ? "added" : "off", verb: "Connect",
  }));
  const pool = { ...rows, added: [...own, ...rows.mcps, ...rows.plugins].filter((r) => r.state !== "none") };
  const wanted = plain(q).split(" ").filter(Boolean);
  const matching = (list: Row[]) => (!wanted.length ? list : list.map((r) => ({ r, n: fit(r, wanted) })).filter((x) => x.n).sort((a, b) => b.n - a.n || placed(a.r) - placed(b.r)).map((x) => x.r));
  const found = { plugins: matching(pool.plugins), mcps: matching(pool.mcps), added: matching(pool.added) };
  const list = found[tab].filter((r) => !cat || r.cat === cat);
  const cats = [...new Set(pool[tab].map((r) => r.cat).filter(Boolean))].sort((a, b) => Number(b === FOR_APPS) - Number(a === FOR_APPS) || a.localeCompare(b));
  const more = useRegistry(tab === "mcps" && !cat ? q : "");

  const press = (r: Row) => r.act && (setWorking(r.key), void r.act().finally(() => setWorking("")));
  const items = (of: Row[]) => <ul className="shelf">{of.map((r) => <Item key={r.key} r={r} busy={working === r.key} held={Boolean(working)} press={press} />)}</ul>;
  const heading = (title: string, count: number, all?: () => void) => (
    <div className="mb-1 flex items-baseline justify-between gap-4">
      <h3 className="text-base font-semibold">{title}</h3>
      {all && <button className="btn-link shrink-0 text-sm" aria-label={`See all ${count} in ${title}`} onClick={all}>See all {count}</button>}
    </div>
  );
  const browsing = !wanted.length && !cat && tab !== "added";
  const waiting = Object.entries(data?.logins ?? {});

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <h2 className="text-2xl font-semibold tracking-tight">Marketplace</h2>
        <div role="group" aria-label="What to look at" className="seg">{(Object.keys(KINDS) as Tab[]).map((k) => (
          <button key={k} aria-pressed={tab === k} onClick={() => set({ tab: k, cat: "" })}>{KINDS[k]} <span className="text-sm font-normal text-soft tabular-nums">{shelf ? found[k].length : ""}</span></button>
        ))}</div>
      </div>
      <p className="mt-1 max-w-prose text-soft">{tab === "mcps" ? "Live tools: models read and do things in the programs and accounts you connect." : tab === "plugins" ? "Know-how: each one teaches models to work well with a program, a service or a kind of job." : "What every app you build can use."}</p>
      <label className="relative mt-5 block max-w-3xl">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-soft" />
        <input type="search" className="field min-h-12 pl-11 text-base" placeholder={tab === "mcps" ? "Search these and the official MCP registry" : "Search by program, service or job"} aria-label="Search the Marketplace" value={q} onChange={(e) => set({ q: e.target.value })} />
      </label>
      <nav aria-label="Categories" className="tabs mt-3 flex gap-4">{["", ...cats].map((c) => (
        <button key={c || "all"} className="tab aria-[current=true]:border-ink aria-[current=true]:text-ink" aria-current={cat === c} onClick={() => set({ cat: c })}>{c || "All"}</button>
      ))}</nav>
      <div className="mt-3 space-y-2 empty:hidden">
        <Err>{failed || error || lost || offline}</Err>
        {waiting.map(([name, login]) => <Signing key={name} name={name} title={shelf?.mcps.find((p) => p.id === name)?.name ?? name} login={login} busy={Boolean(working)} call={call} />)}
      </div>

      <div className="mt-5 min-h-[60vh]">
        {!shelf ? !error && <p className="text-soft">Loading…</p> : browsing ? <>
          <section>{heading("Good ones to start with", 0)}{items(pool[tab].filter((r) => placed(r) < 12).sort((a, b) => placed(a) - placed(b)))}</section>
          {cats.map((c) => {
            const all = pool[tab].filter((r) => r.cat === c).sort((a, b) => placed(a) - placed(b));
            const fresh = all.filter((r) => placed(r) >= 12);
            return <section key={c} className="mt-9">{heading(c, all.length, all.length > SOME ? () => (set({ cat: c }), scrollTo({ top: 0 })) : undefined)}{items((c === FOR_APPS ? all : fresh.length ? fresh : all).slice(0, c === FOR_APPS ? undefined : SOME))}</section>;
          })}
        </> : <>
          {items(wanted.length ? list.slice(0, view.shown || PAGE) : list.toSorted((a, b) => placed(a) - placed(b)).slice(0, view.shown || PAGE))}
          {list.length > (view.shown || PAGE) && <button className="btn mt-4" onClick={() => set({ shown: (view.shown || PAGE) + PAGE })}>Show more</button>}
          {!list.length && <p className="py-3 text-soft">{tab === "added" ? wanted.length ? "Nothing you've added fits that." : "Nothing yet. What you install or connect is listed here." : `Nothing on the shelf fits${cat ? ` under ${cat}` : ""}.`}</p>}
          {wanted.length > 0 && tab !== "added" && found[tab === "mcps" ? "plugins" : "mcps"].length > 0 && (
            <button className="btn-link mt-2" onClick={() => set({ tab: tab === "mcps" ? "plugins" : "mcps", cat: "" })}>{found[tab === "mcps" ? "plugins" : "mcps"].length} {tab === "mcps" ? "plugins" : "MCPs"} fit too <ChevronRight className="size-4" /></button>
          )}
        </>}
        {more && (
          <section className="mt-9" aria-busy={more.busy}>
            <h3 className="text-base font-semibold">From the official MCP registry</h3>
            <p className="mb-1 max-w-prose text-soft">Anyone can publish there, and nobody at Launchpad has looked at these. Check who one is from before you connect it.</p>
            {more.found.length ? items(more.found.map(fromServer)) : <p className="py-3 text-soft">{more.busy ? "Searching…" : more.error ? "" : "Nothing else there fits."}</p>}
            <Err>{more.error}</Err>
          </section>
        )}
      </div>
      <p className="mt-8 flex flex-wrap gap-2 border-t border-line pt-5"><a className="btn" href={`${HOME}/mcp`}><Plug className="size-4" /> Add an MCP server by address or command</a>{data === null && lost && <button className="btn" onClick={() => void reload()}>Try again</button>}</p>
    </div>
  );
}
const FOR_APPS = "For your apps";

/** Searches the registry once somebody has stopped typing. */
function useRegistry(q: string) {
  const words = q.trim();
  const [state, setState] = useState<{ q: string; busy: boolean; found: Plugin[]; error: string }>({ q: "", busy: false, found: [], error: "" });
  useEffect(() => {
    if (words.length < 2) return;
    let here = true;
    setState((s) => ({ ...s, q: words, busy: true, error: "" }));
    const t = setTimeout(() => api<{ found: Plugin[] }>("GET", `/api/market/search?q=${encodeURIComponent(words.slice(0, 80))}`).then(
      ({ found }) => here && setState({ q: words, busy: false, found, error: "" }),
      (e) => here && setState({ q: words, busy: false, found: [], error: e.message }),
    ), 350);
    return () => { here = false; clearTimeout(t); };
  }, [words]);
  return words.length < 2 ? null : state;
}

const SAID = { added: "Installed", off: "Off", again: "Sign in again", waiting: "Waiting for you", old: "Update", none: "" };
function Item({ r, busy, held, press }: { r: Row; busy: boolean; held: boolean; press: (r: Row) => void }) {
  const ready = r.state === "none" || r.state === "old";
  const connected = r.state === "added" && r.verb !== "Install" ? r.verb === "Connect" ? "Connected" : "Set up" : SAID[r.state];
  return (
    <li className="relative flex items-start gap-3.5 rounded-lg py-3 hover:bg-sunk sm:px-3 sm:-mx-3">
      <Icon src={r.icon} name={r.name} mark={r.mark} />
      <div className="min-w-0 flex-1">
        {/* The link covers the row. The button lies on top of it. */}
        <a href={r.href} className="block truncate font-semibold after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ink">{r.name}</a>
        <p className="line-clamp-2 text-sm leading-snug">{r.about}</p>
        {r.by && <p className="truncate text-sm text-soft">{r.by}</p>}
      </div>
      {ready ? r.act ? <button className="btn relative min-h-9 px-3 text-sm" disabled={held} aria-label={`${r.state === "old" ? "Update" : r.verb} ${r.name}`} onClick={() => press(r)}>{busy ? "Working…" : r.state === "old" ? "Update" : r.verb}</button>
        : <span aria-hidden="true" className="btn min-h-9 px-3 text-sm">{r.verb}</span>
        : <span className={`inline-flex min-h-9 shrink-0 items-center gap-1 text-sm font-medium ${r.state === "added" ? "text-ok" : r.state === "again" ? "text-bad" : "text-soft"}`}>{r.state === "added" && <Check className="size-4" />}{connected}</span>}
    </li>
  );
}

/* ---------- One of them ---------- */

const Back = () => <a className="btn-link mb-4" href={HOME}><ArrowLeft className="size-4" /> Marketplace</a>;
export function Head({ name, about, by, icon, children }: { name: string; about: string; by?: string; icon?: string | null; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start gap-x-5 gap-y-4">
      <Icon big src={icon} name={name} />
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="text-2xl font-semibold tracking-tight break-words">{name}</h2>
        {by && <p className="text-soft">{by}</p>}
        <p className="mt-2 max-w-prose break-words">{about}</p>
        {children && <div className="mt-4">{children}</div>}
      </div>
    </header>
  );
}

/** A plugin: what's inside, and the servers it goes with. */
function SkillsPart({ p, shelf }: { p: SkillPlugin; shelf: Shelf }) {
  const { data, error, busy, call } = useCalls();
  const a = data?.plugins.find((x) => x.id === p.id);
  const goes = (p.with ?? []).flatMap((id) => shelf.mcps.find((m) => m.id === id) ?? []);
  const to = `/api/market/${p.id}`;
  return (
    <div className="max-w-3xl">
      <Head name={p.name} about={p.about} by={p.by} icon={p.icon}>
        {!data ? !error && <p className="flex min-h-(--tall) items-center text-soft">Loading…</p> : !a ? <button className="btn-go" disabled={busy} onClick={() => void call("POST", to)}>{busy ? "Installing…" : "Install"}</button> : (
          <p className="flex flex-wrap items-center gap-2">
            {a.old && <button className="btn-go" disabled={busy} onClick={() => void call("POST", to)}>{busy ? "Updating…" : "Update"}</button>}
            <button className="btn" disabled={busy} onClick={() => void call("PATCH", to, { on: !a.on })}>{a.on ? "Turn off" : "Turn on"}</button>
            <button className="btn" disabled={busy} onClick={() => confirm(`Remove ${p.name}? You can install it again.`) && void call("DELETE", to)}>Remove</button>
            <span role="status" className="text-soft">{a.on ? "Installed. Every app uses it from the next request on." : "Off, so models don't see it."}</span>
          </p>
        )}
        <div className="mt-2 empty:hidden"><Err>{error}</Err></div>
      </Head>
      {goes.length > 0 && (
        <section className="mt-8">
          <h3 className="text-base font-semibold">Goes with</h3>
          <p className="text-soft">The plugin knows how. These let models do it.</p>
          <ul className="mt-2 divide-y divide-line border-y border-line">{goes.map((m) => {
            const on = data?.servers.some((s) => s.name === m.id);
            return <li key={m.id}><a href={`${HOME}/mcp/${m.id}`} className="flex items-center gap-3.5 py-3 hover:bg-sunk"><Icon src={m.icon} name={m.name} /><span className="min-w-0 flex-1"><span className="block font-semibold">{m.name}</span><span className="block text-sm text-soft">{m.about}</span></span><span className={`text-sm font-medium ${on ? "text-ok" : "text-soft"}`}>{on ? "Connected" : "Connect"}</span><ChevronRight className="size-4 text-soft" /></a></li>;
          })}</ul>
        </section>
      )}
      <section className="mt-8">
        <h3 className="text-base font-semibold">{p.skills.length === 1 ? "One skill" : `${p.skills.length} skills`}</h3>
        <p className="text-soft">Models read one only when a request calls for it.</p>
        <ul className="mt-2 columns-1 gap-x-8 sm:columns-2">{p.skills.map((s) => <li key={s} className="break-inside-avoid break-words py-0.5">{s.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase())}</li>)}</ul>
      </section>
      <p className="mt-8 max-w-prose text-sm text-soft">Comes from <a className="link" href={`https://github.com/${p.repo}`} target="_blank" rel="noreferrer">github.com/{p.repo}</a>{!p.home.startsWith("https://github.com/") && <>, by <a className="link" href={p.home} target="_blank" rel="noreferrer">{host(p.home)}</a></>}, held to one version. Its author wrote it, not Launchpad. Anything it runs, it runs inside Launchpad's sandbox.</p>
    </div>
  );
}

/** A server from the registry, asked for by the name it has there. */
function Found({ name }: { name: string }) {
  const [p, setP] = useState<Plugin>();
  const { error, act } = useAction();
  useEffect(() => void act(async () => setP(await api<Plugin>("GET", `/api/market/server?name=${encodeURIComponent(name)}`))), [name]);
  return p ? <PluginPart p={p} /> : error ? <Err>{error}</Err> : <p className="text-soft">Loading…</p>;
}

/** An entry's page. Null when there's none by that name. */
export function Entry({ kind, id }: { kind: string; id: string }) {
  const { shelf, error } = useShelf();
  const skills = kind === "plugin" ? shelf?.plugins.find((p) => p.id === id) : undefined;
  const server = kind === "mcp" ? shelf?.mcps.find((p) => p.id === id) : undefined;
  return (
    <div>
      <Back />
      {kind === "find" ? <Found key={id} name={decodeURIComponent(id)} /> : skills && shelf ? <SkillsPart key={id} p={skills} shelf={shelf} /> : server ? <PluginPart key={id} p={server} /> : error ? <Err>{error}</Err> : <p className="text-soft">{shelf ? "That isn't in the Marketplace any more." : "Loading…"}</p>}
    </div>
  );
}
