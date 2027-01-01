import { useState } from "react";
import type { GameUpdate } from "../server/types.ts";
import { api, useAction } from "./api.ts";
import { Dot, Err, type Tone } from "./bits.tsx";

const STATE: Record<Exclude<GameUpdate["state"], "ready">, [Tone, string]> = { queued: ["idle", "Waiting its turn"], working: ["busy", "Being updated"], failed: ["bad", "Didn't finish"], done: ["ok", "Up to date"] };

/** Games made earlier, and getting them what new ones have. Nothing begins until the button is pressed. */
export function Games({ games, onChange }: { games: GameUpdate[]; onChange: () => void }) {
  const [without, setWithout] = useState<string[]>([]);
  const { busy, error, act } = useAction();
  const ready = games.filter((g) => g.state === "ready"), asked = games.filter((g) => g.state !== "ready");
  const picked = ready.filter((g) => !without.includes(g.id)).map((g) => g.id);
  const update = (ids: string[]) => void act(async () => (await api("POST", "/api/games", { ids }), onChange()));
  if (!games.length) return null;
  return (
    <section aria-labelledby="games" className="mt-10 rounded-lg border border-line bg-panel p-4">
      <h2 id="games" className="font-semibold">{ready.length ? "Games that can be updated" : "Updating your games"}</h2>
      <p className="mt-1 max-w-prose text-soft">A faster engine, a performance display and opponents that play well. Each game keeps its own idea, look, levels and saves. It gets a normal change that's checked, tried out and put online the usual way, two games at a time. That uses your AI plan, and you can undo it afterwards.</p>
      {asked.length > 0 && (
        <ul aria-label="Asked for" className="mt-3 divide-y divide-line border-y border-line">
          {asked.map((g) => {
            const [tone, says] = STATE[g.state as keyof typeof STATE];
            return (
              <li key={g.id} className="py-1">
                <div className="flex items-center gap-x-4">
                  <span className="flex min-w-0 flex-1 items-center gap-2.5"><Dot state={tone} /><a className="truncate font-medium hover:underline" href={`#/repo/${g.id}`}>{g.name}</a><span className="shrink-0 text-soft">{says}</span></span>
                  {g.state === "failed" && <button className="btn-link" disabled={busy} aria-label={`Try ${g.name} again`} onClick={() => update([g.id])}>Try again</button>}
                  {g.state === "queued" ? <button className="btn-link" disabled={busy} aria-label={`Leave ${g.name} out`} onClick={() => void act(async () => (await api("DELETE", `/api/games/${g.id}`), onChange()))}>Leave out</button>
                    : g.run && <a className="btn-link" aria-label={`Show the work on ${g.name}`} href={`#/run/${g.run}`}>Show<span className="max-sm:hidden">the work</span></a>}
                </div>
                {g.why && <p className="mb-2 ml-5 line-clamp-3 max-w-prose text-sm break-words text-bad">{g.why}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {ready.length > 0 && (
        <form className="mt-3" onSubmit={(e) => (e.preventDefault(), update(picked))}>
          <fieldset className="flex flex-wrap gap-x-5" disabled={busy}>
            <legend className="sr-only">Which ones</legend>
            {ready.map((g) => (
              <label key={g.id} className="flex min-h-(--tall) min-w-0 items-center gap-2">
                <input type="checkbox" className="size-4 shrink-0 accent-ink" checked={!without.includes(g.id)} onChange={(e) => setWithout(e.target.checked ? without.filter((x) => x !== g.id) : [...without, g.id])} />
                <span className="truncate">{g.name}</span>
              </label>
            ))}
          </fieldset>
          <button className="btn mt-2" disabled={busy || !picked.length}>{picked.length === 1 ? "Update 1 game" : `Update ${picked.length} games`}</button>
        </form>
      )}
      <div className="mt-2 empty:hidden"><Err>{error}</Err></div>
    </section>
  );
}
