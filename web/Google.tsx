import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import type { GoogleSignIn } from "../server/types.ts";
import { api, useAction, type Connections } from "./api.ts";
import { Dot, Err, Section } from "./bits.tsx";

const CONSOLE = "https://console.cloud.google.com/auth";
const and = (names: string[]) => new Intl.ListFormat("en").format(names);

/** One Google sign-in for every app with accounts. */
export function Google({ c }: { c: Connections }) {
  const [g, setG] = useState<GoogleSignIn | null>();
  const [typed, setTyped] = useState<string>();
  const name = typed ?? `${c.vercel.account ?? "my"}-apps`;
  const [client, setClient] = useState("");
  const [secret, setSecret] = useState("");
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const { busy, error, act } = useAction();
  const call = (method: string, body?: object) => act(async () => {
    setG((await api<{ google: GoogleSignIn | null }>(method, "/api/google", body)).google);
    setOpen(false);
    setClient("");
    setSecret("");
  });
  useEffect(() => void call("GET"), []);

  const link = (page: string, text: string) => <a className="link" href={`${CONSOLE}/${page}`} target="_blank" rel="noreferrer">{text}</a>;
  const steps = g && (
    <ol className="max-w-prose list-decimal space-y-3 pl-5">
      <li>Open {link("audience", "Audience")} in Google's console. The first time, it has you make a project and answer a few questions. Choose External for who can use it. Then press Publish app, or only people you list there can sign in.</li>
      <li>
        Under {link("clients", "Clients")}, create one of the type Web application, with this as its authorized redirect URI. Google can take a few minutes to accept it.
        <span className="mt-1.5 flex flex-wrap items-center gap-2">
          <code className="min-w-0 rounded bg-sunk px-2 py-1 font-mono text-sm break-all select-all">{g.callback}</code>
          <button className="btn" onClick={() => void navigator.clipboard.writeText(g.callback).then(() => setCopied(true), () => {})}><Copy className="size-4" /> {copied ? "Copied" : "Copy"}</button>
        </span>
      </li>
      <li>
        Paste the client ID and secret it gives you. Google shows the secret only once.
        <form className="mt-1.5 flex flex-wrap items-end gap-2" onSubmit={(e) => (e.preventDefault(), void call("PUT", { client, secret }))}>
          <label className="min-w-0 flex-1 basis-48 font-medium">Client ID<input className="field mt-1 font-normal" autoComplete="off" spellCheck={false} value={client} onChange={(e) => setClient(e.target.value)} /></label>
          <label className="min-w-0 flex-1 basis-48 font-medium">Client secret<input type="password" className="field mt-1 font-normal" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} /></label>
          <button className="btn min-h-10" disabled={busy || !client.trim() || !secret.trim()}>{busy ? "Putting it online…" : "Save"}</button>
        </form>
      </li>
    </ol>
  );

  return (
    <Section title="Google sign-in" note={'Puts "Continue with Google" in your apps with accounts. They all go through one small endpoint on your Vercel, so Google needs setting up once, here, and not again for each app.'}>
      {g === undefined ? !error && <p className="text-soft">Loading…</p>
        : !g ? !c.vercel.ok ? <p>Connect <a href="#/marketplace/vercel" className="link">Vercel</a> first. The endpoint runs there.</p> : (
          <form onSubmit={(e) => (e.preventDefault(), void call("POST", { name }))}>
            <label className="font-medium" htmlFor="endpoint">Name in the endpoint's address</label>
            <div className="mt-1 flex max-w-md gap-2"><input id="endpoint" className="field" maxLength={40} spellCheck={false} value={name} onChange={(e) => setTyped(e.target.value)} /><button className="btn min-h-10" disabled={busy || !name.trim()}>{busy ? "Putting it online…" : "Set it up"}</button></div>
            <p className="mt-1 max-w-prose text-soft">Google shows people this address when they sign in, with .vercel.app at the end.</p>
          </form>
        ) : g.client ? (
          <div className="space-y-2">
            <p className="flex items-center gap-2.5"><Dot state="ok" /><span className="font-medium">On</span></p>
            <p className="max-w-prose">{g.apps.length ? `${and(g.apps)} ${g.apps.length > 1 ? "have" : "has"} the button. Other eligible apps get it` : "No app has the button yet. Apps with accounts get it"} the next time you ship them.</p>
            {g.without.length > 0 && <p className="max-w-prose">{and(g.without)} {g.without.length > 1 ? "were" : "was"} made before new apps came with this. Ask for "Continue with Google" on {g.without.length > 1 ? "their pages" : "its page"} first.</p>}
            <p className="flex flex-wrap items-center gap-x-5">
              <a className="link inline-flex min-h-9 items-center" href={g.tryIt!} target="_blank" rel="noreferrer">Try it</a>
              <button className="link min-h-9" aria-expanded={open} onClick={() => setOpen(!open)}>Use another Google client</button>
              <button className="link min-h-9 disabled:opacity-50" disabled={busy} onClick={() => confirm("Turn off Google sign-in? People who use it can't get into your apps until you set it up again.") && void call("DELETE")}>Turn off</button>
            </p>
            {open && steps}
          </div>
        ) : (
          <div className="space-y-4">
            {g.apps.length > 0 && <p className="max-w-prose">It's off, but {and(g.apps)} {g.apps.length > 1 ? "keep" : "keeps"} the button until you ship {g.apps.length > 1 ? "them" : "it"} again.</p>}
            {steps}
            {!g.apps.length && <button className="link min-h-9 disabled:opacity-50" disabled={busy} onClick={() => confirm("Delete the endpoint from your Vercel? Anyone can take its address after that, so make sure nothing that's still online has the button.") && void call("DELETE")}>Delete the endpoint</button>}
          </div>
        )}
      <div className="mt-3 empty:hidden"><Err>{error}</Err></div>
    </Section>
  );
}
