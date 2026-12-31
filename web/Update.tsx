import { Download, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { UpdateState } from "../server/types.ts";
import { api, useAction, usePoll } from "./api.ts";
import { Err, Section } from "./bits.tsx";

export interface About { version: string; build: string; automatic: boolean; checked: number | null; update: UpdateState; /** It waits for what's running. */ queued: boolean }

/** What this copy is and what's newer. Reloads the page once Launchpad has come back as something else. */
export function useAbout() {
  const { data, reload } = usePoll<About>("/api/version", 15_000);
  const first = useRef("");
  useEffect(() => {
    if (!data) return;
    first.current ||= data.build;
    if (first.current !== data.build) location.reload();
  }, [data]);
  return { about: data, reload };
}

export function UpdateButton({ about: { update: u, queued }, reload }: { about: About; reload: () => Promise<void> }) {
  const { busy, error, act } = useAction();
  const [leaving, setLeaving] = useState(false);
  if (u.stage === "none" || u.stage === "problem") return null;
  if (u.stage === "downloading") return <p className="text-center text-sm text-soft" role="status">Downloading {u.version}, {u.percent}%</p>;
  if (queued) return (
    <div className="space-y-1 text-sm">
      <p role="status">Launchpad updates when everything running has finished.</p>
      <button className="link min-h-9" disabled={busy} onClick={() => void act(async () => (await api("DELETE", "/api/update"), await reload()))}>Don't update yet</button>
      <Err>{error}</Err>
    </div>
  );
  const go = () => act(async () => {
    if ((await api<{ queued: boolean }>("POST", "/api/update")).queued) return void (await reload());
    setLeaving(true);
    setTimeout(() => setLeaving(false), 90_000); // the person may have chosen to go on working
  });
  return (
    <div>
      <button className="btn-go w-full" disabled={busy || leaving} onClick={() => void go()}>
        {busy || leaving ? <RefreshCw className="size-4 animate-spin" /> : <Download className="size-4" />} {busy || leaving ? "Updating…" : u.stage === "ready" ? "Restart to update" : "Update"}
      </button>
      {(error || u.problem) && <div className="mt-1 text-sm"><Err>{error || u.problem}</Err> <a className="link" href={u.url} target="_blank" rel="noreferrer">Download it instead</a></div>}
    </div>
  );
}

const at = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Under the menu: which version this is, and a way to look for a newer one. */
export function Version({ about: a, reload }: { about: About; reload: () => Promise<void> }) {
  const { busy, error, act } = useAction();
  const idle = a.update.stage === "none" || a.update.stage === "problem";
  return (
    <div className="text-center text-sm text-soft">
      <p>Version {a.version}</p>
      {idle && <button className="link" disabled={busy} onClick={() => void act(async () => (await api("POST", "/api/update/check"), await reload()))}>{busy ? "Checking…" : "Check for updates"}</button>}
      {idle && !busy && a.update.stage === "none" && a.checked && <p role="status">None as of {at(a.checked)}</p>}
      <Err>{error || (a.update.stage === "problem" && a.update.problem)}</Err>
    </div>
  );
}

export function Updates() {
  const { about, reload } = useAbout();
  const { busy, error, act } = useAction();
  if (!about) return <Section title="Updates"><p className="text-soft">Loading…</p></Section>;
  const u = about.update;
  return (
    <Section title="Updates">
      <div className="flex flex-wrap items-center gap-3">
        <p>{u.stage === "problem" ? u.problem : u.stage === "none" ? `Version ${about.version} is the newest${about.checked ? `, checked at ${at(about.checked)}` : ""}.` : `You have ${about.version}. ${u.version ? `Version ${u.version}` : "A newer version"} is ${u.stage === "ready" ? "ready" : "out"}.`}</p>
        {u.stage === "none" || u.stage === "problem"
          ? <button className="btn" disabled={busy} onClick={() => void act(async () => (await api("POST", "/api/update/check"), await reload()))}>{busy ? "Checking…" : "Check now"}</button>
          : <UpdateButton about={about} reload={reload} />}
      </div>
      <div className="mt-2 empty:hidden"><Err>{error}</Err></div>
      <label className="mt-4 flex items-start gap-3">
        <input type="checkbox" className="mt-1 size-4 accent-ink" checked={about.automatic} disabled={busy} onChange={(e) => void act(async () => (await api("PUT", "/api/prefs", { autoUpdate: e.target.checked }), await reload()))} />
        <span><span className="font-medium">Update by itself</span><span className="mt-0.5 block max-w-prose text-soft">Downloads new versions in the background and puts them in place when you quit, or right away when you press Restart to update.</span></span>
      </label>
    </Section>
  );
}
