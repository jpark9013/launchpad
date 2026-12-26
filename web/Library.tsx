import type { Piece } from "../server/types.ts";
import { api, useAction, usePoll, WEB } from "./api.ts";
import { Err, Section } from "./bits.tsx";

/** What the apps share, and who uses it. */
export function Library() {
  const { data, error: loadError } = usePoll<{ pieces: Piece[] }>("/api/library", 30_000);
  const { error, act } = useAction();
  return (
    <Section title="Common library" note="Code your apps share. Models look here before writing something general, and add what another app could use. Each app has its own copy, brought up to date when Launchpad next changes that app, so nothing that's online changes by itself.">
      {data?.pieces.length ? (
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
          {data.pieces.map((p) => (
            <li key={p.name} className="px-4 py-3">
              <p className="font-medium break-words">{p.name}</p>
              <p className="mt-0.5 max-w-prose text-soft">{p.about}</p>
              <p className="mt-1 text-sm text-soft">{p.usedBy.length ? `Used by ${p.usedBy.join(", ")}` : "No app uses it yet"}</p>
            </li>
          ))}
        </ul>
      ) : <p className="text-soft">{loadError || (data ? "Nothing here yet." : "Loading…")}</p>}
      {!WEB && <button className="link mt-2 min-h-9" onClick={() => void act(() => api("POST", "/api/library/open"))}>Show the folder</button>}
      <Err>{error}</Err>
    </Section>
  );
}
