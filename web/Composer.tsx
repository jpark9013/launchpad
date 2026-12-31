import { ArrowUp, ChevronDown, ClipboardList, Hammer, MessageSquare } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { onPlan } from "../server/plans.ts";
import type { Setup, Choice, Effort, Mode, Provider } from "../server/types.ts";
import { api, minutes, money, useAction, type ModelInfo, type Priority, type Route, type Run } from "./api.ts";
import { Err } from "./bits.tsx";
import { chatKey } from "./drafts.ts";
import type { Start } from "./Templates.tsx";
import { SetupReview } from "./Marketplace.tsx";
import { PromptBox, useDraft, type BuiltIn } from "./PromptBox.tsx";

const Templates = lazy(() => import("./Templates.tsx").then((m) => ({ default: m.Templates })));

const PRIORITIES: [Choice, string][] = [["auto", "Auto"], ["balanced", "Balanced"], ["quality", "Best result"], ["cheap", "Lowest cost"], ["fast", "Fastest"]];
const AIM: Record<Priority, string> = { balanced: "a balance of quality, cost and speed", quality: "the best result", cheap: "the lowest cost", fast: "speed" };

const EFFORTS: Record<Effort, string> = { low: "Low effort", medium: "Medium effort", high: "High effort", xhigh: "Very high effort", max: "Highest effort" };

type Doing = "change" | "plan" | "ask";
const DOING: Record<Doing, { label: string; icon: typeof Hammer; go: string; hint: string }> = {
  change: { label: "Build", icon: Hammer, go: "Make the change", hint: "Add a dark mode toggle to the header" },
  plan: { label: "Plan", icon: ClipboardList, go: "Make a plan", hint: "Let people share a list with a link. Plan it first." },
  ask: { label: "Ask", icon: MessageSquare, go: "Ask", hint: "How does the scoring work?" },
};
const COMMANDS: BuiltIn[] = [
  { name: "change", about: "Change the code" },
  { name: "plan", about: "Get a plan to approve before anything changes" },
  { name: "ask", about: "Ask a question; nothing changes" },
  { name: "review", about: "Look for bugs in the changes that aren't committed yet" },
  { name: "ship", about: "Push to GitHub and put it online" },
];
const REVIEW = "Review the changes in this repo that aren't committed yet, or the latest ones if everything is. Look for bugs, security problems and anything left unfinished. List what you find, worst first, with file and line. If it's sound, say so.";

/** `follows` is the plan this continues; `first` is what it starts out set to. */
export function Composer({ mode, repoId, thread, disabled, onRun, first = "change", follows, placeholder, ideas, templates, autoFocus }: { mode: "create" | "edit"; repoId?: string; thread?: string; disabled?: string; onRun: (r: Run) => void; first?: Doing; follows?: string; placeholder?: string; ideas?: string[]; templates?: ReactNode; autoFocus?: boolean }) {
  const draft = useDraft(repoId ? chatKey(repoId, thread) : "new", first === "change" ? {} : { doing: first });
  const prompt = draft.text;
  const doing = Object.hasOwn(DOING, draft.picks.doing ?? "") ? (draft.picks.doing as Doing) : first;
  const sending = useRef(false);
  const [priority, setPriority] = useState<Choice>("auto");
  // "provider|model|effort", with the effort left empty to have it chosen. It stays for this app until changed.
  const [manual, setManual] = useState(() => localStorage.getItem(`launchpad-model:${repoId ?? "new"}`) ?? "");
  const by = (next: string) => {
    setManual(next);
    next ? localStorage.setItem(`launchpad-model:${repoId ?? "new"}`, next) : localStorage.removeItem(`launchpad-model:${repoId ?? "new"}`);
  };
  const [provider, model, effort] = manual.split("|");
  const [agents, setAgents] = useState("");
  const [review, setReview] = useState(false);
  const { access = "", kind = "", session = "", login = "", visitorAi = "" } = draft.picks;
  const { template, from } = draft.picks; // what one wrote: replacing it unchanged loses nothing
  // It's still that kind of app as long as it opens the way the template did.
  const made = template && from && prompt.trimStart().startsWith(template.slice(0, 24)) ? from : undefined;
  const setup: Setup = kind === "service" ? { kind, from: made } : {
    from: made,
    kind: kind === "web" ? kind : undefined,
    session: session === "memory" || session === "persistent" || session === "device" ? session : undefined,
    ...(session === "persistent" ? {
      access: access === "open" ? "open" : "invite",
      passwordOnly: login === "password",
      visitorAi: visitorAi === "yes",
    } : {}),
  };
  const top = useRef<HTMLDivElement>(null);
  const begin = (s: Start) => {
    if (!draft.empty && prompt !== template && !confirm("Replace what you've written so far?")) return false;
    draft.pick({ kind: s.kind, access: s.access, session: s.session, login: "", visitorAi: s.visitorAi ? "yes" : "", template: s.text, from: s.id });
    draft.setText(s.text);
    top.current?.scrollIntoView({ block: "center" });
    top.current?.querySelector("textarea")?.focus({ preventScroll: true });
    return true;
  };
  const [pick, setPick] = useState<{ route: Route | null; models: ModelInfo[]; problem?: string }>({ route: null, models: [] });
  const [open, setOpen] = useState(false);
  const { busy, error, act } = useAction();
  const actual: Mode = mode === "create" ? "create" : doing === "ask" ? "ask" : "edit";

  useEffect(() => {
    api<{ priority: Choice }>("GET", "/api/prefs").then((p) => setPriority(p.priority), () => {});
  }, []);
  const chosen = () => ({ priority, ...(agents ? { agents: Number(agents) } : {}), ...(manual ? { manual: { provider: provider as Provider, model, ...(effort ? { effort: effort as Effort } : {}) } } : {}) });
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api<typeof pick>("POST", "/api/route", { prompt, repoId, thread, mode: actual, ...chosen() }).then((r) => {
        if (!live) return;
        setPick(r);
        // Its account may have been disconnected since.
        if (manual && !r.models.some((m) => m.provider === provider && m.id === model)) by("");
      }, () => {});
    }, 250);
    return () => ((live = false), clearTimeout(t));
  }, [prompt, repoId, thread, actual, priority, agents, manual]);

  const submit = () => { if (ready) mode === "create" ? setReview(true) : void send(); };
  const send = async () => {
    if (!ready || sending.current) return;
    sending.current = true; // a second Enter before the first one is answered
    try {
      await act(async () => {
        // A command typed out in full works the same as the buttons.
        const [, name, rest = ""] = (mode === "edit" && /^\/(change|plan|ask|review|ship)(?:\s+([\s\S]*))?$/.exec(prompt.trim())) || [];
        const now: Doing = name === "review" ? "ask" : name && name !== "ship" ? (name as Doing) : doing;
        const words = name === "review" ? [REVIEW, rest].filter(Boolean).join("\n\n") : name ? rest : prompt;
        if (name && name !== "review" && name !== "ship" && !rest.trim() && !draft.files.length) return draft.pick({ doing: now }), draft.setText("");
        if (name === "ship" && (rest.trim() || draft.ids.length)) throw new Error("Send /ship on its own. Send your changes first.");
        const { run } = await api<{ run: Run }>("POST", "/api/runs", name === "ship" ? { mode: "ship", repoId, thread, prompt: "" } : {
          mode: mode === "create" ? "create" : now === "change" ? "edit" : "ask", repoId, thread, prompt: words, files: draft.ids, ...(now === "plan" && mode === "edit" ? { plan: true } : {}), ...(follows && now === "plan" ? { follows } : {}),
          ...chosen(), ...(mode === "create" ? setup : {}),
        });
        setReview(false);
        draft.clear();
        onRun(run);
      });
    } finally {
      sending.current = false;
    }
  };

  const route = pick.route;
  const best = route?.chosen;
  const crew = route?.crews?.find((c) => c.agents === route.agents);
  const custom = Boolean(manual || agents);
  const goes = mode === "create" ? "Build and launch" : DOING[doing].go;
  const ready = !draft.empty && !draft.uploading && !busy && !disabled;
  return (
    <div ref={top}>
      <PromptBox
        draft={draft}
        repoId={repoId}
        autoFocus={autoFocus}
        onSend={submit}
        rows={mode === "create" ? (template && prompt ? 10 : 4) : 3}
        builtIn={mode === "edit" ? COMMANDS : []}
        label={mode === "create" ? "Describe the app" : "Describe the change or question"}
        placeholder={placeholder ?? (mode === "create" ? "A shared grocery list for my apartment. Anyone with the invite can add items and check them off, and it remembers what we buy most." : DOING[doing].hint)}
      >
          {mode === "edit" && (
            <div role="group" aria-label="What to do" className="flex shrink-0 rounded-md bg-sunk p-0.5">
              {(Object.keys(DOING) as Doing[]).map((d) => {
                const { icon: Icon, label } = DOING[d];
                return <button key={d} aria-pressed={doing === d} onClick={() => draft.pick({ doing: d })} className="flex min-h-8 items-center gap-1.5 rounded px-2.5 font-medium text-soft @max-sm:px-2 aria-pressed:bg-panel aria-pressed:text-ink"><Icon className="size-3.5 @max-sm:hidden" />{label}</button>;
              })}
            </div>
          )}
          <div className="picks">
          <select aria-label="How to choose the model and agents" title="Auto decides the model, thinking level and number of agents from what you write. Or pick the model yourself." value={manual ? `${provider}|${model}` : priority} onChange={(e) => {
            const v = e.target.value;
            v.includes("|") ? by(`${v}|`) : (setPriority(v as Choice), by(""), setAgents(""));
          }} className="pick max-w-52">
            <optgroup label="Launchpad picks the model">{PRIORITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>
            {(pick.models.length > 0 || manual) && (
              <optgroup label="Pick it yourself">
                {pick.models.map((m) => <option key={`${m.provider}|${m.id}`} value={`${m.provider}|${m.id}`}>{m.label}</option>)}
                {!pick.models.length && <option value={`${provider}|${model}`}>{model}</option>}
              </optgroup>
            )}
          </select>
          {manual && (
            <select aria-label="How hard it thinks" title="More thinking gets harder work right, and uses more of your plan" value={effort} onChange={(e) => by(`${provider}|${model}|${e.target.value}`)} className="pick">
              <option value="">Auto effort</option>
              {(pick.models.find((m) => m.provider === provider && m.id === model)?.efforts ?? (effort ? [effort] : [])).map((e) => <option key={e} value={e}>{EFFORTS[e as Effort]}</option>)}
            </select>
          )}
          {mode === "create" && (
            <select aria-label="What to build" title="An always-on program is a bot, scraper or scheduled job. It runs on Fly.io." value={kind} onChange={(e) => draft.pick({ kind: e.target.value })} className="pick">
              <option value="">Any kind</option>
              <option value="web">Website or app</option>
              <option value="service">Always-on program</option>
            </select>
          )}
          </div>
          <button className="go" title={goes} disabled={!ready} onClick={submit}>
            <span>{goes}</span> <ArrowUp className="size-4" />
          </button>
      </PromptBox>
      {mode === "create" && kind !== "service" && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex flex-wrap items-center gap-2 font-medium">Session
            <select aria-label="Session" className="pick" value={session} onChange={(e) => draft.pick({ session: e.target.value })}>
              <option value="">Decide from prompt</option>
              <option value="memory">Memory only</option>
              <option value="device">Save on device</option>
              <option value="persistent">Persistent · sign in</option>
            </select>
          </label>
          {session === "persistent" && <>
            <select aria-label="Sign-in methods" value={login} onChange={(e) => draft.pick({ login: e.target.value })} className="pick">
              <option value="">Email + Google when set up</option>
              <option value="password">Email and password only</option>
            </select>
            <select aria-label="Who can create an account" value={access || "invite"} onChange={(e) => draft.pick({ access: e.target.value })} className="pick">
              <option value="invite">Invite only</option>
              <option value="open">Anyone can join</option>
            </select>
            <label className="flex min-h-9 items-center gap-2"><input type="checkbox" className="size-4 accent-ink" checked={visitorAi === "yes"} onChange={(e) => draft.pick({ visitorAi: e.target.checked ? "yes" : "" })} />Include personal AI settings</label>
          </>}
        </div>
      )}
      {review && <SetupReview prompt={prompt} setup={setup} close={() => setReview(false)} proceed={() => void send()} busy={busy} error={error} />}
      {ideas && draft.empty && (
        <p className="mt-3 flex flex-wrap items-center gap-2 text-sm"><span className="text-soft">Or start from one of these:</span>
          {ideas.map((i) => <button key={i} className="min-h-9 rounded-md border border-line px-3 py-1 text-left hover:border-soft" onClick={() => draft.setText(i)}>{i}</button>)}
        </p>
      )}
      <div className="mt-2 space-y-1">
        <Err>{error || draft.error}</Err>
        {pick.problem && !disabled && <p className="max-w-prose">{pick.problem} <a href="#/running" className="link">See your limits</a></p>}
        {disabled ? (
          <p className="text-soft">{disabled}</p>
        ) : best && (
          <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-9 items-center gap-1.5 text-left text-soft hover:text-ink">
            <span>
              {custom ? "Your settings: " : "Will likely use "}
              <strong className="font-semibold text-ink">{route.agents! > 1 ? `${route.agents} agents led by ${best.label}` : `one agent, ${best.label}`}</strong>
              {`, ${best.effort} effort, ${onPlan(best.provider) ? "on your plan" : `about ${money(crew?.cost ?? best.cost)}`}, ${minutes(crew?.minutes ?? best.minutes)}`}
            </span>
            <ChevronDown className={`size-4 shrink-0 ${open ? "rotate-180" : ""}`} />
          </button>
        )}
      </div>
      {open && pick.route && !disabled && (
        <div className="mt-3 rounded-lg border border-line bg-panel p-4">
          <RouteTable route={pick.route} />
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
          <label className="flex flex-wrap items-center gap-2">
            Agents
            <select value={agents} onChange={(e) => setAgents(e.target.value)} className="min-h-9 rounded-md bg-sunk px-2 font-medium">
              <option value="">Automatic</option>
              <option value="1">One</option>
              {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>Team of {n}</option>)}
            </select>
          </label>
          </div>
        </div>
      )}
      {templates && <>{templates}<div className="mt-8"><Suspense fallback="Loading templates…"><Templates onUse={begin} /></Suspense></div></>}
    </div>
  );
}

function CrewTable({ route }: { route: Route }) {
  const top = Math.max(...route.crews!.map((c) => c.score));
  const plan = onPlan(route.chosen.provider);
  return (
    <table className="mt-5 w-full min-w-[34rem] text-left">
      <thead className="text-sm text-soft">
        <tr>
          <th className="pb-1 font-normal">Agents</th>
          <th className="pb-1 text-right font-normal">First-try odds</th>
          <th className="pb-1 text-right font-normal">Cost</th>
          <th className="pb-1 text-right font-normal">Time</th>
          <th className="w-2/5 pb-1 pl-5 font-normal">Full cost to finish</th>
        </tr>
      </thead>
      <tbody>
        {route.crews!.map((c) => (
          <tr key={c.agents} className="border-t border-line">
            <td className="py-1.5 pr-3">{c.agents === 1 ? "One" : `Team of ${c.agents}`}</td>
            <td className="py-1.5 text-right">{Math.round(c.success * 100)}%</td>
            <td className="py-1.5 pl-3 text-right">{plan ? "plan" : money(c.cost)}</td>
            <td className="py-1.5 pl-3 text-right whitespace-nowrap">{minutes(c.minutes)}</td>
            <td className="py-1.5 pl-5"><Bar on={c.agents === route.agents} width={c.score / top} score={c.score} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const Bar = ({ on, width, score }: { on: boolean; width: number; score: number }) => (
  <span className="flex items-center gap-2">
    <span className={`h-2.5 rounded-sm ${on ? "bg-go ring-1 ring-ink/30" : "bg-soft/40"}`} style={{ width: `${Math.max(3, width * 75)}%` }} />
    {money(score)}
  </span>
);

export function RouteTable({ route }: { route: Route }) {
  const top = Math.max(...route.ranked.map((c) => c.score));
  const team = (route.agents ?? 1) > 1;
  return (
    <div className="overflow-x-auto">
      {route.priorityWhy && <p className="max-w-prose">Aiming for {AIM[route.priority!]}, because {route.priorityWhy}.</p>}
      <p className="mb-3 max-w-prose">{route.reason}</p>
      <table className="w-full min-w-[34rem] text-left">
        <thead className="text-sm text-soft">
          <tr>
            <th className="pb-1 font-normal">{team ? "One agent alone" : "Model"}</th>
            <th className="pb-1 text-right font-normal">First-try odds</th>
            <th className="pb-1 text-right font-normal">Cost</th>
            <th className="pb-1 text-right font-normal">Time</th>
            <th className="w-2/5 pb-1 pl-5 font-normal">Full cost to finish, retries and your time included</th>
          </tr>
        </thead>
        <tbody>
          {route.ranked.map((c) => (
            <tr key={c.provider + c.model + c.effort} className="border-t border-line">
              <td className="py-1.5 pr-3">{c.label} <span className="text-soft">{c.effort}</span></td>
              <td className="py-1.5 text-right">{Math.round(c.success * 100)}%</td>
              <td className="py-1.5 pl-3 text-right">{onPlan(c.provider) ? "plan" : money(c.cost)}</td>
              <td className="py-1.5 pl-3 text-right whitespace-nowrap">{minutes(c.minutes)}</td>
              <td className="py-1.5 pl-5">
                <Bar on={!team && c.model === route.chosen.model && c.effort === route.chosen.effort && c.provider === route.chosen.provider} width={c.score / top} score={c.score} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {(route.crews?.length ?? 0) > 1 && <CrewTable route={route} />}
    </div>
  );
}
