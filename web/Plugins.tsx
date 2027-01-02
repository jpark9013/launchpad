import { useState } from "react";
import { PLUGINS, type Plugin } from "../server/plugins.ts";
import { api, useAction, usePoll, WEB } from "./api.ts";
import { Dot, Err, Section } from "./bits.tsx";

export interface Server { name: string; on: boolean; url?: string; command?: string; args?: string[]; tools: { name: string; reads: boolean }[]; careful?: boolean; login?: "ok" | "again" }
export interface Connected { servers: Server[]; logins: Record<string, { page: string; error: string | null }> }

/** Looks often only while a sign-in is open in the browser. */
export const usePlugins = () => usePoll<Connected>("/api/mcp", 60_000, (d) => (Object.values(d.logins).some((l) => !l.error) ? 1500 : 60_000));
export const pluginOf = (s: Pick<Server, "name">) => PLUGINS.find((p) => p.id === s.name);
const label = (name: string) => pluginOf({ name })?.name ?? name;
const count = (n: number) => `${n} ${n === 1 ? "tool" : "tools"}`;
const command = (s: Server) => s.url ?? [s.command, ...(s.args ?? [])].join(" ");

type Call = (method: string, path: string, body?: unknown) => Promise<void>;
/** What every part here needs: the list, and a way to change it. */
function useCalls() {
  const { data, error: offline, reload } = usePlugins();
  const { busy, error, act } = useAction();
  const call: Call = (method, path, body) => act(async () => (await api(method, path, body), await reload()));
  return { data, busy, error: error || offline, call };
}

/** The page in the browser isn't finished, or it went wrong. */
function Signing({ name, login, busy, call }: { name: string; login: Connected["logins"][string]; busy: boolean; call: Call }) {
  if (login.error) return <Err>{login.error}</Err>;
  return (
    <div role="status" className="space-y-1">
      <p>Finish signing in on the {label(name)} page that opened in your browser.</p>
      <p className="flex flex-wrap gap-x-5"><a href={login.page} target="_blank" rel="noreferrer" className="btn-link">Page didn't open? Open it here</a><button className="btn-link" disabled={busy} onClick={() => void call("DELETE", `/api/plugins/${name}`)}>Cancel</button></p>
    </div>
  );
}

function Switches({ s, busy, call }: { s: Server; busy: boolean; call: Call }) {
  return (
    <span className="flex gap-2">
      <button className="btn" disabled={busy} aria-label={`${s.on ? "Turn off" : "Turn on"} ${label(s.name)}`} onClick={() => void call("PATCH", `/api/mcp/${s.name}`, { on: !s.on })}>{s.on ? "Turn off" : "Turn on"}</button>
      <button className="btn" disabled={busy} aria-label={`Remove ${label(s.name)}`} onClick={() => confirm(`Remove ${label(s.name)}? Its key or sign-in is deleted from Launchpad.`) && void call("DELETE", `/api/mcp/${s.name}`)}>Remove</button>
    </span>
  );
}

/** One plugin from the list: connect it, and say what models may do with it. */
export function PluginPart({ p }: { p: Plugin }) {
  const { data, busy, error, call } = useCalls();
  const [key, setKey] = useState("");
  const s = data?.servers.find((x) => x.name === p.id);
  const login = data?.logins[p.id];
  const changes = s?.tools.filter((t) => !t.reads) ?? [];
  const connect = () => void call("POST", `/api/plugins/${p.id}`, key ? { key } : {}).then(() => setKey(""));
  const allow = (on: boolean) => {
    if (on && !confirm(`Let models change things in your ${p.name}?\n\nThat adds ${count(changes.length)}, such as ${changes.slice(0, 3).map((t) => t.name).join(", ")}. They work on your real account, and nobody asks you before each use.`)) return;
    void call("PATCH", `/api/mcp/${p.id}`, { careful: !on });
  };
  return (
    <Section title={p.name} note={p.about}>
      <div className="max-w-prose space-y-4">
        {p.note && <p>{p.note}</p>}
        {!data ? !error && <p className="text-soft">Loading…</p> : <>
          {s && <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="flex min-w-0 flex-1 basis-44 items-center gap-2.5"><Dot state={s.login === "again" ? "bad" : s.on ? "ok" : "idle"} /><span className="font-medium">{s.login === "again" ? `${p.name} has signed Launchpad out` : s.on ? "Connected" : "Off"}</span></p>
            <Switches s={s} busy={busy} call={call} />
          </div>}
          {login && <Signing name={p.id} login={login} busy={busy} call={call} />}
          {(!s || s.login === "again") && !(login && !login.error) && (
            p.how === "key" ? (
              <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), connect())}>
                <label className="block font-medium">{p.key!.what}<input type="password" autoComplete="off" className="field mt-1 font-normal" value={key} onChange={(e) => setKey(e.target.value)} /></label>
                <p className="flex flex-wrap gap-2"><a href={p.key!.page} target="_blank" rel="noreferrer" className="btn">Get one</a><button className="btn-go" disabled={busy || key.trim().length < 8}>{busy ? "Trying it…" : "Connect"}</button></p>
              </form>
            ) : p.how === "login" && WEB ? <p className="text-soft">Signing in to this one works only in the Launchpad on your own computer, because its page comes back to it.</p>
              : <button className="btn-go" disabled={busy} onClick={connect}>{busy ? "Trying it…" : p.how === "login" ? `Sign in to ${p.name}` : "Add it"}</button>
          )}
          {s && s.careful !== undefined && changes.length > 0 && p.how !== "open" && (
            <label className="flex items-start gap-3">
              <input type="checkbox" className="mt-1 size-4 accent-ink" checked={!s.careful} disabled={busy} onChange={(e) => allow(e.target.checked)} />
              <span><span className="font-medium">Let models change things there</span><span className="mt-0.5 block text-soft">{s.careful ? s.tools.length > changes.length ? `Off, so they only get the ${count(s.tools.length - changes.length)} that change nothing.` : "Off, and it doesn't say which of its tools change nothing. So models can't use any until you allow this." : `On, so they get all ${count(s.tools.length)}.`}</span></span>
            </label>
          )}
          {s && <details><summary className="link w-fit">What it can do ({count(s.tools.length)})</summary><ul className="mt-2 columns-1 gap-x-6 sm:columns-2">{s.tools.map((t) => <li key={t.name} className="break-words font-mono text-[13px]">{t.name}{!t.reads && s.careful && <span className="font-sans text-soft"> not allowed</span>}</li>)}</ul></details>}
        </>}
        <Err>{error}</Err>
        <p className="text-sm text-soft">Plugins run outside the sandbox and see what models send them. Their tools work in every app, with every model.</p>
      </div>
    </Section>
  );
}

/** All of them in one list, and a box for any other MCP server. */
export function Servers() {
  const { data, busy, error, call } = useCalls();
  const [text, setText] = useState("");
  const [key, setKey] = useState("");
  const add = () => void call("POST", "/api/mcp", { text, ...(key ? { key } : {}) }).then(() => (setText(""), setKey("")));
  return (
    <Section title="MCP servers" note="These tools run outside the sandbox and can see what models send them. Only add servers you trust. A server's tools work in every app.">
      <div className="space-y-4">
        {!data && !error && <p className="text-soft">Loading…</p>}
        {data && data.servers.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
            {data.servers.map((s) => (
              <li key={s.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <span className="min-w-0 flex-1 basis-56">
                  <span className="flex items-center gap-2.5"><Dot state={s.login === "again" ? "bad" : s.on ? "ok" : "idle"} />{pluginOf(s) ? <a className="link truncate font-medium" href={`#/settings/marketplace/mcp/${s.name}`}>{label(s.name)}</a> : <span className="truncate font-medium">{s.name}</span>}<span className="shrink-0 text-soft">{s.login === "again" ? "sign in again" : s.on ? count(s.tools.length) : "off"}</span></span>
                  <span className="ml-5 block truncate font-mono text-xs text-soft" title={s.tools.map((t) => t.name).join(", ")}>{command(s)}</span>
                </span>
                {s.login === "again" && !pluginOf(s) && <button className="btn" disabled={busy} onClick={() => void call("POST", "/api/mcp", { text: s.url })}>Sign in</button>}
                <Switches s={s} busy={busy} call={call} />
              </li>
            ))}
          </ul>
        )}
        {data && Object.entries(data.logins).map(([name, login]) => <Signing key={name} name={name} login={login} busy={busy} call={call} />)}
        <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), add())}>
          <label className="block font-medium">Add one
            <textarea className="field mt-1 resize-y font-mono text-[13px] font-normal" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Its address, the command that starts it, or the { "mcpServers": … } block from its instructions'} spellCheck={false} />
          </label>
          <div className="flex gap-2">
            {/^https?:/.test(text.trim()) && <input type="password" autoComplete="off" className="field min-w-0 flex-1" aria-label="Key, if it needs one" placeholder="Key, if it needs one" value={key} onChange={(e) => setKey(e.target.value)} />}
            <button className="btn" disabled={busy || text.trim().length < 3}>{busy ? "Trying it…" : "Add"}</button>
          </div>
        </form>
        <Err>{error}</Err>
      </div>
    </Section>
  );
}
