import { useState } from "react";
import { api, useAction, type HostedService, type LiveRepo } from "./api.ts";
import { Dot, Err } from "./bits.tsx";

const ABOUT: Record<HostedService, { label: string; name: (r: LiveRepo) => string | null | undefined; paused: string; loses: (r: LiveRepo) => string }> = {
  vercel: { label: "Vercel", name: (r) => r.vercelProjectId && "website", paused: "Visitors see a page saying it's paused.", loses: () => "The Vercel project: the website goes offline, with its past deployments, settings and domain connections" },
  fly: { label: "Fly.io", name: (r) => r.flyApp, paused: "It's stopped. Only its storage is charged for.", loses: (r) => `The Fly.io app ${r.flyApp}: the program stops, and everything it has stored is deleted` },
  neon: { label: "Neon", name: (r) => r.neonProjectId && "database", paused: "The data is kept, and nothing can connect to it.", loses: () => "The Neon database: every account and all data in it" },
  github: { label: "GitHub", name: (r) => r.github, paused: "It's archived: readable, but nothing can be pushed.", loses: (r) => `The GitHub repo ${r.github}: its history, issues, releases, and any branch that isn't also in your folder` },
};
const ALL = Object.keys(ABOUT) as HostedService[];

export function Services({ repo, again }: { repo: LiveRepo; again: () => Promise<void> }) {
  const { busy, error, act } = useAction();
  const [doing, setDoing] = useState("");
  const linked = ALL.filter((s) => ABOUT[s].name(repo));
  const isPaused = (s: HostedService) => Boolean(repo.paused?.includes(s));
  const running = linked.filter((s) => !isPaused(s));

  const change = (action: "pause" | "resume" | "remove", services: HostedService[]) => {
    if (action === "remove" && !confirm(`Permanently delete this for ${repo.name}? It can't be undone.\n\n${services.map((s) => `• ${ABOUT[s].loses(repo)}`).join("\n")}\n\nThe folder on this computer stays.`)) return;
    setDoing({ pause: "Pausing…", resume: "Resuming…", remove: "Removing…" }[action]);
    void act(async () => {
      try {
        const { failed } = await api<{ failed: { service: HostedService; error: string }[] }>("POST", `/api/repos/${repo.id}/services`, { action, services, ...(action === "remove" ? { confirm: repo.name } : {}) });
        if (failed.length) throw new Error(failed.map((f) => `Couldn't ${action} ${ABOUT[f.service].label}: ${f.error}`).join("\n"));
      } finally {
        setDoing("");
        await again();
      }
    });
  };

  if (!linked.length) return <p className="text-soft">This repo isn't on any service yet. Press Ship to put it on GitHub and online.</p>;
  const off = busy || repo.busy;
  return (
    <div className="max-w-2xl">
      <p className="max-w-prose text-soft">Pausing takes it offline and keeps everything, and nothing ships until you resume. Removing deletes it from the service for good.</p>
      <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-panel">
        {linked.map((s) => (
          <li key={s} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
            <span className="min-w-0 flex-1 basis-56">
              <span className="flex items-center gap-2.5"><Dot state={isPaused(s) ? "idle" : "ok"} /><span className="font-medium">{ABOUT[s].label}</span><span className="truncate text-soft">{isPaused(s) ? "paused" : ABOUT[s].name(repo)}</span></span>
              {isPaused(s) && <span className="ml-5 block text-sm text-soft">{ABOUT[s].paused}</span>}
            </span>
            <span className="flex gap-2">
              <button className="btn" disabled={off} aria-label={`${isPaused(s) ? "Resume" : "Pause"} ${ABOUT[s].label}`} onClick={() => change(isPaused(s) ? "resume" : "pause", [s])}>{isPaused(s) ? "Resume" : "Pause"}</button>
              <button className="btn text-bad" disabled={off} aria-label={`Remove from ${ABOUT[s].label}`} onClick={() => change("remove", [s])}>Remove</button>
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {running.length > 0 && <button className="btn" disabled={off} onClick={() => change("pause", running)}>Pause everything</button>}
        {running.length < linked.length && <button className="btn" disabled={off} onClick={() => change("resume", linked.filter(isPaused))}>Resume everything</button>}
        <button className="btn text-bad" disabled={off} onClick={() => change("remove", linked)}>Remove from every service</button>
        {doing && <span role="status" className="text-soft">{doing}</span>}
      </div>
      <div className="mt-3 whitespace-pre-line"><Err>{error}</Err></div>
    </div>
  );
}
