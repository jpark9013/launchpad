import { useEffect, useState } from "react";
import { api, useAction } from "./api.ts";
import { Dot, Err } from "./bits.tsx";

interface Server { name: string; on: boolean; url?: string; command?: string; args?: string[]; secrets: string[]; tools: { name: string; reads: boolean }[] }
/** An exact version: this runs outside the sandbox, so new code only arrives with a reviewed change here. */
const POPULAR: [string, string, string][] = [
  ["Context7", "current documentation for most libraries", "https://mcp.context7.com/mcp"],
  ["Playwright", "a browser, to look at pages and click through them", "npx -y @playwright/mcp@0.0.88 --headless --isolated"],
];

/** MCP servers, shared by every model. */
export function Mcp() {
  const [servers, setServers] = useState<Server[] | null>(null);
  const [text, setText] = useState("");
  const [key, setKey] = useState("");
  const { busy, error, act } = useAction();
  const call = (method: string, path = "", body?: unknown) => act(async () => setServers((await api<{ servers: Server[] }>(method, `/api/mcp${path}`, body)).servers));
  const add = (what: string, secret = "") => act(async () => (setServers((await api<{ servers: Server[] }>("POST", "/api/mcp", { text: what, ...(secret ? { key: secret } : {}) })).servers), setText(""), setKey("")));
  useEffect(() => void call("GET"), []);
  if (!servers) return error ? <Err>{error}</Err> : <p className="text-soft">Loading…</p>;
  const has = (what: string) => servers.some((s) => what === s.url || what.endsWith(s.args?.join(" ") || "\0"));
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
