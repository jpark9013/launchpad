import { useState } from "react";
import type { Piece } from "../server/types.ts";
import { api, useAction, usePoll, WEB } from "./api.ts";
import { Err, Section } from "./bits.tsx";

/** What the apps share, and who uses it. */
export function Library() {
  const { data, error: loadError } = usePoll<{ pieces: Piece[] }>("/api/library", 30_000);
  const { error, act } = useAction();
  const [query, setQuery] = useState("");
  const [used, setUsed] = useState(false);
  const found = data?.pieces.filter((p) => (!used || p.usedBy.length) && [p.name, p.about, ...p.usedBy].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Section title="Common library" note="Reusable code for your apps. Select a piece to see what it does and where it’s used.">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input className="field min-w-0 flex-1 basis-44" type="search" aria-label="Search library" placeholder="Search by piece or app" value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="flex min-h-(--tall) items-center gap-2"><input type="checkbox" className="size-4 accent-ink" checked={used} onChange={(e) => setUsed(e.target.checked)} />In use</label>
      </div>
      {found?.length ? (
        <ul className="grid items-start gap-x-8 xl:grid-cols-2">
          {found.map((p) => (
            <li key={p.name} className="min-w-0 border-t border-line">
              <details name="library">
                <summary className="py-3 font-medium break-words"><span className="float-right text-sm font-normal text-soft">{p.usedBy.length} {p.usedBy.length === 1 ? "app" : "apps"}</span>{p.name}</summary>
                <p className="max-w-prose break-words">{p.about}</p>
                <p className="pt-1 pb-3 text-sm break-words text-soft">{p.usedBy.length ? `Used by ${p.usedBy.join(", ")}` : "No app uses it yet"}</p>
              </details>
            </li>
          ))}
        </ul>
      ) : <p className="text-soft">{loadError || (data ? data.pieces.length ? "No matching pieces." : "Nothing here yet." : "Loading…")}</p>}
      {!WEB && <button className="btn-link mt-2" onClick={() => void act(() => api("POST", "/api/library/open"))}>Show the folder</button>}
      <Err>{error}</Err>
    </Section>
  );
}
