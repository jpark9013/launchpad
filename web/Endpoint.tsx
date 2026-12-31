import { copy } from "./native.ts";
import { Copy } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { Endpoint } from "../server/types.ts";
import { api, useAction, type Connections } from "./api.ts";
import { Dot, Err, Section } from "./bits.tsx";

export type Part = "google" | "discord" | "mail";
const and = (names: string[]) => new Intl.ListFormat("en").format(names);
const out = (href: string, text: string) => <a className="link" href={href} target="_blank" rel="noreferrer">{text}</a>;
const google = (page: string, text: string) => out(`https://console.cloud.google.com/auth/${page}`, text);

interface Told {
  name: string; note: string; button: string; ask: string; another: string; off: string;
  fields: [{ key: string; label: string }, { key: string; label: string }];
  steps: (callback: ReactNode) => ReactNode[];
}
/** What each part says. They're set up the same way: something made by hand elsewhere, and two values from it. */
const TOLD: Record<Part, Told> = {
  google: {
    name: "Google sign-in", button: "the button", ask: "Continue with Google", another: "Use another Google client",
    note: 'Puts "Continue with Google" in your apps with accounts. They all go through one small endpoint on your Vercel, so Google needs setting up once, here, and not again for each app.',
    off: "Turn off Google sign-in? People who use it can't get into your apps until you set it up again.",
    fields: [{ key: "client", label: "Client ID" }, { key: "secret", label: "Client secret" }],
    steps: (callback) => [
      <>Open {google("audience", "Audience")} in Google's console. The first time, it has you make a project and answer a few questions. Choose External for who can use it. Then press Publish app, or only people you list there can sign in.</>,
      <>Under {google("clients", "Clients")}, create one of the type Web application, with this as its authorized redirect URI. Google can take a few minutes to accept it.{callback}</>,
      <>Paste the client ID and secret it gives you. Google shows the secret only once.</>,
    ],
  },
  discord: {
    name: "Discord sign-in", button: "the button", ask: "Continue with Discord", another: "Use another Discord application",
    note: 'Puts "Continue with Discord" in your apps with accounts. Set it up once, here, and every app can use it.',
    off: "Turn off Discord sign-in? People who use it can't get into your apps until you set it up again.",
    fields: [{ key: "client", label: "Client ID" }, { key: "secret", label: "Client secret" }],
    steps: (callback) => [
      <>Open {out("https://discord.com/developers/applications", "your applications")} on Discord and create one. Its name and picture are what people see when they sign in.</>,
      <>On its OAuth2 page, add this under Redirects and save.{callback}</>,
      <>On the same page, copy the client ID, press Reset Secret, and paste both here.</>,
    ],
  },
  mail: {
    name: "Email", button: "email", ask: "password reset by email", another: "Use another address",
    note: "Lets your apps email people a link for a new password, an invitation, or a reminder they asked for. It's sent from your own Gmail address, which can send about 500 a day for all your apps together. An app can't write emails of its own.",
    off: "Turn off email? People who forget their password can't get back into your apps until you set it up again.",
    fields: [{ key: "address", label: "Gmail address" }, { key: "password", label: "App password" }],
    steps: () => [
      <>People see the address when they get an email. If you'd rather not show yours, make another Gmail address for this and use it below.</>,
      <>Sign in to that address and turn on {out("https://myaccount.google.com/signinoptions/twosv", "2-Step Verification")}, if it isn't on yet.</>,
      <>Create an {out("https://myaccount.google.com/apppasswords", "app password")} and paste it here. It works only for this, and you can delete it there at any time. Changing your Google password ends it too.</>,
    ],
  },
};

/** One of the things every app with accounts gets through the shared endpoint. */
export function EndpointPart({ c, part }: { c: Connections; part: Part }) {
  const [e, setE] = useState<Endpoint | null>();
  const [typed, setTyped] = useState<string>();
  const name = typed ?? `${c.vercel.account ?? "my"}-apps`;
  const [one, setOne] = useState("");
  const [two, setTwo] = useState("");
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sent, setSent] = useState(false);
  const { busy, error, act } = useAction();
  const told = TOLD[part], at = `/api/endpoint/${part}`;
  const call = (method: string, path = "/api/endpoint", body?: object) => act(async () => {
    setE((await api<{ endpoint: Endpoint | null }>(method, path, body)).endpoint);
    setOpen(false);
    setOne("");
    setTwo("");
  });
  useEffect(() => void call("GET"), []);

  const now = e?.[part];
  const callback = e && (
    <span className="mt-1.5 flex flex-wrap items-center gap-2">
      <code className="min-w-0 rounded bg-sunk px-2 py-1 font-mono text-sm break-all select-all">{e.callback}</code>
      <button className="btn" onClick={() => void copy(e.callback).then(() => setCopied(true), () => {})}><Copy className="size-4" /> {copied ? "Copied" : "Copy"}</button>
    </span>
  );
  const steps = e && (
    <ol className="max-w-prose list-decimal space-y-3 pl-5">
      {told.steps(callback).map((step, i, all) => (
        <li key={i}>
          {step}
          {i === all.length - 1 && (
            <form className="mt-1.5 flex flex-wrap items-end gap-2" onSubmit={(x) => (x.preventDefault(), void call("PUT", at, { [told.fields[0].key]: one, [told.fields[1].key]: two }))}>
              <label className="min-w-0 flex-1 basis-48 font-medium">{told.fields[0].label}<input className="field mt-1 font-normal" autoComplete="off" spellCheck={false} value={one} onChange={(x) => setOne(x.target.value)} /></label>
              <label className="min-w-0 flex-1 basis-48 font-medium">{told.fields[1].label}<input type="password" className="field mt-1 font-normal" autoComplete="off" value={two} onChange={(x) => setTwo(x.target.value)} /></label>
              <button className="btn min-h-10" disabled={busy || !one.trim() || !two.trim()}>{busy ? "Putting it online…" : "Save"}</button>
            </form>
          )}
        </li>
      ))}
    </ol>
  );
  const others = e && (["google", "discord", "mail"] as const).some((p) => p !== part && (e[p].on || e[p].apps.length));

  return (
    <Section title={told.name} note={told.note}>
      {e === undefined ? !error && <p className="text-soft">Loading…</p>
        : !e || !now ? !c.vercel.ok ? <p>Connect <a href="#/marketplace/vercel" className="link">Vercel</a> first. The endpoint runs there.</p> : (
          <form onSubmit={(x) => (x.preventDefault(), void call("POST", undefined, { name }))}>
            <label className="font-medium" htmlFor="endpoint">Name in the endpoint's address</label>
            <div className="mt-1 flex max-w-md gap-2"><input id="endpoint" className="field" maxLength={40} spellCheck={false} value={name} onChange={(x) => setTyped(x.target.value)} /><button className="btn min-h-10" disabled={busy || !name.trim()}>{busy ? "Putting it online…" : "Set it up"}</button></div>
            <p className="mt-1 max-w-prose text-soft">{part === "mail" ? "Your apps use this address, with .vercel.app at the end. People see it if you add Google or Discord sign-in later." : "People see this address when they sign in, with .vercel.app at the end."}</p>
          </form>
        ) : now.on ? (
          <div className="space-y-2">
            <p className="flex items-center gap-2.5"><Dot state="ok" /><span className="font-medium">On{part === "mail" && `, from ${now.on}`}</span></p>
            <p className="max-w-prose">{now.apps.length ? `${and(now.apps)} ${now.apps.length > 1 ? "have" : "has"} ${told.button}. Other eligible apps get it` : `No app has ${told.button} yet. Apps with accounts get it`} the next time you ship them.</p>
            {now.without.length > 0 && <p className="max-w-prose">{and(now.without)} {now.without.length > 1 ? "were" : "was"} made before new apps came with this. Ask for "{told.ask}" on {now.without.length > 1 ? "their pages" : "its page"} first.</p>}
            <p className="flex flex-wrap items-center gap-x-5">
              {now.tryIt && <a className="link inline-flex min-h-9 items-center" href={now.tryIt} target="_blank" rel="noreferrer">Try it</a>}
              {part === "mail" && <button className="link min-h-9 disabled:opacity-50" disabled={busy} onClick={() => void act(async () => (await api("POST", `${at}/try`), setSent(true)))}>{sent ? "Sent. Send another" : "Send yourself one"}</button>}
              <button className="link min-h-9" aria-expanded={open} onClick={() => setOpen(!open)}>{told.another}</button>
              <button className="link min-h-9 disabled:opacity-50" disabled={busy} onClick={() => confirm(told.off) && void call("DELETE", at)}>Turn off</button>
            </p>
            {open && steps}
          </div>
        ) : (
          <div className="space-y-4">
            {now.apps.length > 0 && <p className="max-w-prose">It's off, but {and(now.apps)} {now.apps.length > 1 ? "keep" : "keeps"} {told.button} until you ship {now.apps.length > 1 ? "them" : "it"} again.</p>}
            {steps}
            {!now.apps.length && !others && <button className="link min-h-9 disabled:opacity-50" disabled={busy} onClick={() => confirm("Delete the endpoint from your Vercel? Anyone can take its address after that, so make sure nothing that's still online uses it.") && void call("DELETE", at)}>Delete the endpoint</button>}
          </div>
        )}
      <div className="mt-3 empty:hidden"><Err>{error}</Err></div>
    </Section>
  );
}
