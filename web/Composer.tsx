import { ArrowUp, ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import type { Choice, Effort, Mode, Provider } from "../server/types.ts";
import { api, minutes, money, useAction, type ModelInfo, type Priority, type Route, type Run } from "./api.ts";
import { Err } from "./bits.tsx";

const PRIORITIES: [Choice, string][] = [["auto", "Auto"], ["balanced", "Balanced"], ["quality", "Best result"], ["cheap", "Lowest cost"], ["fast", "Fastest"]];
const AIM: Record<Priority, string> = { balanced: "a balance of quality, cost and speed", quality: "the best result", cheap: "the lowest cost", fast: "speed" };

export function Composer({ mode, repoId, disabled, onRun }: { mode: "create" | "edit"; repoId?: string; disabled?: string; onRun: (r: Run) => void }) {
  const [prompt, setPrompt] = useState("");
  const [ask, setAsk] = useState(false);
  const [priority, setPriority] = useState<Choice>("auto");
  const [manual, setManual] = useState("");
  const [agents, setAgents] = useState("");
  const [access, setAccess] = useState("");
  const [kind, setKind] = useState("");
  const [pick, setPick] = useState<{ route: Route | null; models: ModelInfo[] }>({ route: null, models: [] });
  const [open, setOpen] = useState(false);
  const { busy, error, act } = useAction();
  const actual: Mode = mode === "create" ? "create" : ask ? "ask" : "edit";

  useEffect(() => {
    api<{ priority: Choice }>("GET", "/api/prefs").then((p) => setPriority(p.priority), () => {});
  }, []);
  const chosen = () => {
    const [provider, model, effort] = manual.split("|");
    return { priority, ...(agents ? { agents: Number(agents) } : {}), ...(manual ? { manual: { provider: provider as Provider, model, effort: effort as Effort } } : {}) };
  };
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api<typeof pick>("POST", "/api/route", { prompt, repoId, mode: actual, ...chosen() }).then((r) => live && setPick(r), () => {});
    }, 250);
    return () => ((live = false), clearTimeout(t));
  }, [prompt, repoId, actual, priority, agents, manual]);

  const send = () =>
    act(async () => {
      const { run } = await api<{ run: Run }>("POST", "/api/runs", {
        mode: actual, repoId, prompt, ...chosen(), ...(mode === "create" && kind ? { kind } : {}), ...(mode === "create" && access && kind !== "service" ? { access } : {}),
      });
      setPrompt("");
      onRun(run);
    });

  const route = pick.route;
  const best = route?.chosen;
  const crew = route?.crews?.find((c) => c.agents === route.agents);
  const custom = Boolean(manual || agents);
  const ready = prompt.trim() && !busy && !disabled;
  return (
    <div>
      <div className="rounded-lg border border-line bg-panel focus-within:border-ink">
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && ready && void send()}
          rows={mode === "create" ? 4 : 3}
          aria-label={mode === "create" ? "Describe the app" : "Describe the change or question"}
          placeholder={mode === "create" ? "A shared grocery list for my apartment. Anyone with the invite can add items and check them off, and it remembers what we buy most." : ask ? "How does the scoring work?" : "Add a dark mode toggle to the header"}
          className="block w-full resize-y bg-transparent px-4 pt-3.5 pb-2 text-base outline-none placeholder:text-soft"
        />
        <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
          {mode === "edit" && (
            <div role="group" aria-label="What to do" className="flex rounded-md bg-sunk p-0.5">
              {[false, true].map((a) => (
                <button key={String(a)} aria-pressed={ask === a} onClick={() => setAsk(a)} className="min-h-8 rounded px-3 font-medium text-soft aria-pressed:bg-panel aria-pressed:text-ink">{a ? "Ask" : "Change"}</button>
              ))}
            </div>
          )}
          <select aria-label="How to choose the model and agents" title="Auto decides the model, thinking level and number of agents from what you write" value={priority} onChange={(e) => (setPriority(e.target.value as Choice), setManual(""), setAgents(""))} className="min-h-9 rounded-md bg-sunk px-2 font-medium">
            {PRIORITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {mode === "create" && (
            <select aria-label="What to build" title="An always-on program is a bot, scraper or scheduled job. It runs on Fly.io." value={kind} onChange={(e) => setKind(e.target.value)} className="min-h-9 rounded-md bg-sunk px-2 font-medium">
              <option value="">Kind: decide for me</option>
              <option value="web">Kind: website or app</option>
              <option value="service">Kind: always-on program</option>
            </select>
          )}
          {mode === "create" && kind !== "service" && (
            <select aria-label="Who can create an account" value={access} onChange={(e) => setAccess(e.target.value)} className="min-h-9 rounded-md bg-sunk px-2 font-medium">
              <option value="">Sign-ups: decide for me</option>
              <option value="invite">Sign-ups: invite only</option>
              <option value="open">Sign-ups: anyone</option>
            </select>
          )}
          <button className="btn-go ml-auto" disabled={!ready} onClick={() => void send()}>
            {mode === "create" ? "Build and launch" : ask ? "Ask" : "Make the change"} <ArrowUp className="size-4" />
          </button>
        </div>
      </div>
      <div className="mt-2 space-y-1">
        <Err>{error}</Err>
        {disabled ? (
          <p className="text-soft">{disabled}</p>
        ) : best && (
          <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-1.5 text-left text-soft hover:text-ink">
            <span>
              {custom ? "Your settings: " : "Will likely use "}
              <strong className="font-semibold text-ink">{route.agents! > 1 ? `${route.agents} agents led by ${best.label}` : best.label}</strong>
              {`, ${best.effort} effort, ${best.provider === "chatgpt" ? "on your plan" : `about ${money(crew?.cost ?? best.cost)}`}, ${minutes(crew?.minutes ?? best.minutes)}`}
            </span>
            <ChevronDown className={`size-4 ${open ? "rotate-180" : ""}`} />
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
          <label className="flex flex-wrap items-center gap-2">
            Model
            <select value={manual} onChange={(e) => setManual(e.target.value)} className="min-h-9 rounded-md bg-sunk px-2 font-medium">
              <option value="">Automatic</option>
              {pick.models.map((m) => (
                <optgroup key={m.provider + m.id} label={m.label}>
                  {m.efforts.map((e) => <option key={e} value={`${m.provider}|${m.id}|${e}`}>{m.label}, {e}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          </div>
        </div>
      )}
    </div>
  );
}

function CrewTable({ route }: { route: Route }) {
  const top = Math.max(...route.crews!.map((c) => c.score));
  const plan = route.chosen.provider === "chatgpt";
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
              <td className="py-1.5 pl-3 text-right">{c.provider === "chatgpt" ? "plan" : money(c.cost)}</td>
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
