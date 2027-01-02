import { ExternalLink } from "lucide-react";
import { Component, useEffect, useState, type ReactNode } from "react";
import type { OwnFault } from "../server/types.ts";
import { ago, api, useAction } from "./api.ts";
import { Err, Section } from "./bits.tsx";

const told = new Set<string>();
/** Tells the server about a mistake on the page, once per visit. */
function tell(e: unknown, more = "") {
  const { message = String(e), stack = "" } = (e ?? {}) as Partial<Error>;
  if (told.has(message) || /^ResizeObserver|^Script error/.test(message)) return;
  told.add(message);
  void api("POST", "/api/self/faults", { where: `The page ${location.hash.replace(/[0-9a-f-]{8,}/g, ":id").slice(0, 150) || "#/"}`, message: message.slice(0, 2000), stack: (stack + more).slice(0, 20_000) }).catch(() => {});
}
export function watchPage() {
  addEventListener("error", (e) => e.error && tell(e.error));
  // A plain Error is a message for the person, such as "Launchpad isn't running".
  addEventListener("unhandledrejection", (e) => e.reason instanceof Error && e.reason.name !== "Error" && e.reason.name !== "AbortError" && tell(e.reason));
}

/** Without this a mistake in one screen leaves the window blank. */
export class Safe extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  componentDidCatch(e: unknown, info: { componentStack?: string | null }) {
    tell(e, info.componentStack ?? "");
  }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div role="alert" className="mx-auto max-w-prose space-y-4 p-8">
        <h1 className="text-xl font-semibold">This screen stopped working</h1>
        <p>That's a fault in Launchpad, and it's been noted. Your apps and anything that's running carry on.</p>
        <button className="btn" onClick={() => (location.assign("#/"), location.reload())}>Go to the start page</button>
      </div>
    );
  }
}

interface State { on: boolean; installed: boolean; own: string | null; faults: Omit<OwnFault, "trace">[] }

function Status({ f }: { f: State["faults"][number] }) {
  if (f.work?.url) return <a className="link inline-flex items-center gap-1" href={f.work.url} target="_blank" rel="noreferrer">{{ open: "A fix is ready to look at", merged: "Fixed", closed: "The fix was turned down" }[f.work.state ?? "open"]} <ExternalLink className="size-3.5" /></a>;
  if (f.work) return <a className="link" href={`#/run/${f.work.run}`}>A model looked at it</a>;
  return <span>Noted</span>;
}

/** What went wrong in Launchpad itself, and whether it may fix that. */
export function Self() {
  const [s, setS] = useState<State | null>(null);
  const { busy, error, act } = useAction();
  const load = () => api<State>("GET", "/api/self").then(setS);
  useEffect(() => void act(load), []);
  if (!s) return <Section title="Launchpad itself"><p className="text-soft">{error || "Loading…"}</p></Section>;
  return (
    <Section title="Launchpad itself">
      <p className="mb-4 max-w-prose">{s.own ? <>You can change Launchpad from inside it. <a className="link font-medium" href={`#/repo/${s.own}`}>Edit Launchpad</a></> : <span className="text-soft">To change Launchpad from inside it, <a className="link text-ink" href="#/settings/accounts">sign in to GitHub</a> with the account that owns it.</span>}</p>
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 size-4 accent-ink" checked={s.on} disabled={busy} onChange={(e) => void act(async () => (await api("PUT", "/api/self", { on: e.target.checked }), await load()))} />
        <span><span className="font-medium">Fix its own faults</span><span className="mt-0.5 block max-w-prose text-soft">Launchpad notes every crash and error in itself, which costs nothing. For one that crashed it or came back, a model looks for the cause: once per fault, at most one a day, for $1 at most. The fix passes local checks before it becomes a pull request. Review it before releasing it on a Mac.{!s.installed && " This copy runs from source, so it only takes notes."}</span></span>
      </label>
      {s.faults.length > 0 && (
        <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-panel" aria-label="Faults">
          {s.faults.map((f) => (
            <li key={f.key} className="px-4 py-3">
              <p className="line-clamp-3 break-words">{f.what}</p>
              <p className="mt-1 flex flex-wrap gap-x-4 text-sm text-soft"><span className="min-w-0 break-words">{f.where}</span><span>{f.times === 1 ? "Once" : `${f.times} times`}, last {ago(f.at)}</span><Status f={f} /></p>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 empty:hidden"><Err>{error}</Err></div>
    </Section>
  );
}
