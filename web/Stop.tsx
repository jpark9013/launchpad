import { Square } from "lucide-react";
import { api, useAction } from "./api.ts";
import { Err } from "./bits.tsx";

/** Stops a run. There's one for each run on a page. What goes wrong is said under it, so the button stays put. */
export function Stop({ id, again }: { id: string; again: () => unknown }) {
  const { busy, error, act } = useAction();
  return (
    <div className="ml-auto flex max-w-60 shrink-0 flex-col items-end gap-1 text-right">
      <button className="btn" disabled={busy} onClick={() => void act(async () => (await api("POST", `/api/runs/${id}/stop`), await again()))}><Square className="size-3.5" /> Stop</button>
      <Err>{error}</Err>
    </div>
  );
}
