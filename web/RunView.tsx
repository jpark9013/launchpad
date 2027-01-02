import { ArrowLeft, Bug, ChevronRight, Rocket, ThumbsDown, ThumbsUp, Undo2, Play } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { onPlan, PLANS } from "../server/plans.ts";
import type { TeamMember } from "../server/types.ts";
import { api, minutes, money, useAction, usePoll, useRunEvents, type LiveRepo, type Run, type RunEvent } from "./api.ts";
import { go } from "./App.tsx";
import { stuck } from "./AppList.tsx";
import { Dot, Err, Markdown, Stop } from "./bits.tsx";
import { Flow } from "./Flow.tsx";
import { partOf, stageName, triesToShip } from "./steps.ts";
import { Composer, RouteTable } from "./Composer.tsx";
import { Files } from "./PromptBox.tsx";
import { Steer } from "./Steer.tsx";
import { Share } from "./Share.tsx";

const VERBS: Record<string, string> = { list_files: "Listed files", read_file: "Read", search: "Searched", write_file: "Wrote", edit_file: "Edited", delete_file: "Deleted", run_command: "Ran", check: "Checked with", try: "Tried", look: "Looked at the app:", web_search: "Searched the web for" };

/** One line for the latest thing a run did. */
export const stepLine = (e: RunEvent | null) => (e?.type === "tool" ? `${VERBS[e.data.name] ?? e.data.name} ${e.data.detail}` : e?.type === "stage" ? (e.data.stage === "build" ? "Getting started" : (partOf(e.data.stage, e.data.detail) ?? "")) : e?.type === "note" ? "Read what you added" : "");

/** A row of tabs. It's one stop for the Tab key, and arrow keys move along it. */
export function Tabs<T extends string>({ tabs, tab, set, className = "" }: { tabs: readonly T[]; tab: T; set: (t: T) => void; className?: string }) {
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.indexOf(tab);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const n = (to + tabs.length) % tabs.length;
    set(tabs[n]);
    (e.currentTarget.children[n] as HTMLElement).focus();
  };
  return (
    <div className={`tabs ${className}`} onWheel={(e) => void (e.currentTarget.scrollLeft += e.deltaY)}>
      <div className="flex w-max gap-5" role="tablist" onKeyDown={key}>
        {tabs.map((t) => <button key={t} role="tab" aria-selected={tab === t} tabIndex={tab === t ? 0 : -1} className="tab" onClick={(e) => (set(t), e.currentTarget.scrollIntoView({ block: "nearest", inline: "center" }))}>{t}</button>)}
      </div>
    </div>
  );
}

/** Keeps the newest in view for a reader who's at the bottom, and leaves everyone else where they are. `open` starts a pane there. */
export function useFollow(on: boolean, open = false) {
  const inner = useRef<HTMLDivElement>(null);
  const end = useRef(open);
  useEffect(() => {
    const el = inner.current;
    if (!on || !el) return;
    const pane = el.closest("[data-scroll]");
    // On a narrow screen the whole page scrolls instead, and opens at its top.
    const box = () => (pane && getComputedStyle(pane).overflowY === "auto" ? pane : document.scrollingElement!);
    if (box() !== pane) end.current = false;
    let was = 0;
    const look = () => {
      if (!el.clientHeight) return; // behind another tab
      const { scrollTop, clientHeight, scrollHeight } = box();
      // Only scrolling up leaves the bottom. More text arriving doesn't.
      if (scrollTop + clientHeight > scrollHeight - 40) end.current = true;
      else if (scrollTop < was) end.current = false;
      was = scrollTop;
    };
    look();
    document.addEventListener("scroll", look, { capture: true, passive: true });
    const watch = new ResizeObserver(() => {
      if (!el.clientHeight || !end.current) return;
      box().scrollTop = box().scrollHeight;
      was = box().scrollTop;
    });
    watch.observe(el);
    if (pane) watch.observe(pane);
    return () => (document.removeEventListener("scroll", look, { capture: true }), watch.disconnect());
  }, [on]);
  return { inner, toEnd: () => void (end.current = true) };
}

type Block =
  | { kind: "text"; key: number; text: string }
  | { kind: "tools"; key: number; items: Extract<RunEvent, { type: "tool" }>[] }
  | { kind: "log"; key: number; text: string }
  | { kind: "thinking"; key: number; text: string }
  | { kind: "event"; key: number; event: RunEvent }
  | { kind: "team"; key: number };

/** Turns events into blocks. Each teammate's events go to a list of its own, since they arrive interleaved. */
function group(events: RunEvent[]) {
  const lead: Block[] = [];
  const members = new Map<string, Block[]>();
  for (const e of events) {
    const agent = "agent" in e.data ? e.data.agent : undefined;
    let out = lead;
    if (agent) {
      if (!members.has(agent)) members.set(agent, []);
      out = members.get(agent)!;
    }
    const last = out.at(-1);
    if (e.type === "text") last?.kind === "text" ? (last.text += e.data.text) : out.push({ kind: "text", key: e.seq, text: e.data.text });
    else if (e.type === "log") last?.kind === "log" ? (last.text += `\n${e.data.text}`) : out.push({ kind: "log", key: e.seq, text: e.data.text });
    else if (e.type === "thinking") last?.kind === "thinking" ? (last.text += `\n\n${e.data.text}`) : out.push({ kind: "thinking", key: e.seq, text: e.data.text });
    else if (e.type === "tool") last?.kind === "tools" ? last.items.push(e) : out.push({ kind: "tools", key: e.seq, items: [e] });
    else if (e.type === "stage" && e.data.stage === "team") out.push({ kind: "event", key: e.seq, event: e }, { kind: "team", key: e.seq + 0.5 });
    else if (e.type === "notice" || e.type === "note" || e.type === "route" || (e.type === "stage" && e.data.detail)) out.push({ kind: "event", key: e.seq, event: e });
  }
  return { lead, members };
}

const Text = memo(({ text }: { text: string }) => <div className="prose-run max-w-prose"><Markdown>{text}</Markdown></div>);

function Fold({ label, children, tone }: { label: string; children: React.ReactNode; tone?: string }) {
  return (
    <details className="group">
      <summary className={`flex list-none items-start gap-1.5 ${tone ?? "text-soft"}`}><ChevronRight className="mt-1 size-4 shrink-0 group-open:rotate-90" /><span className="min-w-0 break-words">{label}</span></summary>
      <div className="mt-1.5 ml-5.5">{children}</div>
    </details>
  );
}
const Pre = ({ children }: { children: string }) => <pre className="max-h-80 overflow-auto rounded-md bg-sunk p-3 font-mono text-xs whitespace-pre-wrap">{children}</pre>;

const tokens = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))}k` : `${(n / 1e6).toFixed(1)}M`);

/** One run in full. `inThread` is the running one inside an app's conversation, which has its own prompt box. */
export function RunView({ id, repo, onChange, inThread }: { id: string; repo?: LiveRepo; onChange: () => void; inThread?: boolean }) {
  const { data, reload } = usePoll<{ run: Run | null }>(`/api/runs/${id}`, 2500);
  const events = useRunEvents(id, () => (void reload(), onChange()));
  const { lead, members } = useMemo(() => group(events), [events]);
  const [tab, setTab] = useState<"Work" | "Changes">("Work");
  const { busy, error, act } = useAction();
  const run = data?.run;
  const running = run?.state === "running";
  const { inner } = useFollow(running && !inThread); // the conversation does its own following

  if (!run) return <p className="text-soft">{data ? "That run no longer exists." : "Loading…"}</p>;
  const elapsed = ((run.finishedAt ?? Date.now()) - run.startedAt) / 60_000;

  return (
    <article ref={inner}>
      {!inThread && <header>
        <a href={repo ? `#/repo/${repo.id}` : "#/"} className="btn"><ArrowLeft className="size-4" /> {repo ? `Back to ${repo.name}` : "All apps"}</a>
        <h1 className="mt-4 line-clamp-4 max-w-prose text-xl font-semibold whitespace-pre-wrap">{run.prompt || "Ship the current version"}</h1>
        {run.files && run.files.length > 0 && <div className="mt-3"><Files files={run.files} /></div>}
      </header>}

      {run.pull && <p className="mt-4"><a className="btn-go" href={run.pull} target="_blank" rel="noreferrer">Look over the fix on GitHub</a></p>}
      <div role="group" aria-label="Run details" className={`sticky top-0 z-10 border-b border-line bg-bg py-2 ${inThread ? "" : "mt-3"}`}>
      {/* In an app, the steps and Stop are across the top of its page. */}
      {!repo && (
        <div className="flex flex-wrap items-start gap-x-4 gap-y-2 pt-1 pb-3">
          <div className="min-w-0 flex-1 max-sm:basis-full"><Flow run={run} /></div>
          {running && <Stop id={id} again={reload} />}
        </div>
      )}

      <div className="flex min-h-(--tall) flex-wrap items-center gap-x-5 gap-y-1 text-soft">
        {run.auto && <span>{run.auto === "review" ? "Reviewer" : "Auto-debug"}</span>}
        {run.route && <span>{run.team ? `${run.team.length} agents led by ` : ""}{run.route.chosen.label}, {run.route.chosen.effort} effort</span>}
        <span>{minutes(elapsed)}</span>
        <span>{run.route && onPlan(run.route.chosen.provider) && run.cost === 0 ? `On your ${PLANS[run.route.chosen.provider]}` : money(run.cost)}</span>
        {run.tokensIn > 0 && <span title="Text read from the provider's cache costs about a tenth of the usual, on a plan as well">{tokens(run.tokensIn)} tokens read{run.tokensCached ? `, ${Math.round((run.tokensCached / run.tokensIn) * 100)}% from cache` : ""}</span>}
        {run.changed.length > 0 && <span>{run.changed.length} {run.changed.length === 1 ? "file" : "files"} changed</span>}
        <span className="flex gap-2 sm:ml-auto">
          {!running && run.mode === "edit" && run.changed.length > 0 && !run.undone && (
            <button className="btn text-ink" disabled={busy} onClick={() => void act(async () => {
              const r = await api<{ run: Run | null }>("POST", `/api/runs/${id}/undo`);
              onChange();
              r.run ? go(`/run/${r.run.id}`) : await reload();
            })}><Undo2 className="size-4" /> Undo changes</button>
          )}
          {!running && run.route && !run.feedback && run.mode !== "ask" && (
            <>
              <button className="btn px-2.5 text-ink" aria-label="Good result" title="Good result. Teaches the model picker." onClick={() => void act(async () => (await api("POST", `/api/runs/${id}/rate`, { feedback: "good" }), await reload()))}><ThumbsUp className="size-4" /></button>
              <button className="btn px-2.5 text-ink" aria-label="Poor result" title="Poor result. Teaches the model picker." onClick={() => void act(async () => (await api("POST", `/api/runs/${id}/rate`, { feedback: "bad" }), await reload()))}><ThumbsDown className="size-4" /></button>
            </>
          )}
          {run.undone && <span>Undone</span>}
        </span>
      </div>
      </div>
      <Err>{error}</Err>

      <Then run={run} repo={repo} onChange={onChange} />
      <Tried run={run} />

      {run.snapshot && <Tabs className="mt-4" tabs={["Work", "Changes"]} tab={tab} set={setTab} />}
      {tab === "Changes" ? <Diff id={id} version={run.after} /> : (
        <div className="mt-5 space-y-4" aria-live="off">
          <Blocks blocks={lead} team={<Team members={run.team ?? []} blocks={members} live={running} />} />
          {running && run.stage !== "team" && <p className="flex items-center gap-2 text-soft"><span className="pulsing size-2 rounded-full bg-ink" />{run.waiting ? "Waiting" : stageName(run, run.stage ?? "plan")}…</p>}
          {!running && run.next && <p><a href={`#/run/${run.next}`} className="link font-medium">{run.state === "cancelled" ? "It carried on here" : "What you added near the end carried on as its own request"}</a></p>}
        </div>
      )}
      {running && !inThread && run.mode !== "ship" && <div className="mt-8"><Steer run={run} onChange={reload} /></div>}
      {!running && repo && run.mode !== "ship" && !run.next && (
        <div className="mt-8 border-t border-line pt-6">
          <Composer mode="edit" repoId={repo.id} thread={run.thread} first={run.plan ? "plan" : run.mode === "ask" ? "ask" : "change"} follows={run.plan && run.summary ? run.id : undefined} placeholder={run.plan ? "Change something in the plan" : "Follow up"} disabled={repo.busy ? "Something else is running in this repo. You can send the next request when it finishes." : undefined} onRun={(r) => (onChange(), go(`/run/${r.id}`))} />
        </div>
      )}
    </article>
  );
}

/** What a finished run leaves to do: open the app, debug it, ship it, or carry out its plan. What it still needs connected is said at the top of the page. */
export function Then({ run, repo, onChange }: { run: Run; repo?: LiveRepo; onChange: () => void }) {
  const { busy, error, act } = useAction();
  const { waiting } = run;
  const weaker = waiting?.weaker && !run.next && (run.state === "running" || (run.state === "failed" && !repo?.busy)) && (
    <Next text={`${waiting.why}. ${run.state === "running" ? "It carries on by itself then." : "Continue picks it up again after that."} ${waiting.weaker.label} could go on now, and is about ${Math.round(waiting.weaker.success * 100)}% likely to manage it.`} button="Use a weaker model now" quiet busy={busy} onClick={() => void act(async () => {
      await api("POST", `/api/runs/${run.id}/weaker`);
      onChange();
    })} />
  );
  if (run.state === "running") return <>{weaker || (waiting && <p className="mt-5 rounded-md border border-line bg-panel px-4 py-3">{waiting.why}. {waiting.until ? "It carries on by itself then." : "It starts by itself after that."}</p>)}<Err>{error}</Err></>;
  const held = run.state === "failed" && Boolean(run.trial?.broken.length);
  // Once it got as far as shipping, the work is done and Ship or Debug is what's left.
  const unfinished = (run.state === "cancelled" || run.state === "failed") && run.mode !== "ship" && !run.auto && !run.next && !run.dropped && !triesToShip(run) && !repo?.busy && (
    <Next text={held ? "It works, apart from what's listed below. Continue has another go at that." : run.changed.length > 0 && !run.undone ? "Continue finishes this request, starting from the files as they are now." : "Continue picks this request up again."} button={<><Play className="size-4" /> Continue</>} busy={busy} onClick={() => void act(async () => {
      const next = (await api<{ run: Run }>("POST", `/api/runs/${run.id}/continue`)).run;
      onChange();
      go(repo ? `/repo/${repo.id}` : `/run/${next.id}`);
    })} />
  );
  if (!repo) return <>{weaker}{unfinished}<Err>{error}</Err></>;
  const send = (body: object, first?: () => Promise<unknown>) => void act(async () => {
    await first?.();
    await api("POST", "/api/runs", { repoId: repo.id, thread: run.thread, prompt: "", ...body });
    onChange();
    go(`/repo/${repo.id}`);
  });
  const leave = () => api("POST", `/api/runs/${run.id}/leave`);
  const dirty = repo.status?.dirty ?? 0;
  return (
    <>
      {run.url && <div className="mt-5"><Share repoId={repo.id} url={run.url} /></div>}
      {weaker}
      {unfinished}
      {held && !run.next && !repo.busy && !run.undone && !repo.paused?.length && repo.unfinished < 2 && <Next text="Or put it online the way it is." button={<><Rocket className="size-4" /> Ship anyway</>} quiet busy={busy} onClick={() => send({ mode: "ship" }, leave)} />}
      {unfinished && !held && !repo.self && run.mode !== "ask" && !run.undone && (
        <Next text={run.changed.length > 0 ? "Or leave it out, so the app can be shipped. What it changed so far stays in the folder and ships too, unless you undo it." : "Or leave it out, so the app can be shipped without it."} button="Leave it out" quiet busy={busy} onClick={() => void act(async () => (await leave(), onChange()))} />
      )}
      {!repo.busy && !stuck(repo) && run.state === "failed" && run.mode === "ship" && (
        <Next text="Debug tries the deploy again, reads the log if it still fails, and fixes the cause." button={<><Bug className="size-4" /> Debug</>} busy={busy} onClick={() => send({ mode: "ship", prompt: DEBUG, debug: true })} />
      )}
      {!repo.busy && !stuck(repo) && !repo.autoShip && run.mode === "edit" && run.state === "succeeded" && run.changed.length > 0 && !run.undone && dirty > 0 && (
        <Next text={`These changes are only in the folder so far. Ship commits all ${dirty} changed ${dirty === 1 ? "file" : "files"} in it${repo.analysis?.automatic || repo.host ? " and puts them online" : " and pushes them"}.`} button={<><Rocket className="size-4" /> Ship</>} busy={busy} onClick={() => send({ mode: "ship" })} />
      )}
      {run.plan && run.state === "succeeded" && !/^nothing worth changing/i.test(run.summary ?? "") && (
        <Next text="Nothing has changed yet. Reply below to adjust the plan." button="Carry out this plan" busy={busy || repo.busy} onClick={() => send({ mode: "edit", prompt: run.prompt, files: run.files?.map((f) => f.id), follows: run.id })} />
      )}
      <Err>{error}</Err>
    </>
  );
}
export const DEBUG = "Find out why it isn't working, and fix it";

/** The one thing most likely wanted now, with what it does. */
const Next = ({ text, button, busy, quiet, onClick }: { text: string; button: React.ReactNode; busy: boolean; /** Not the likeliest choice. */ quiet?: boolean; onClick: () => void }) => (
  <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-line bg-panel px-4 py-3">
    <p className="min-w-0 flex-1 basis-72">{text}</p>
    <button className={quiet ? "btn" : "btn-go"} disabled={busy} onClick={onClick}>{button}</button>
  </div>
);

/** What using the app turned up before it went online, and how it looked. */
export function Tried({ run }: { run: Run }) {
  const { trial } = run;
  const [gone, setGone] = useState(false);
  if (!trial || run.state === "running") return null;
  const list = (title: string, items: string[]) => items.length > 0 && (
    <><h3 className="mt-3 font-medium">{title}</h3><ul className="mt-1 max-w-prose list-disc space-y-1.5 pl-5">{items.map((t) => <li key={t} className="break-words">{t}</li>)}</ul></>
  );
  return (
    <section aria-label="Tried out" className="mt-5 rounded-md border border-line bg-panel px-4 py-3">
      <h2 className="font-semibold">{trial.broken.length ? "Trying it out found something broken" : "It was tried out and works"}</h2>
      {trial.by && <p className="text-soft">{trial.by} used it{trial.score !== null && ` and gives it ${trial.score} out of 10`}.</p>}
      {list("Still broken", trial.broken)}
      {list("Could be better", trial.taste)}
      {!gone && <div className="mt-3 flex items-end gap-3">{(["phone", "desktop"] as const).map((s) => <a key={s} href={`/api/runs/${run.id}/shots/${s}`} target="_blank" rel="noreferrer"><img src={`/api/runs/${run.id}/shots/${s}`} alt={`The first screen on a ${s}`} className="h-44 rounded border border-line" onError={() => setGone(true)} /></a>)}</div>}
    </section>
  );
}

function Blocks({ blocks, team }: { blocks: Block[]; team?: React.ReactNode }) {
  return blocks.map((b) =>
    b.kind === "text" ? <Text key={b.key} text={b.text} /> :
    b.kind === "thinking" ? <Fold key={b.key} label="Reasoning"><Text text={b.text} /></Fold> :
    b.kind === "log" ? <Fold key={b.key} label={b.text.trim().split("\n").at(-1)!.slice(0, 140) || "Output"}><Pre>{b.text}</Pre></Fold> :
    b.kind === "tools" ? (
      <ul key={b.key} className="space-y-1">
        {b.items.map((t) => {
          const label = `${VERBS[t.data.name] ?? t.data.name} ${t.data.detail}`;
          return <li key={t.seq} className="font-mono text-[13px]">{t.data.output ? <Fold label={label} tone={t.data.ok ? undefined : "text-bad"}><Pre>{t.data.output}</Pre></Fold> : <span className={`ml-5.5 block break-words ${t.data.ok ? "text-soft" : "text-bad"}`}>{label}</span>}</li>;
        })}
      </ul>
    ) :
    b.kind === "team" ? <div key={b.key}>{team}</div> : <EventLine key={b.key} e={b.event} />,
  );
}

/** What an agent is doing right now, in a few words. */
function latest(blocks: Block[] = []) {
  const b = blocks.at(-1);
  if (b?.kind === "tools") return `${VERBS[b.items.at(-1)!.data.name] ?? b.items.at(-1)!.data.name} ${b.items.at(-1)!.data.detail}`;
  return b?.kind === "text" ? (b.text.trim().split("\n").at(-1) ?? "") : b ? "Thinking" : "Starting";
}

function Team({ members, blocks, live }: { members: TeamMember[]; blocks: Map<string, Block[]>; live: boolean }) {
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
      {members.map((m) => {
        const working = m.state === "working" && live;
        return (
          <li key={m.id}>
            <details className="group">
              <summary className="flex list-none items-center gap-3 px-4 py-3">
                <Dot state={m.state === "done" ? "ok" : m.state === "failed" ? "bad" : working ? "busy" : "idle"} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-3"><span className="font-semibold">{m.name}</span><span className="text-sm text-soft">{m.model}</span></span>
                  <span className={`block truncate ${m.state === "failed" ? "text-bad" : "text-soft"}`}>
                    {working ? latest(blocks.get(m.id)) : m.state === "failed" ? `Didn't finish: ${m.summary}` : m.state === "done" ? (m.files.length ? `Done. ${m.files.length} ${m.files.length === 1 ? "file" : "files"} changed` : "Done") : "Stopped"}
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-soft group-open:rotate-90" />
              </summary>
              <div className="space-y-4 border-t border-line px-4 py-4">
                <p className="max-w-prose whitespace-pre-wrap text-soft">{m.task}</p>
                <Blocks blocks={blocks.get(m.id) ?? []} />
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

function EventLine({ e }: { e: RunEvent }) {
  if (e.type === "route") return <Fold label={`Chose ${(e.data.agents ?? 1) > 1 ? `${e.data.agents} agents led by ` : ""}${e.data.chosen.label}, ${e.data.chosen.effort} effort. ${e.data.manual ? "" : "Why?"}`} tone="font-medium"><RouteTable route={e.data} /></Fold>;
  if (e.type === "note") return (
    <div className="max-w-prose space-y-2 rounded-md border border-ink/40 bg-panel px-4 py-2.5">
      <p className="text-sm text-soft">{e.data.kind === "edit" ? "You changed the request" : "You added"}</p>
      {e.data.text && <p className="break-words whitespace-pre-wrap">{e.data.text}</p>}
      <Files files={e.data.files ?? []} />
    </div>
  );
  if (e.type === "stage") return <h3 className="pt-2 font-semibold">{e.data.stage === "build" ? e.data.detail : partOf(e.data.stage, e.data.detail)}</h3>;
  if (e.type === "notice") return <p className={`max-w-prose rounded-md border border-line bg-panel px-4 py-2.5 break-words whitespace-pre-wrap ${e.data.tone === "error" ? "font-medium text-bad" : ""}`}>{e.data.text}</p>;
  return null;
}

function Diff({ id, version }: { id: string; version: string | null }) {
  const [diff, setDiff] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ diff: string }>("GET", `/api/runs/${id}/diff`).then((d) => setDiff(d.diff), (e) => setError(e.message));
  }, [id, version]);
  if (error) return <div className="mt-5"><Err>{error}</Err></div>;
  if (diff === null) return <p className="mt-5 text-soft">Loading…</p>;
  if (!diff) return <p className="mt-5 text-soft">No files changed.</p>;
  const files = diff.split(/^(?=diff --git )/m).filter(Boolean);
  return (
    <div className="mt-5 space-y-3">
      {files.map((f, i) => {
        const lines = f.split("\n");
        const name = /^diff --git a\/.* b\/(.*)$/.exec(lines[0])?.[1] ?? "File";
        const body = lines.slice(Math.max(1, lines.findIndex((l) => l.startsWith("@@"))));
        const plus = body.filter((l) => l.startsWith("+")).length;
        const minus = body.filter((l) => l.startsWith("-")).length;
        return (
          <details key={name + i} open={files.length <= 6} className="overflow-hidden rounded-lg border border-line bg-panel">
            <summary className="flex gap-3 px-4 py-2 font-mono text-[13px]"><span className="min-w-0 flex-1 truncate">{name}</span><span className="text-ok">+{plus}</span><span className="text-bad">−{minus}</span></summary>
            <pre className="overflow-x-auto border-t border-line py-2 font-mono text-xs leading-5">
              {body.slice(0, 1500).map((l, j) => <div key={j} className={`px-4 ${l[0] === "+" ? "bg-ok/12" : l[0] === "-" ? "bg-bad/12" : l.startsWith("@@") ? "text-soft" : ""}`}>{l || " "}</div>)}
            </pre>
          </details>
        );
      })}
    </div>
  );
}
