import { Ellipsis, Pause, Play, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, useAction, type HostedService, type LiveRepo } from "./api.ts";
import { Dot, Err, SERVICE_ICONS } from "./bits.tsx";

const ABOUT: Record<HostedService, { label: string; name: (r: LiveRepo) => string | null | undefined; paused: string; loses: (r: LiveRepo) => string }> = {
  vercel: { label: "Vercel", name: (r) => r.vercelProjectId && "website", paused: "Visitors see a page saying it's paused.", loses: (r) => `The website goes offline, with its past deployments, settings and domain connections.${r.blobStoreId ? " Every photo and file people added is deleted." : ""}` },
  fly: { label: "Fly.io", name: (r) => r.flyApp, paused: "It's stopped. Only its storage is charged for.", loses: (r) => `${r.flyApp} stops, and everything it has stored is deleted.` },
  neon: { label: "Neon", name: (r) => r.neonProjectId && "database", paused: "The data is kept, and nothing can connect to it.", loses: () => "Every account and all data in the database is deleted." },
  github: { label: "GitHub", name: (r) => r.github, paused: "It's archived: readable, but nothing can be pushed.", loses: (r) => `${r.github} is deleted: its history, issues, releases, and any branch that isn't also in your folder.` },
};
const ALL = Object.keys(ABOUT) as HostedService[];
export const hasServices = (repo: LiveRepo) => ALL.some((s) => ABOUT[s].name(repo));
type Action = "pause" | "resume" | "remove";

/** What a repo is connected to, and changing that. */
function useServices(repo: LiveRepo, again: () => Promise<void>) {
  const { busy, error, act } = useAction();
  const [doing, setDoing] = useState("");
  const linked = ALL.filter((s) => ABOUT[s].name(repo));
  const paused = linked.filter((s) => repo.paused?.includes(s));
  const change = (action: Action, services: HostedService[]) => {
    setDoing({ pause: "Pausing…", resume: "Resuming…", remove: "Removing…" }[action]);
    return act(async () => {
      try {
        const { failed } = await api<{ failed: { service: HostedService; error: string }[] }>("POST", `/api/repos/${repo.id}/services`, { action, services, ...(action === "remove" ? { confirm: repo.name } : {}) });
        if (failed.length) throw new Error(failed.map((f) => `Couldn't ${action} ${ABOUT[f.service].label}: ${f.error}`).join("\n"));
      } finally {
        setDoing("");
        await again();
      }
    });
  };
  return { linked, paused, running: linked.filter((s) => !paused.includes(s)), change, doing, error, off: busy || repo.busy };
}

/** What's seldom wanted, out of the way until asked for. */
function More({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null);
  const close = () => void (box.current && (box.current.open = false));
  useEffect(() => {
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && close();
    document.addEventListener("pointerdown", away);
    window.addEventListener("blur", close); // a click in the preview is only noticed this way
    return () => (document.removeEventListener("pointerdown", away), window.removeEventListener("blur", close));
  }, []);
  return (
    <details ref={box} className="relative -ml-2" onKeyDown={(e) => e.key === "Escape" && (close(), box.current!.querySelector("summary")!.focus())} onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && close()}>
      <summary className="tool list-none" aria-label="More" title="More"><Ellipsis className="size-4" /></summary>
      <div className="menu max-sm:left-0 sm:right-0" onClick={close}>{children}</div>
    </details>
  );
}

/** Pause and Remove for the whole app, in a menu at the top of its page with whatever else belongs there. Resume is a button, since it's what a paused app needs. */
export function PowerButtons({ repo, again, children }: { repo: LiveRepo; again: () => Promise<void>; children?: ReactNode }) {
  const s = useServices(repo, again);
  const [removing, setRemoving] = useState(false);
  if (!s.linked.length) return null;
  return (
    <>
      <More>
        {children}
        {!s.paused.length && <button disabled={s.off} title="Takes it offline and keeps everything. Resume any time." onClick={() => void s.change("pause", s.linked)}><Pause className="size-4" /> Pause</button>}
        <button className="text-bad" disabled={s.off} title="Deletes it from Vercel, GitHub and so on. Asks first." onClick={() => setRemoving(true)}><Trash2 className="size-4" /> Remove</button>
      </More>
      {s.doing ? <span role="status" className="text-soft">{s.doing}</span> : s.paused.length > 0 && <button className="btn" disabled={s.off} title="Puts it back online" onClick={() => void s.change("resume", s.paused)}><Play className="size-4" /> Resume</button>}
      {s.error && <div className="w-full whitespace-pre-line"><Err>{s.error}</Err></div>}
      {removing && <Remove repo={repo} linked={s.linked} close={() => setRemoving(false)} remove={(which) => (setRemoving(false), void s.change("remove", which))} />}
    </>
  );
}

/** Says exactly what will be lost, and needs the name typed: none of this can be undone. */
function Remove({ repo, linked, close, remove }: { repo: LiveRepo; linked: HostedService[]; close: () => void; remove: (which: HostedService[]) => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [which, setWhich] = useState(linked);
  const [name, setName] = useState("");
  useEffect(() => void box.current?.showModal(), []);
  const list = which.map((s) => ABOUT[s].label);
  const sure = which.length > 0 && name.trim().toLowerCase() === repo.name.toLowerCase();
  return (
    <dialog ref={box} onClose={close} aria-labelledby="remove-title" className="m-auto w-full max-w-lg rounded-lg border border-line bg-panel p-6 text-ink backdrop:bg-black/50">
      <form onSubmit={(e) => (e.preventDefault(), sure && remove(which))}>
        <h2 id="remove-title" className="text-lg font-semibold">Remove {repo.name}</h2>
        <p className="mt-1 text-soft">This deletes it from the services you pick, for good. The folder on this computer stays.</p>
        <ul className="mt-4 space-y-3">
          {linked.map((s) => (
            <li key={s}>
              <label className="flex items-start gap-3">
                <input type="checkbox" className="mt-1 size-4 accent-ink" checked={which.includes(s)} onChange={(e) => setWhich(e.target.checked ? [...which, s] : which.filter((x) => x !== s))} />
                <span><span className="font-medium">{ABOUT[s].label}</span><span className="mt-0.5 block text-soft">{ABOUT[s].loses(repo)}</span></span>
              </label>
            </li>
          ))}
        </ul>
        <label className="mt-5 block">Type <strong className="font-semibold">{repo.name}</strong> to confirm
          <input className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        <div className="@container mt-5"><div className="actions justify-end">
          <button type="button" className="btn" onClick={close}>Keep it</button>
          <button className="btn border-bad text-bad whitespace-normal" disabled={!sure}>Delete{list.length ? ` from ${list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]}` : ""}</button>
        </div></div>
      </form>
    </dialog>
  );
}

/** The same, one service at a time. */
export function Services({ repo, again }: { repo: LiveRepo; again: () => Promise<void> }) {
  const s = useServices(repo, again);
  const [removing, setRemoving] = useState<HostedService | null>(null);
  if (!s.linked.length) return <p className="text-soft">This repo isn't on any service yet. Press Ship to put it on GitHub and online.</p>;
  return (
    <div className="max-w-2xl">
      <p className="max-w-prose text-soft">Pausing takes it offline and keeps everything, and nothing ships until you resume. Removing deletes it from the service for good.</p>
      <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-panel">
        {s.linked.map((x) => {
          const paused = s.paused.includes(x);
          const Icon = SERVICE_ICONS[x];
          return (
            <li key={x} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <span className="min-w-0 flex-1 basis-56">
                <span className="flex items-center gap-2.5"><Dot state={paused ? "idle" : "ok"} /><Icon className="size-4 shrink-0" /><span className="font-medium">{ABOUT[x].label}</span><span className="truncate text-soft">{paused ? "paused" : ABOUT[x].name(repo)}</span></span>
                {paused && <span className="ml-5 block text-sm text-soft">{ABOUT[x].paused}</span>}
              </span>
              <span className="flex gap-2">
                <button className="btn" disabled={s.off} aria-label={`${paused ? "Resume" : "Pause"} ${ABOUT[x].label}`} onClick={() => void s.change(paused ? "resume" : "pause", [x])}>{paused ? "Resume" : "Pause"}</button>
                <button className="btn text-bad" disabled={s.off} aria-label={`Remove from ${ABOUT[x].label}`} onClick={() => setRemoving(x)}>Remove</button>
              </span>
            </li>
          );
        })}
      </ul>
      {s.doing && <p role="status" className="mt-3 text-soft">{s.doing}</p>}
      <div className="mt-3 whitespace-pre-line"><Err>{s.error}</Err></div>
      {removing && <Remove repo={repo} linked={[removing]} close={() => setRemoving(null)} remove={(which) => (setRemoving(null), void s.change("remove", which))} />}
    </div>
  );
}
