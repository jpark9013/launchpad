import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, useAction, type Connections, type Priority } from "./api.ts";
import { Dot, Err, Section } from "./bits.tsx";

export function SettingsPage({ connections: c, reload }: { connections: Connections; reload: () => void }) {
  return (
    <div className="mx-auto max-w-3xl p-5 md:p-8">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Settings</h1>
      <Section title="AI models" note="Connect at least one. With more than one, Launchpad picks per request and can switch if a provider is down.">
        <div className="divide-y divide-line rounded-lg border border-line bg-panel">
          <KeyRow id="claude" name="Claude" ok={c.claude} url="https://platform.claude.com/settings/keys" reload={reload} />
          <ChatGPT c={c} reload={reload} />
          <KeyRow id="openai" name="OpenAI" ok={c.openai} url="https://platform.openai.com/api-keys" reload={reload} note="Pay per use, separate from a ChatGPT plan." />
          <KeyRow id="gemini" name="Gemini" ok={c.gemini} url="https://aistudio.google.com/apikey" reload={reload} />
        </div>
      </Section>
      <Section title="Getting online" note="These three take an app from this Mac to a public address.">
        <div className="divide-y divide-line rounded-lg border border-line bg-panel">
          <Row name="GitHub" ok={c.github.ok} detail={c.github.ok ? `Signed in as ${c.github.account}` : "Run gh auth login in a terminal, then reload this page."} />
          <KeyRow id="vercel" name="Vercel" ok={c.vercel.ok} account={c.vercel.account} url="https://vercel.com/account/settings/tokens" reload={reload} note="Hosts the apps. Create a token with access to your account." />
          <KeyRow id="neon" name="Neon" ok={c.neon.ok} account={c.neon.account} url="https://console.neon.tech/app/settings/api-keys" reload={reload} note="Gives each app that stores data its own Postgres database." />
        </div>
      </Section>
      <Prefs />
    </div>
  );
}

function Row({ name, ok, detail, children }: { name: string; ok: boolean; detail: ReactNode; children?: ReactNode }) {
  return (
    <div className="px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <Dot state={ok ? "ok" : "idle"} />
        <div className="min-w-0 flex-1 basis-52"><span className="font-semibold">{name}</span><span className="block text-soft">{detail}</span></div>
        {children}
      </div>
    </div>
  );
}

function KeyRow({ id, name, ok, account, url, note, reload }: { id: string; name: string; ok: boolean; account?: string | null; url: string; note?: string; reload: () => void }) {
  const [key, setKey] = useState("");
  const [open, setOpen] = useState(false);
  const { busy, error, act } = useAction();
  return (
    <div>
      <Row name={name} ok={ok} detail={ok ? (account ? `Connected as ${account}` : "Connected") : (note ?? "Not connected")}>
        {ok && <button className="link" disabled={busy} onClick={() => confirm(`Remove the ${name} key from Launchpad?`) && void act(async () => (await api("DELETE", `/api/connections/${id}`), reload()))}>Remove</button>}
        <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{ok ? "Replace key" : "Add key"}</button>
      </Row>
      {open && (
        <form className="flex flex-wrap items-center gap-2 px-4 pb-4" onSubmit={(e) => (e.preventDefault(), void act(async () => (await api("PUT", `/api/connections/${id}`, { key }), setKey(""), setOpen(false), reload())))}>
          <input autoFocus type="password" autoComplete="off" className="field flex-1 basis-60" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Paste the key" aria-label={`${name} key`} />
          <button className="btn-go" disabled={busy || key.trim().length < 10}>{busy ? "Checking…" : "Save key"}</button>
          <a href={url} target="_blank" rel="noreferrer" className="link basis-full">Get a key from {name}</a>
        </form>
      )}
      {error && <div className="px-4 pb-3"><Err>{error}</Err></div>}
    </div>
  );
}

function ChatGPT({ c, reload }: { c: Connections; reload: () => void }) {
  const [waiting, setWaiting] = useState(false);
  const { busy, error, act } = useAction();
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(timer.current), []);
  const on = c.chatgpt.enabled && c.chatgpt.signedIn;
  const signIn = () =>
    act(async () => {
      const { signedIn } = await api<{ signedIn: boolean }>("POST", "/api/connections/chatgpt");
      if (signedIn) return reload();
      setWaiting(true);
      timer.current = setInterval(async () => {
        const r = await api<{ signedIn: boolean }>("GET", "/api/connections/chatgpt").catch(() => null);
        if (r?.signedIn) (clearInterval(timer.current), setWaiting(false), reload());
      }, 3000);
    });
  return (
    <div>
      <Row name="ChatGPT plan" ok={on} detail={on ? "Uses your ChatGPT plan's limits, with no per-use charge" : waiting ? "Finish signing in, in the browser tab that opened." : c.chatgpt.signedIn ? "Already signed in on this Mac through Codex" : "Sign in with your ChatGPT account. No API key needed."}>
        {on ? <button className="link" disabled={busy} onClick={() => void act(async () => (await api("DELETE", "/api/connections/chatgpt"), reload()))}>Stop using</button>
          : <button className="btn" disabled={busy} onClick={() => void signIn()}>{c.chatgpt.signedIn ? "Use this account" : waiting ? "Open sign-in again" : "Sign in with ChatGPT"}</button>}
      </Row>
      {error && <div className="px-4 pb-3"><Err>{error}</Err></div>}
    </div>
  );
}

const CHOICES: [Priority, string, string][] = [
  ["balanced", "Balanced", "Counts a follow-up prompt as worth about $2 of your time."],
  ["quality", "Best result", "Pays more to avoid a second try."],
  ["cheap", "Lowest cost", "Accepts more retries to spend less."],
  ["fast", "Fastest", "Counts every minute of waiting heavily."],
];

function Prefs() {
  const [p, setP] = useState<{ priority: Priority; cap: number | null } | null>(null);
  const [cap, setCap] = useState("");
  const { error, act } = useAction();
  useEffect(() => {
    api<NonNullable<typeof p>>("GET", "/api/prefs").then((r) => (setP(r), setCap(r.cap?.toString() ?? "")), () => {});
  }, []);
  if (!p) return null;
  const save = (next: typeof p) => (setP(next), act(() => api("PUT", "/api/prefs", next)));
  return (
    <Section title="How models are chosen" note="For each request Launchpad estimates every model's odds of finishing in one go, its price and its speed, then takes the lowest total cost to finish. Results on your repos adjust the odds over time.">
      <fieldset className="space-y-1">
        <legend className="sr-only">Default priority</legend>
        {CHOICES.map(([v, l, d]) => (
          <label key={v} className="flex min-h-10 items-start gap-3 py-1">
            <input type="radio" name="priority" className="mt-1.5 size-4 accent-ink" checked={p.priority === v} onChange={() => void save({ ...p, priority: v })} />
            <span><span className="font-medium">{l}</span> <span className="text-soft">{d}</span></span>
          </label>
        ))}
      </fieldset>
      <form className="mt-4" onSubmit={(e) => (e.preventDefault(), void save({ ...p, cap: cap.trim() ? Number(cap) : null }))}>
        <label className="font-medium" htmlFor="cap">Most to spend on one run, in dollars</label>
        <div className="mt-1 flex max-w-xs gap-2"><input id="cap" className="field" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, ""))} placeholder="No limit" /><button className="btn">Save</button></div>
        <p className="mt-1 text-soft">A run stops when it gets there and keeps its work. Leave empty for no limit.</p>
      </form>
      <div className="mt-2"><Err>{error}</Err></div>
    </Section>
  );
}
