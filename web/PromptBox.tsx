import { AtSign, FileText, Paperclip, X } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Command } from "../server/files.ts";
import type { Attached } from "../server/types.ts";
import { api } from "./api.ts";
import { change, read, remember, sentBefore, uploading, uploads, watch } from "./drafts.ts";

/* ---------- What's being written ---------- */

async function send(method: string, url: string, body: Blob) {
  const r = await fetch(url, { method, headers: { "x-launchpad": "1" }, body }).catch(() => Promise.reject(new Error("Launchpad isn't running. Open it again to continue.")));
  const json = await r.json().catch(() => ({ error: `Request failed (${r.status}).` }));
  if (!r.ok) throw new Error(json.error);
  return json;
}
/** Models refuse very large pictures, so those get a smaller copy to look at. The original is kept. */
async function smaller(file: File): Promise<Blob | null> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") return null;
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) return null;
  const scale = Math.min(1, 2000 / Math.max(picture.width, picture.height));
  if (scale === 1 && file.size < 4_000_000) return null;
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(picture.width * scale)), height: Math.max(1, Math.round(picture.height * scale)) });
  const paint = canvas.getContext("2d")!;
  paint.fillStyle = "#fff";
  paint.fillRect(0, 0, canvas.width, canvas.height);
  paint.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.88));
}

/** What's in one box, kept under `key` until it's sent. `picks` are the choices made with it; `fixed` ones win over what was kept. */
export function useDraft(key: string, fixed: Record<string, string> = {}) {
  const { text, files } = useSyncExternalStore(watch, () => read(key));
  const busy = useSyncExternalStore(watch, () => uploads(key));
  const [picks, setPicks] = useState(() => ({ ...read(key).picks, ...fixed }));
  const latest = useRef(picks); // an upload can finish after a choice changed
  const [error, setError] = useState("");
  // Unused attachments are deleted after a day.
  useEffect(() => {
    for (const { id } of read(key).files) {
      fetch(`/api/files/${id}`, { cache: "no-store" }).then((r) => (r.body?.cancel().catch(() => {}), (r.status === 400 || r.status === 404) && drop(id)), () => {});
    }
  }, [key]);
  const drop = (id: string) => change(key, (d) => ({ ...d, files: d.files.filter((f) => f.id !== id) }));
  const pick = (more: Record<string, string>) => {
    setPicks((latest.current = { ...latest.current, ...more }));
    change(key, (d) => ({ ...d, picks: latest.current }));
  };
  const add = async (list: File[]) => {
    setError("");
    uploading(key, list.length);
    for (const file of list) {
      try {
        const { file: saved } = (await send("POST", `/api/files?name=${encodeURIComponent(file.name || "pasted.png")}`, file)) as { file: Attached };
        const view = await smaller(file);
        if (view) await send("PUT", `/api/files/${saved.id}/view`, view);
        change(key, (d) => ({ text: d.text, files: [...d.files, saved].slice(0, 20), picks: { ...latest.current, ...d.picks } }));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        uploading(key, -1);
      }
    }
  };
  return {
    text, files, uploading: busy, error, setError, add, picks, pick,
    setText: (to: string) => change(key, (d) => ({ ...d, text: to, picks: latest.current })),
    remove: drop,
    ids: files.map((f) => f.id),
    empty: !text.trim() && !files.length,
    /** After sending: remembers the words for the up arrow and starts afresh. */
    clear() {
      if (text.trim()) remember(text.trim());
      change(key, (d) => ({ ...d, text: "", files: [] }));
    },
  };
}
export type Draft = ReturnType<typeof useDraft>;

/* ---------- Attachments ---------- */

export function Files({ files, onRemove }: { files: Attached[]; onRemove?: (id: string) => void }) {
  if (!files.length) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Attachments">
      {files.map((f) => (
        <li key={f.id} className="flex h-11 max-w-60 items-center gap-2 rounded-md border border-line bg-panel pr-1 pl-1 text-sm">
          <a href={`/api/files/${f.id}`} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-2 pr-1 hover:underline" title={f.name}>
            {f.type.startsWith("image/") ? <img src={`/api/files/${f.id}`} alt="" className="size-9 rounded object-cover" /> : <FileText className="mx-2 size-5 shrink-0 text-soft" />}
            <span className="truncate">{f.name}</span>
          </a>
          {onRemove && <button className="grid size-9 shrink-0 place-items-center rounded-md hover:bg-sunk" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f.id)}><X className="size-4" /></button>}
        </li>
      ))}
    </ul>
  );
}

/* ---------- The box ---------- */

export interface BuiltIn { name: string; about: string }
interface Mentions { files: string[]; commands: Command[] }
interface Option { key: string; label: string; about?: string; insert: string }

/** File names that match, best first: the start of the name, then anywhere in it, then the path. */
function matching(files: string[], typed: string) {
  const t = typed.toLowerCase();
  const rank = (f: string) => {
    const name = f.slice(f.lastIndexOf("/") + 1).toLowerCase();
    return name.startsWith(t) ? 0 : name.includes(t) ? 1 : f.toLowerCase().includes(t) ? 2 : 3;
  };
  return files.map((f) => ({ f, r: rank(f) })).filter((x) => x.r < 3).sort((a, b) => a.r - b.r || a.f.length - b.f.length).slice(0, 8).map((x) => x.f);
}

export function PromptBox({ draft, repoId, onSend, label, placeholder, rows = 3, builtIn = [], autoFocus, children }: {
  draft: Draft; repoId?: string; onSend: () => void; label: string; placeholder: string; rows?: number; builtIn?: BuiltIn[]; autoFocus?: boolean; children: ReactNode;
}) {
  const { text, setText, files, uploading, add } = draft;
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const id = useId();
  const [known, setKnown] = useState<Mentions | null>(null);
  const [caret, setCaret] = useState(0);
  const [at, setAt] = useState(0);
  const [closed, setClosed] = useState(false);
  const [over, setOver] = useState(false);
  const back = useRef(-1);

  const before = text.slice(0, caret);
  const mention = repoId ? /(?:^|\s)@([^\s@"]*)$/.exec(before)?.[1] : undefined;
  const command = /^\/([\w:.-]*)$/.exec(before)?.[1];
  const wanted = mention !== undefined || command !== undefined;
  useEffect(() => {
    if (wanted && !known) api<Mentions>("GET", repoId ? `/api/repos/${repoId}/mentions` : "/api/commands").then(setKnown, () => {});
  }, [wanted, known, repoId]);
  // A file dropped beside the box would otherwise replace the whole page.
  useEffect(() => {
    const stop = (e: DragEvent) => e.dataTransfer?.types.includes("Files") && e.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => (window.removeEventListener("dragover", stop), window.removeEventListener("drop", stop));
  }, []);

  const options: Option[] = closed ? [] : mention !== undefined
    ? matching(known?.files ?? [], mention).map((f) => ({ key: f, label: f, insert: `@${/\s/.test(f) ? `"${f}"` : f} ` }))
    : command !== undefined
      ? [...builtIn, ...(known?.commands ?? [])].filter((c) => c.name.toLowerCase().includes(command.toLowerCase())).slice(0, 10).map((c) => ({ key: c.name, label: `/${c.name}`, about: c.about, insert: `/${c.name} ` }))
      : [];
  const current = Math.min(at, options.length - 1);

  const write = (value: string, position = value.length) => {
    setText(value);
    setCaret(position);
    setAt(0);
    requestAnimationFrame(() => (box.current?.focus(), box.current?.setSelectionRange(position, position)));
  };
  const choose = (o: Option) => {
    const start = caret - (mention ?? command ?? "").length - 1;
    write(text.slice(0, start) + o.insert + text.slice(caret).replace(/^ /, ""), start + o.insert.length);
  };
  const recall = (step: 1 | -1) => {
    const all = sentBefore();
    const next = back.current + step;
    if (next < -1 || next >= all.length) return false;
    back.current = next;
    write(next < 0 ? "" : all[next]);
    return true;
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (options.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") return e.preventDefault(), setAt((current + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
      if (e.key === "Escape") return e.preventDefault(), setClosed(true);
      // A command typed in full is ready to send, so Enter shouldn't just fill it in again.
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && options[current].label !== text)) return e.preventDefault(), choose(options[current]);
    }
    if (e.key === "Enter" && !e.shiftKey) return e.preventDefault(), onSend();
    const recalled = back.current >= 0 && text === sentBefore()[back.current];
    if (e.key === "ArrowUp" && (!text || (recalled && caret === text.length)) && recall(1)) e.preventDefault();
    else if (e.key === "ArrowDown" && recalled && recall(-1)) e.preventDefault();
  };
  const take = (data: DataTransfer) => {
    const folder = [...data.items].some((i) => i.webkitGetAsEntry?.()?.isDirectory);
    if (folder) return draft.setError("Folders can't be attached. Drop the files inside it, or type @ to point at files in the repo.");
    void add([...data.files]);
  };

  return (
    <div
      className="relative"
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && setOver(true)}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => (setOver(false), e.dataTransfer.files.length && (e.preventDefault(), take(e.dataTransfer)))}
    >
      {/* Resizes as a whole, so the handle is in the corner of the box and not above its buttons. */}
      <div className={`@container flex min-h-32 resize-y flex-col overflow-hidden rounded-lg border bg-panel focus-within:border-ink ${over ? "border-ink ring-2 ring-ink/20" : "border-line"}`}>
      {(files.length > 0 || uploading > 0) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3">
          <Files files={files} onRemove={draft.remove} />
          {uploading > 0 && <span role="status" className="text-sm text-soft">Attaching…</span>}
        </div>
      )}
      <textarea
        ref={box}
        value={text}
        autoFocus={autoFocus}
        onChange={(e) => (setText(e.target.value), setCaret(e.target.selectionStart), setAt(0), setClosed(false), (back.current = -1))}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={key}
        onBlur={() => setClosed(true)}
        onPaste={(e) => e.clipboardData.files.length > 0 && (e.preventDefault(), void add([...e.clipboardData.files]))}
        rows={rows}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={options.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={options.length ? `${id}-${current}` : undefined}
        aria-label={label}
        placeholder={placeholder}
        className="block max-h-[55vh] min-h-14 w-full flex-1 resize-none bg-transparent px-4 pt-3.5 pb-2 text-base outline-none [field-sizing:content] placeholder:text-soft"
        style={{ minHeight: `${rows * 1.5 + 1.4}rem` }}
      />
      <div className="toolbar">
        <input ref={picker} type="file" multiple hidden onChange={(e) => (void add([...(e.target.files ?? [])]), (e.target.value = ""))} />
        <button type="button" className="tool" aria-label="Attach pictures or files" title="Attach pictures or files. You can also paste or drop them here." onClick={() => picker.current?.click()}><Paperclip className="size-4.5" /></button>
        {repoId && <button type="button" className="tool" aria-label="Point at a file in the repo" title="Point at a file in the repo" onClick={() => (setClosed(false), write(`${text.slice(0, caret)}${/\S$/.test(before) ? " " : ""}@${text.slice(caret)}`, caret + (/\S$/.test(before) ? 2 : 1)))}><AtSign className="size-4.5" /></button>}
        {children}
      </div>
      </div>
      {options.length > 0 && (
        <ul id={`${id}-list`} role="listbox" aria-label={mention !== undefined ? "Files" : "Commands"} className="absolute inset-x-2 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-md border border-line bg-panel py-1 shadow-lg">
          {options.map((o, i) => (
            <li key={o.key} id={`${id}-${i}`} role="option" aria-selected={i === current} onMouseDown={(e) => (e.preventDefault(), choose(o))} onMouseMove={() => i !== current && setAt(i)} className="flex cursor-pointer items-baseline gap-3 px-3 py-1.5 aria-selected:bg-sunk">
              <span className={`font-mono text-[13px] ${o.about ? "shrink-0" : "truncate"}`}>{o.label}</span>
              {o.about && <span className="truncate text-sm text-soft">{o.about}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
