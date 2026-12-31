import { ArrowLeft, Search } from "lucide-react";
import { useState } from "react";
import type { Kind } from "../server/types.ts";
import { accessFor, findTemplates, firstPicks, GROUPS, requestFor, type Template } from "./templates.ts";

export interface Start { id: string; text: string; kind: Kind; access: "" | "open" | "invite"; session: "" | "persistent" | "device" | "memory"; visitorAi: boolean }

/** Something to start from. It only writes the request; the person can change every word before building. */
export function Templates({ onUse }: { onUse: (s: Start) => boolean }) {
  const [words, setWords] = useState("");
  const [group, setGroup] = useState("Games");
  const [open, setOpen] = useState<Template | null>(null);
  if (open) return <Choices key={open.id} t={open} back={() => setOpen(null)} onUse={onUse} />;
  const found = findTemplates(words, words.trim() ? "" : group);
  return (
    <section aria-labelledby="templates">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="templates" className="text-lg font-semibold">Start from a template</h2>
        <label className="relative w-full sm:w-64"><Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-soft" />
          <input type="search" className="field pl-9" aria-label="Search templates" placeholder="Search templates" value={words} onChange={(e) => setWords(e.target.value)} />
        </label>
      </div>
      {!words.trim() && (
        <div role="group" aria-label="Kind of app" className="mt-3 flex flex-wrap gap-1">
          {GROUPS.map((g) => <button key={g} aria-pressed={g === group} className="min-h-9 rounded-md px-3 text-soft hover:text-ink aria-pressed:bg-sunk aria-pressed:font-medium aria-pressed:text-ink" onClick={() => setGroup(g)}>{g}</button>)}
        </div>
      )}
      <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {found.map((t) => (
          <li key={t.id}><button className="flex h-full w-full flex-col rounded-lg border border-line bg-panel px-4 py-3 text-left hover:border-soft" onClick={() => setOpen(t)}>
            <span className="block font-medium">{t.name}</span><span className="block text-sm text-soft">{t.about}</span>
          </button></li>
        ))}
      </ul>
      {!found.length && <p className="mt-3 text-soft">No template matches that. Describe it in the box above instead; it doesn't need one.</p>}
    </section>
  );
}

function Choices({ t, back, onUse }: { t: Template; back: () => void; onUse: (s: Start) => boolean }) {
  const [picks, setPicks] = useState<Record<string, string>>(() => firstPicks(t));
  return (
    <section aria-labelledby="template" className="rounded-lg border border-line bg-panel p-5">
      <button className="link inline-flex min-h-9 items-center gap-1.5" onClick={back}><ArrowLeft className="size-4" /> All templates</button>
      <h2 id="template" className="mt-2 text-lg font-semibold">{t.name}</h2>
      <p className="mt-1 text-soft">{t.about}</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(t.questions).map(([k, q]) => (
          <label key={k} className="block font-medium">{q.ask}
            <select className="field mt-1 font-normal" value={picks[k]} onChange={(e) => setPicks({ ...picks, [k]: e.target.value })}>
              {Object.entries(q.options).map(([v, [label]]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </label>
        ))}
      </div>
      <button className="btn-go mt-5" onClick={() => onUse({ id: t.id, text: requestFor(t, picks), kind: t.kind, access: accessFor(picks),
        session: (picks.who && picks.who !== "me") || ["board", "account"].includes(picks.keep) || ["turns", "live"].includes(picks.players) ? "persistent" : picks.keep === "none" ? "memory" : picks.keep === "device" || picks.who === "me" ? "device" : "",
        visitorAi: t.group === "AI" || t.id === "workspace" }) && back()}>Use this template</button>
      <p className="mt-2 text-sm text-soft">This writes the request in the box above. Nothing is built until you say so{/\[/.test(t.says) ? ", and the parts in [brackets] are for you to fill in" : ""}.</p>
    </section>
  );
}
