import { Bug, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import type { HostedService } from "../server/types.ts";
import { ago, api, minutes, useAction, usePoll, type LiveRepo, type Run } from "./api.ts";
import { go } from "./App.tsx";
import { stuck } from "./AppList.tsx";
import { Dot, Err, Stop } from "./bits.tsx";
import { Flow } from "./Flow.tsx";
import { DEBUG } from "./RunView.tsx";
import { lineOf, outcomeOf, SERVICES, stripRun, triesToShip } from "./steps.ts";

/** Where the work on an app stands, across the top of its page: from the plan to each service it goes to. */
export function DeployStrip({ repo, runs, runId, again }: { repo: LiveRepo; runs: Run[]; /** The run being looked at, if it's a particular one. */ runId?: string; again: () => Promise<void> }) {
  const near = runs.find((r) => r.id === runId);
  const far = usePoll<{ run: Run | null }>(runId && !near ? `/api/runs/${runId}` : null, 5000).data?.run;
  const asked = near ?? far;
  const kept = stripRun(runs, asked);
  // Asked for again and again, not streamed: a browser keeps six connections at most, and four chats can be open.
  const fresh = usePoll<{ run: Run | null }>(kept?.state === "running" ? `/api/runs/${kept.id}` : null, 1500).data?.run;
  const run = stripRun(runs, asked, fresh);
  const over = kept?.state === "running" && run?.state !== "running";
  useEffect(() => void (over && again()), [over]);
  return run ? <Strip key={run.id} run={run} repo={repo} chosen={run.id === runId} again={again} /> : null;
}

function Strip({ run, repo, chosen, again }: { run: Run; repo: LiveRepo; chosen: boolean; again: () => Promise<void> }) {
  const { busy, error, act } = useAction();
  const [open, setOpen] = useState<boolean | null>(null);
  const running = run.state === "running";
  const { tone, said, to } = outcomeOf(run, repo);
  const connect = run.needs.filter((n): n is HostedService => Object.hasOwn(SERVICES, n));
  const secrets = run.needs.includes("secrets");
  // A deploy that went well takes one line, and the rest of it a click.
  const fine = tone === "ok" && !connect.length && !secrets;
  const shown = !fine || (open ?? chosen);
  const took = minutes(((run.finishedAt ?? Date.now()) - run.startedAt) / 60_000);
  const debug = () => act(async () => {
    await api("POST", "/api/runs", { mode: "ship", repoId: repo.id, prompt: DEBUG, debug: true });
    await again();
    if (chosen) go(`/repo/${repo.id}`);
  });
  return (
    <section aria-label="Deployment" className="@container shrink-0 border-b border-line px-5 py-3">
      {fine && (
        <button className="flex w-full min-w-0 items-center gap-2.5 text-left" aria-expanded={shown} onClick={() => setOpen(!shown)}>
          <Dot state={tone} />
          <span className="min-w-0 truncate"><span className="font-medium">{said}</span> <span className="text-soft">{ago(run.finishedAt ?? run.startedAt)}{to && ` to ${to}`}</span></span>
          {run.commit && <span className="font-mono text-sm text-soft">{run.commit.slice(0, 7)}</span>}
          <ChevronRight className={`ml-auto size-4 shrink-0 text-soft ${shown ? "rotate-90" : ""}`} />
        </button>
      )}
      {shown && (
        // Stop is level with the steps. In a narrow strip they need the whole width, and it's at the end of the line below.
        <div className={`flex flex-wrap items-start gap-x-8 gap-y-3 @lg:flex-nowrap ${fine ? "mt-4" : ""}`}>
          <div className="contents min-w-0 flex-1 flex-wrap items-center gap-x-8 gap-y-3 @lg:flex">
            <div className="min-w-0 @max-lg:basis-full"><Flow run={run} repo={repo} line={false} /></div>
            <div className="min-w-0 flex-1 basis-56 space-y-2 @max-lg:basis-0">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                {!fine && <p className={`min-w-0 font-medium break-words ${run.state === "failed" ? "text-bad" : ""}`}>{lineOf(run) || said}</p>}
                <span className="text-soft">{running ? took : `${fine ? "" : `${ago(run.finishedAt ?? run.startedAt)}, `}took ${took}`}</span>
                {!chosen && <a className="btn-link" href={`#/run/${run.id}`}>Show the work</a>}
                {run.state === "failed" && triesToShip(run) && !repo.busy && !stuck(repo) && !(chosen && run.mode === "ship") && <button className="btn" disabled={busy} title="Tries the deploy again, reads the log if it still fails, and fixes the cause" onClick={() => void debug()}><Bug className="size-4" /> Debug</button>}
              </div>
              {!running && run.error && <p className={`line-clamp-3 max-w-prose break-words whitespace-pre-wrap ${run.state === "failed" ? "text-bad" : "text-soft"}`}>{run.error}</p>}
              {!running && run.mode === "ship" && run.summary && <p className="line-clamp-4 max-w-prose break-words whitespace-pre-wrap">{run.summary}</p>}
              {connect.length > 0 && <p className="max-w-prose">Connect {connect.map((id, i) => (
                <span key={id}>{i > 0 && " and "}<a className="link font-medium" href={id === "github" ? "#/settings/accounts" : "#/settings/marketplace/" + id}>{SERVICES[id]}</a></span>
              ))}, then press Ship.</p>}
              {secrets && <p className="max-w-prose">Some secrets it needs aren't set. Add them under Secrets, then press Ship.</p>}
              {run.needs.includes("manual-host") && repo.analysis && repo.analysis.target !== "none" && <p className="max-w-prose text-soft">{repo.analysis.title} is the right host for this one, and that part is by hand. The steps are under Deploy.</p>}
              <Err>{error}</Err>
            </div>
          </div>
          {running && <Stop id={run.id} again={again} />}
        </div>
      )}
    </section>
  );
}
