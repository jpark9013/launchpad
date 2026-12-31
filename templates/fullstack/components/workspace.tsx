"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { signOut } from "@/lib/auth-client";

interface Item { id: string; title: string; done: boolean }
type Change = ({ action: "edit" } & Item) | { action: "delete"; id: string } | ({ action: "settings" } & Data["settings"]);
interface Data { page: number; more: boolean; items: Item[]; settings: { compact: boolean; model: string } }

const field = "min-h-11 min-w-0 rounded-lg border border-current/20 bg-transparent px-3 text-base";
const button = "min-h-11 rounded-lg bg-foreground px-4 text-sm font-semibold text-background disabled:opacity-50";
const link = "min-h-11 px-1 text-sm underline underline-offset-4 disabled:opacity-40";

export function Workspace({ name, assistant }: { name: string; assistant: boolean }) {
  const [data, setData] = useState<Data>();
  const [title, setTitle] = useState("");
  const [editing, setEditing] = useState<Item>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const sync = useCallback(async (body?: Change | { action: "create"; title: string }, page = 0) => {
    setBusy(true);
    setError("");
    setStatus("");
    const request = async (changes?: object) => {
      const res = await fetch("/api/workspace?page=" + page, changes
        ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(changes) }
        : { cache: "no-store" });
      if (res.status === 401) window.location.replace("/sign-in");
      if (!res.ok) throw new Error((await res.json()).error ?? "Could not load your changes.");
      return res.json();
    };
    try {
      if (body) {
        await request(body);
        setStatus("Saved");
        if (body.action === "edit") setEditing(undefined);
        if (body.action === "edit" || body.action === "settings") return true;
        if (body.action === "create") { setTitle(""); setEditing(undefined); }
      }
      const next: Data = await request();
      if (!next.items.length && page > 0) {
        page--;
        setData(await request());
      } else setData(next);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check your connection and try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => { void sync(); }, [sync]);
  function update(change: Change) {
    if (!data || busy) return;
    // Keep controlled inputs responsive while the server confirms the change.
    if (change.action === "settings") {
      setData({ ...data, settings: { model: change.model, compact: change.compact } });
    } else if (change.action === "edit") {
      const { id, title, done } = change;
      setData({ ...data, items: data.items.map((item) => item.id === id ? { id, title: title.trim(), done } : item) });
    }
    void sync(change, data.page).then((ok) => { if (!ok) setData(data); });
  }
  const go = (page: number) => { setEditing(undefined); void sync(undefined, page); };

  return (
    <main className="mx-auto max-w-3xl px-5 py-6 sm:py-12">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-current/15 pb-4">
        <h1 className="text-2xl font-semibold tracking-tight">__APP_NAME__</h1>
        <div className="flex items-center gap-3 text-sm">
          <span className="max-w-40 truncate">{name}</span>
          <button className={link} onClick={async () => {
            const result = await signOut();
            if (result.error) setError("Sign out failed. Try again.");
            else window.location.replace("/sign-in");
          }}>Sign out</button>
        </div>
      </header>
      {error && <p role="alert" className="my-3 text-red-700">{error} <button className={link} onClick={() => void sync(undefined, data?.page)}>Reload</button></p>}
      {!data ? busy && <p className="py-6">Loading your list…</p> :
        <fieldset disabled={busy} className="min-w-0">
          <div className="mt-7 flex items-baseline justify-between">
            <h2 className="text-lg font-semibold">Your list</h2>
            <span role="status" className="text-sm">{busy ? "Saving…" : status}</span>
          </div>
          <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void sync({ action: "create", title }); }}>
            <input className={field + " flex-1"} aria-label="New task" placeholder="What needs doing?" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} required />
            <button className={button} disabled={!title.trim()}>Add</button>
          </form>
          {!data.items.length && <p className="py-8 text-sm">Add your first task above. Only you can see this list.</p>}
          <ul className="mt-4 divide-y divide-current/10">
            {data.items.map((task) => <li key={task.id} className={data.settings.compact ? "" : "py-2"}>
              {editing?.id === task.id ? (
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); update({ action: "edit", ...editing }); }}>
                  <input className={field + " flex-1"} aria-label="Edit task" required maxLength={160} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
                  <button className={button} disabled={!editing.title.trim()}>Save</button>
                  <button type="button" className={link} onClick={() => setEditing(undefined)}>Cancel</button>
                </form>
              ) : (
                <div className="flex items-center gap-3">
                  <label className="flex min-h-11 min-w-0 flex-1 items-center gap-3">
                    <input className="size-5 shrink-0" type="checkbox" checked={task.done} onChange={() => update({ action: "edit", ...task, done: !task.done })} />
                    <span className={"min-w-0 [overflow-wrap:anywhere] " + (task.done ? "line-through opacity-60" : "")}>{task.title}</span>
                  </label>
                  <button className={link} onClick={() => setEditing(task)}>Edit</button>
                  <button className={link} onClick={() => confirm("Delete this task?") && update({ action: "delete", id: task.id })}>Delete</button>
                </div>
              )}
            </li>)}
          </ul>
          {(data.page > 0 || data.more) && <nav aria-label="Task pages" className="mt-3 flex items-center justify-between text-sm">
            <button className={link} disabled={!data.page} onClick={() => go(data.page - 1)}>Previous</button>
            <span>Page {data.page + 1}</span>
            <button className={link} disabled={!data.more} onClick={() => go(data.page + 1)}>Next</button>
          </nav>}
          <details className="mt-6 border-t border-current/15">
            <summary className="cursor-pointer py-4 font-semibold">Account settings</summary>
            <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={data.settings.compact} onChange={() => update({ action: "settings", ...data.settings, compact: !data.settings.compact })} />Compact rows</label>
            {assistant && <label className="flex flex-wrap items-center gap-3">OpenRouter model
              <select className={field} value={data.settings.model} onChange={(e) => update({ action: "settings", ...data.settings, model: e.target.value })}>
                <option value="claude">Claude</option><option value="openai">OpenAI</option><option value="gemini">Gemini</option>
              </select>
            </label>}
          </details>
          {assistant && <Link className={link + " inline-flex items-center"} href="/assistant">Open my AI assistant</Link>}
        </fieldset>
      }
    </main>
  );
}
