import { Check, ChevronRight, Square, ThumbsDown, ThumbsUp, Undo2, X } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import type { Stage, TeamMember } from "../server/types.ts";
import { api, host, minutes, money, useAction, usePoll, useRunEvents, type LiveRepo, type Run, type RunEvent } from "./api.ts";
import { go } from "./App.tsx";
import { Dot, Err } from "./bits.tsx";
import { Composer, RouteTable } from "./Composer.tsx";
import { Files } from "./PromptBox.tsx";
import { Steer } from "./Steer.tsx";
import { Share } from "./Share.tsx";

const NAMES: Record<Stage, string> = { plan: "Plan", scaffold: "Set up", split: "Divide", team: "Team", build: "Build", check: "Check", commit: "Save to GitHub", database: "Database", hosting: "Hosting", deploy: "Deploy", live: "Live" };
const VERBS: Record<string, string> = { list_files: "Listed files", read_file: "Read", search: "Searched", write_file: "Wrote", edit_file: "Edited", delete_file: "Deleted", run_command: "Ran", check: "Checked with" };

/** Questions and plans don't build anything. */
export const stageName = (run: Run, s: Stage) => (run.mode === "ask" && s === "build" ? (run.plan ? "Write the plan" : "Answer") : run.mode === "ask" && s === "plan" ? "Size it up" : NAMES[s]);
/** One line for the latest thing a run did. */
export const stepLine = (e: RunEvent | null) => (e?.type === "tool" ? `${VERBS[e.data.name] ?? e.data.name} ${e.data.detail}` : e?.type === "stage" ? (e.data.stage === "build" ? "Getting started" : (e.data.detail ?? "")) : e?.type === "note" ? "Read what you added" : "");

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

export function RunView({ id, repo, onChange }: { id: string; repo?: LiveRepo; onChange: () => void }) {
  const { data, reload } = usePoll<{ run: Run | null }>(`/api/runs/${id}`, 2500);
  const events = useRunEvents(id, () => (void reload(), onChange()));
  const { lead, members } = useMemo(() => group(events), [events]);
  const [tab, setTab] = useState<"work" | "changes">("work");
  const { busy, error, act } = useAction();
  const end = useRef<HTMLDivElement>(null);
  const run = data?.run;
  const running = run?.state === "running";

  // Follow the output only while the reader is already at the bottom.
  useEffect(() => {
    if (running && window.innerHeight + window.scrollY > document.body.scrollHeight - 260) end.current?.scrollIntoView({ block: "end" });
  }, [lead, running]);

  if (!run) return <p className="text-soft">{data ? "That run no longer exists." : "Loading…"}</p>;
  const passed = new Set(events.flatMap((e) => (e.type === "stage" ? [e.data.stage] : [])));
  const at = run.stages.indexOf(run.stage!);
  const elapsed = ((run.finishedAt ?? Date.now()) - run.startedAt) / 60_000;

  return (
    <article>
      <header>
        {repo && <a href={`#/repo/${repo.id}`} className="link text-soft">{repo.name}</a>}
        <h1 className="mt-1 line-clamp-4 max-w-prose text-xl font-semibold whitespace-pre-wrap">{run.prompt || "Ship the current version"}</h1>
        {run.files && run.files.length > 0 && <div className="mt-3"><Files files={run.files} /></div>}
      </header>

      <div className="sticky top-0 z-10 -mx-2 mt-3 border-b border-line bg-bg px-2 py-3">
      <ol className="flex flex-wrap gap-x-1 gap-y-2" aria-label="Progress">
        {run.stages.map((s, i) => {
          const now = running && s === run.stage;
          const failed = run.state === "failed" && s === run.stage;
          const did = passed.has(s) && !now && !failed && (i <= at || run.state !== "running");
          return (
            <li key={s} aria-current={now ? "step" : undefined} className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-sm font-medium ${now ? "bg-go text-go-ink" : failed ? "bg-bad text-panel" : did ? "bg-sunk" : "text-soft"}`}>
              {now ? <span className="pulsing size-2 rounded-full bg-go-ink" /> : failed ? <X className="size-3.5" /> : did ? <Check className="size-3.5 text-ok" /> : null}
              {stageName(run, s)}
            </li>
          );
        })}
      </ol>

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-soft">
        {run.route && <span>{run.team ? `${run.team.length} agents led by ` : ""}{run.route.chosen.label}, {run.route.chosen.effort} effort</span>}
        <span>{minutes(elapsed)}</span>
        <span>{run.route?.chosen.provider === "chatgpt" && run.cost === 0 ? "On your ChatGPT plan" : money(run.cost)}</span>
        {run.changed.length > 0 && <span>{run.changed.length} {run.changed.length === 1 ? "file" : "files"} changed</span>}
        <span className="ml-auto flex gap-2">
          {running && <button className="btn text-ink" disabled={busy} onClick={() => void act(() => api("POST", `/api/runs/${id}/stop`))}><Square className="size-3.5" /> Stop</button>}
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

      {run.url && repo && !running && <div className="mt-5"><Share repoId={repo.id} url={run.url} /></div>}
      {!running && run.needs.some((n) => ["vercel", "neon", "fly", "github"].includes(n)) && (
        <p className="mt-5 rounded-md border border-line bg-panel px-4 py-3">
          The app is built but not online yet. Connect {run.needs.filter((n) => n !== "secrets").map((n) => ({ vercel: "Vercel", neon: "Neon", fly: "Fly.io", github: "GitHub" })[n]).filter(Boolean).join(" and ")} in <a href="#/settings" className="link font-medium">Settings</a>, then press Ship on the repo's page.
        </p>
      )}

      {run.snapshot && (
        <div className="mt-6 flex gap-5 border-b border-line" role="tablist">
          {(["work", "changes"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className="-mb-px border-b-2 border-transparent pb-2 font-medium text-soft aria-selected:border-ink aria-selected:text-ink">{t === "work" ? "Work" : "Changes"}</button>
          ))}
        </div>
      )}
      {tab === "changes" ? <Diff id={id} version={run.after} /> : (
        <div className="mt-5 space-y-4" aria-live="off">
          <Blocks blocks={lead} team={<Team members={run.team ?? []} blocks={members} live={running} />} />
          {running && run.stage !== "team" && <p className="flex items-center gap-2 text-soft"><span className="pulsing size-2 rounded-full bg-ink" />{stageName(run, run.stage ?? "plan")}…</p>}
          {!running && run.next && <p><a href={`#/run/${run.next}`} className="link font-medium">What you added near the end carried on as its own request</a></p>}
          <div ref={end} />
        </div>
      )}
      {running && run.mode !== "ship" && <div className="mt-8"><Steer run={run} onChange={reload} /></div>}
      {!running && repo && run.mode !== "ship" && !run.next && (
        <div className="mt-8 border-t border-line pt-6">
          {run.plan && run.state === "succeeded" && (
            <p className="mb-5"><button className="btn-go" disabled={busy || repo.busy} onClick={() => void act(async () => {
              const { run: next } = await api<{ run: Run }>("POST", "/api/runs", { mode: "edit", repoId: repo.id, prompt: run.prompt, files: run.files?.map((f) => f.id), follows: run.id });
              onChange();
              go(`/run/${next.id}`);
            })}>Carry out this plan</button></p>
          )}
          <Composer mode="edit" repoId={repo.id} first={run.plan ? "plan" : run.mode === "ask" ? "ask" : "change"} follows={run.plan && run.summary ? run.id : undefined} placeholder={run.plan ? "Change something in the plan" : "Follow up"} disabled={repo.busy ? "Something else is running in this repo. You can send the next request when it finishes." : undefined} onRun={(r) => (onChange(), go(`/run/${r.id}`))} />
        </div>
      )}
    </article>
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
  if (e.type === "stage") return <h3 className="pt-2 font-semibold">{e.data.stage === "build" ? e.data.detail : `${NAMES[e.data.stage]}: ${e.data.stage === "live" ? host(e.data.detail!) : e.data.detail}`}</h3>;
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
