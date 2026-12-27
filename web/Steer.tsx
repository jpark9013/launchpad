import { ArrowUp, Pencil, X } from "lucide-react";
import { useState } from "react";
import type { Note } from "../server/types.ts";
import { api, useAction, type Run } from "./api.ts";
import { Err } from "./bits.tsx";
import { chatKey } from "./drafts.ts";
import { Files, PromptBox, useDraft } from "./PromptBox.tsx";

/** Adding to a run, or rewording it, while it works. */
export function Steer({ run, onChange }: { run: Run; onChange: () => unknown }) {
  const draft = useDraft(run.repoId ? chatKey(run.repoId, run.thread) : `run:${run.id}`);
  const [rewording, setRewording] = useState(false);
  const { busy, error, act } = useAction();
  if (run.state !== "running" || run.mode === "ship") return null;
  const waiting = run.notes?.filter((n) => !n.read) ?? [];
  const ready = !draft.empty && !draft.uploading && !busy;
  const add = () => ready && void act(async () => (await api("POST", `/api/runs/${run.id}/notes`, { text: draft.text, files: draft.ids }), draft.clear(), await onChange()));
  return (
    <div className="space-y-3">
      {waiting.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel" aria-label="Not read yet">
          {waiting.map((n) => <Waiting key={n.id} run={run} note={n} onChange={onChange} />)}
        </ul>
      )}
      {rewording ? (
        <Reword text={run.prompt} label="The request" onCancel={() => setRewording(false)} onSave={async (text) => (await api("PUT", `/api/runs/${run.id}/prompt`, { text }), setRewording(false), await onChange())} />
      ) : (
        <PromptBox draft={draft} repoId={run.repoId ?? undefined} onSend={add} rows={2} label="Add to this request" placeholder="Add something, or change its direction, while it works">
          <button type="button" className="btn min-w-0" onClick={() => setRewording(true)}><Pencil className="size-3.5 shrink-0" /> <span className="truncate">Edit the request</span></button>
          <button className="go" title="Add to this request" disabled={!ready} onClick={add}><span>Add</span> <ArrowUp className="size-4" /></button>
        </PromptBox>
      )}
      <p className="text-sm text-soft">{run.stage === "team" || run.stage === "split" ? "The lead agent reads it once the parts are back." : "It's read after the current step. Anything added too late becomes the next request."}</p>
      <Err>{error || draft.error}</Err>
    </div>
  );
}

function Waiting({ run, note, onChange }: { run: Run; note: Note; onChange: () => unknown }) {
  const [editing, setEditing] = useState(false);
  const { busy, error, act } = useAction();
  const url = `/api/runs/${run.id}/notes/${note.id}`;
  if (editing) return <li className="p-3"><Reword text={note.text} label="What you added" onCancel={() => setEditing(false)} onSave={async (text) => (await api("PUT", url, { text }), setEditing(false), await onChange())} /></li>;
  return (
    <li className="flex items-start gap-3 py-2.5 pr-2 pl-4">
      <div className="min-w-0 flex-1 space-y-1.5">
        <span className="text-sm text-soft">{note.kind === "edit" ? "New wording, not read yet" : "Not read yet"}</span>
        {note.text && <p className="line-clamp-4 break-words whitespace-pre-wrap">{note.text}</p>}
        <Files files={note.files ?? []} />
        <Err>{error}</Err>
      </div>
      {note.kind === "add" && (
        <span className="flex">
          <button className="grid size-9 place-items-center rounded-md hover:bg-sunk" aria-label="Edit this addition" onClick={() => setEditing(true)}><Pencil className="size-4" /></button>
          <button className="grid size-9 place-items-center rounded-md hover:bg-sunk" aria-label="Take this back" disabled={busy} onClick={() => void act(async () => (await api("DELETE", url), await onChange()))}><X className="size-4" /></button>
        </span>
      )}
    </li>
  );
}

function Reword({ text: before, label, onSave, onCancel }: { text: string; label: string; onSave: (text: string) => Promise<unknown>; onCancel: () => void }) {
  const [text, setText] = useState(before);
  const { busy, error, act } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), void act(() => onSave(text)))}>
      <textarea className="field resize-y text-base" rows={Math.min(10, before.split("\n").length + 2)} aria-label={label} autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Escape" && onCancel()} />
      <div className="flex gap-2"><button className="btn" disabled={busy || !text.trim() || text === before}>Save</button><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
      <Err>{error}</Err>
    </form>
  );
}
