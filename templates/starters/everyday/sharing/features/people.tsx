"use client";

import { Check, CloudOff, Copy, LogOut, Plus, Share, Trash2, UserMinus, UserPlus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { type Kind, told } from "@/data/kinds";
import { useStatus } from "@/data/store";
import { call } from "@/data/sync";
import { app } from "@/lib/app";
import { Avatar, Avatars, when } from "@/ui/bits";
import { Button, Choose, Field, IconButton, Input } from "@/ui/controls";
import { ModeChoice } from "@/ui/mode";
import { ask, Menu, Sheet } from "@/ui/sheet";
import { say } from "@/ui/toast";
import { Alerts } from "./alerts";
import { usePeople, useSession } from "./session";

const inviteUrl = (invite: string) => `${location.origin}/join#${invite}`;
const Group = app.group[0].toUpperCase() + app.group.slice(1);
/** Says what went wrong, if anything did. */
const attempt = async (does: () => Promise<unknown>) => { try { await does(); return true; } catch (e) { say((e as Error).message); return false; } };

/** The button at the top right. Shows who's in, who's here now, and whether everything has been sent. */
export function People() {
  const { people } = usePeople(), { online, unsent, problem } = useStatus(), [open, setOpen] = useState(false);
  return (
    <>
      {!online && <IconButton label="No connection" onClick={() => say(problem || (unsent ? "You're offline. What you change is kept here and sent when you're back." : "You're offline. You can keep going."))}><CloudOff className="text-soft" /></IconButton>}
      <button aria-label={app.solo ? "Settings" : people.length > 1 ? `${people.length} people. Invite, activity and settings` : "Invite people"} onClick={() => setOpen(true)} className="pressable flex min-h-11 shrink-0 items-center gap-2 rounded-full px-1.5 hover:bg-ink/6">
        {people.length > 1 || app.solo ? <Avatars people={people} most={3} size={30} /> : <span className="flex min-h-9 items-center gap-1.5 rounded-full bg-tint px-3.5 font-semibold"><UserPlus className="size-4.5" aria-hidden />Invite</span>}
      </button>
      <About open={open} close={() => setOpen(false)} />
    </>
  );
}

function About({ open, close }: { open: boolean; close: () => void }) {
  const { group } = useSession(), [part, setPart] = useState<"people" | "activity" | "settings">("people");
  const shown = app.solo && part === "people" ? "settings" : part;
  return (
    <Sheet open={open} close={close} title={app.solo ? "Settings" : group.name}>
      <Choose label="Show" className="mb-6" value={shown} onChange={setPart} options={[...(app.solo ? [] : [["people", "People"] as const]), ["activity", "Activity"], ["settings", "Settings"]]} />
      {shown === "people" ? <Members /> : shown === "activity" ? <Activity /> : <Settings close={close} />}
    </Sheet>
  );
}

function Members() {
  const { group, me, mail, reload } = useSession(), { people } = usePeople(), [copied, setCopied] = useState(false), [to, setTo] = useState(""), [busy, setBusy] = useState(false);
  const url = inviteUrl(group.invite), mine = group.role === "owner";
  const copy = () => attempt(async () => { (await navigator.clipboard.writeText(url), setCopied(true), setTimeout(() => setCopied(false), 2000)); });
  const send = () => void navigator.share({ title: app.name, text: `Join ${group.name} on ${app.name}`, url }).catch((e: Error) => e.name !== "AbortError" && copy());
  return (
    <div className="space-y-7">
      <section>
        <h3 className="text-lg">Invite people</h3>
        <p className="mt-1 mb-3 text-soft">Anyone with this link can join and change things. They only have to give a name.</p>
        <div className="flex gap-2">
          {typeof navigator !== "undefined" && "share" in navigator && <Button look="main" className="flex-1" onClick={send}><Share className="size-4.5" aria-hidden />Send link</Button>}
          <Button className="flex-1" onClick={() => void copy()}>{copied ? <Check className="size-4.5" aria-hidden /> : <Copy className="size-4.5" aria-hidden />}{copied ? "Copied" : "Copy link"}</Button>
          {mine && <Menu label="More about the link" items={[{ text: "Replace the link", does: async () => { if (await ask("Replace the link?", "Replace", "The old one stops working. Everyone who's in stays in.") && (await attempt(() => call("PATCH", `/api/groups/${group.id}`, { newLink: true })))) (await reload(), say("The old link no longer works")); } }]} />}
        </div>
        {mail && !me.guest && (
          <form className="mt-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); if (await attempt(() => call("POST", `/api/groups/${group.id}/invite`, { to: to.trim() }))) (say(`Sent to ${to.trim()}`), setTo("")); setBusy(false); }}>
            <Field label="Or email it to someone">{(p) => <div className="flex gap-2"><Input {...p} type="email" required autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)} /><Button type="submit" busy={busy}>Send</Button></div>}</Field>
          </form>
        )}
      </section>
      <ul className="divide-y divide-line">
        {people.map((p) => (
          <li key={p.id} className="flex min-h-14 items-center gap-3">
            <Avatar {...p} size={38} />
            <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.name}{p.id === me.id && <span className="font-normal text-soft"> (you)</span>}</span>{(p.here || p.owner) && <span className="block text-sm text-soft">{[p.owner && "Owner", p.here && p.id !== me.id && "Here now"].filter(Boolean).join(", ")}</span>}</span>
            {mine && p.id !== me.id && <Menu label={`${p.name}: more`} items={[{ text: "Take out", icon: <UserMinus />, bad: true, does: async () => { if (await ask(`Take ${p.name} out?`, "Take out", "What they added stays. Replace the link too, or they can use it to come back.") && (await attempt(() => call("DELETE", `/api/groups/${group.id}/people`, { who: p.id })))) say(`${p.name} is out`); } }]} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface Happened { id: number; thing: string; kind: string; by: string; at: number; act: "added" | "changed" | "removed" | "restored"; set: Record<string, unknown>; now: Record<string, unknown>; was?: Record<string, unknown> }
/** What happened in the group or, with `thing`, to one thing. For a thing `was` holds the fields as they were before each change. */
export function useActivity(thing?: string) {
  const { group } = useSession(), [events, setEvents] = useState<Happened[]>(), [more, setMore] = useState(false), [problem, setProblem] = useState("");
  const get = async (before?: number) => {
    try {
      const r = await call<{ events: Happened[]; more: boolean }>("GET", `/api/groups/${group.id}/activity?${new URLSearchParams({ ...(thing && { thing }), ...(before && { before: String(before) }) })}`);
      (setEvents((e) => (before ? [...(e ?? []), ...r.events] : r.events)), setMore(r.more), setProblem(""));
    } catch (e) { setProblem((e as Error).message); }
  };
  useEffect(() => void get(), [group.id, thing]);
  return { events, more, problem, older: () => void get(events?.at(-1)?.id) };
}
export const sentence = (e: Happened) => (told[e.kind as Kind] as unknown as undefined | ((now: object, did: object) => string | null))?.(e.now, { set: e.set, added: e.act === "added", removed: e.act === "removed" }) ?? null;

function Activity() {
  const { events, more, problem, older } = useActivity(), { nameOf, me } = usePeople(), { me: self } = useSession();
  if (!events) return <p className="py-6 text-center text-soft">{problem || "Loading…"}</p>;
  const lines = events.flatMap((e) => { const text = e.act === "restored" ? sentence({ ...e, act: "added" })?.replace(/^added/, "brought back") : sentence(e); return text ? [{ ...e, text }] : []; });
  return (
    <div>
      {!lines.length && <p className="py-6 text-center text-soft">Nothing has happened yet.</p>}
      <ol className="space-y-4">{lines.map((e) => <li key={e.id} className="flex gap-3"><Avatar id={e.by} name={e.by === me ? self.name : nameOf(e.by)} size={32} /><p className="min-w-0 [overflow-wrap:anywhere]"><b className="font-semibold">{nameOf(e.by)}</b> {e.text}<span className="block text-sm text-soft">{when(e.at)}</span></p></li>)}</ol>
      {more && <Button className="mt-5 w-full" onClick={older}>Show older</Button>}
    </div>
  );
}

function Settings({ close }: { close: () => void }) {
  const { me, group, groups, open, reload, leave } = useSession(), { people } = usePeople();
  const [name, setName] = useState(group.name), [fresh, setFresh] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => setName(group.name), [group.name, group.id]);
  const mine = group.role === "owner", clean = name.trim();
  return (
    <div className="space-y-8">
      {me.guest && <section className="rounded-(--radius-s) bg-tint p-4"><p className="font-semibold">You're here with only a name</p><p className="mt-1 mb-3 text-soft">Add an email address, or you can't get back in from another device or after clearing this browser.</p><Link href="/sign-up" className="pressable inline-flex min-h-11 items-center rounded-(--radius-s) bg-accent px-4 font-bold text-on-accent">Add an email address</Link></section>}
      {!app.solo && (
        <form onSubmit={async (e) => { e.preventDefault(); if (clean && (await attempt(() => call("PATCH", `/api/groups/${group.id}`, { name: clean })))) (await reload(), say("Renamed")); }}>
          <Field label={`Name of this ${app.group}`} wrong={clean ? undefined : "Give it a name."}>{(p) => <div className="flex gap-2"><Input {...p} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />{clean && clean !== group.name && <Button type="submit" look="main">Save</Button>}</div>}</Field>
        </form>
      )}
      {!app.solo && (
        <section>
          <h3 className="mb-2 text-lg">Your {app.groups}</h3>
          <ul className="space-y-1">{groups.map((g) => <li key={g.id}><button aria-current={g.id === group.id || undefined} onClick={() => (open(g.id), close())} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-(--radius-s) px-3 text-left font-medium hover:bg-ink/6 aria-[current=true]:bg-tint"><span className="truncate">{g.name}</span>{g.id === group.id && <Check className="size-5 shrink-0 text-accent" aria-hidden />}</button></li>)}</ul>
          {!me.guest && (fresh === null ? <Button look="plain" className="mt-1 -ml-1" onClick={() => setFresh("")}><Plus className="size-4.5" aria-hidden />New {app.group}</Button> : (
            <form className="mt-3 flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (!fresh.trim()) return; setBusy(true); let id = ""; if (await attempt(async () => { ({ id } = await call<{ id: string }>("POST", "/api/groups", { name: fresh.trim() })); })) (await reload(), open(id), close()); setBusy(false); }}><Input autoFocus aria-label={`Name of the new ${app.group}`} placeholder={`${Group} name`} maxLength={60} value={fresh} onChange={(e) => setFresh(e.target.value)} /><Button type="submit" look="main" busy={busy}>Create</Button></form>
          ))}
        </section>
      )}
      <Alerts />
      <section><h3 className="mb-2 text-lg">Look</h3><ModeChoice /></section>
      <section className="border-t border-line pt-4">
        <p className="mb-2 text-soft">Signed in as {me.name}</p>
        <div className="-ml-4 flex flex-col items-start">
          {!me.guest && <Button look="plain" onClick={() => void leave()}><LogOut className="size-4.5" aria-hidden />Sign out</Button>}
          {!app.solo && people.length > 1 && <Button look="plain" onClick={async () => { if (await ask(`Leave ${group.name}?`, "Leave", "What you added stays. You need the link to come back.") && (await attempt(() => call("DELETE", `/api/groups/${group.id}/people`, { who: me.id })))) (await reload(), close()); }}><UserMinus className="size-4.5" aria-hidden />Leave {group.name}</Button>}
          {!app.solo && mine && <Button look="plain" className="text-bad" onClick={async () => { if (await ask(`Delete ${group.name}?`, "Delete it", "It's deleted for everyone, with everything in it. This can't be undone.") && (await attempt(() => call("DELETE", `/api/groups/${group.id}`)))) (await reload(), close()); }}><Trash2 className="size-4.5" aria-hidden />Delete {group.name}</Button>}
        </div>
      </section>
    </div>
  );
}
