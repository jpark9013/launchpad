import { Rocket } from "lucide-react";
import { useState } from "react";
import { api, useAction, type LiveRepo } from "./api.ts";
import { waiting } from "./AppList.tsx";
import { Err } from "./bits.tsx";

/** Everything that's ready, online with one press. It sends the apps the button names, so nothing goes out that wasn't shown. */
export function ShipAll({ repos, onChange }: { repos: LiveRepo[]; onChange: () => Promise<void> }) {
  const { busy, error, act } = useAction();
  const [failed, setFailed] = useState<{ id: string; name: string; error: string }[]>([]);
  const ready = repos.filter((r) => waiting(r) > 0);
  const ship = () => {
    const dirty = ready.filter((r) => r.origin === "imported" && !r.self && r.status?.dirty);
    if (dirty.length && !confirm(`There are uncommitted files in ${dirty.map((r) => r.name).join(", ")}. They get committed, pushed to GitHub and deployed with the rest. Ship all ${ready.length}?`)) return;
    void act(async () => {
      setFailed([]);
      setFailed((await api<{ failed: typeof failed }>("POST", "/api/ship-all", { ids: ready.map((r) => r.id) })).failed);
      await onChange();
    });
  };
  return (
    <>
      {ready.length > 1 && <button className="btn w-full" disabled={busy} title={`Puts these online: ${ready.map((r) => r.name).join(", ")}`} onClick={ship}><Rocket className="size-4" /> Ship all {ready.length}</button>}
      {(error || failed.length > 0) && (
        <div className="max-h-48 space-y-1 overflow-y-auto text-sm break-words">
          <Err>{error}</Err>
          {failed.map((f) => <Err key={f.id}>{f.name}: {f.error}</Err>)}
          {failed.length > 0 && <button className="link min-h-9" onClick={() => setFailed([])}>Hide</button>}
        </div>
      )}
    </>
  );
}
