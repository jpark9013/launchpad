"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import type { Way } from "@/components/other-ways";
import { remember } from "@/data/local";
import { call } from "@/data/sync";
import { app } from "@/lib/app";
import { Avatars } from "@/ui/bits";
import { Button, Field, Input } from "@/ui/controls";

interface Found { id: string; name: string; people: { id: string; name: string }[]; me: { name: string } | null; already: boolean }

/** Where an invitation ends up: whose it is, and one field to be in. */
export function Join({ ways }: { ways: Way[] }) {
  const [link, setLink] = useState(""), [found, setFound] = useState<Found>(), [problem, setProblem] = useState(""), [name, setName] = useState(""), [tried, setTried] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => {
    const at = location.hash.slice(1) || sessionStorage.getItem("invite") || "";
    setLink(at);
    sessionStorage.setItem("invite", at); // for signing in first and coming back
    void call<Found>("PUT", "/api/join", { link: at }).then(setFound, (e: Error) => setProblem(e.message));
  }, []);
  const join = async (e?: FormEvent) => {
    (e?.preventDefault(), setTried(true));
    if (!found?.me && !name.trim()) return;
    setBusy(true);
    try {
      if (!found!.me) {
        const r = await fetch("/api/auth/sign-in/anonymous", { method: "POST", headers: { "content-type": "application/json", "x-invite-code": link, "x-name": encodeURIComponent(name.trim()) }, body: "{}" });
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.message ?? "That didn't work. Try again in a moment.");
      }
      const { id } = await call<{ id: string }>("POST", "/api/join", { link });
      (sessionStorage.removeItem("invite"), await remember("open", id), location.replace("/"));
    } catch (x) { (setProblem((x as Error).message), setBusy(false)); }
  };
  if (!found) return <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-5 px-6">{problem ? <><h1 className="text-3xl">This link doesn't open anything</h1><p className="text-soft">{problem}</p><Link href="/" className="font-semibold underline underline-offset-4">Go to {app.name}</Link></> : <p role="status" className="text-soft">One moment…</p>}</main>;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-7 px-6 py-10">
      <div>
        <p className="mb-4"><Avatars people={found.people} size={44} most={5} /></p>
        <h1 className="text-4xl [overflow-wrap:anywhere]">{found.already ? `You're in ${found.name}` : `Join ${found.name}`}</h1>
        <p className="mt-3 text-lg text-soft">{found.people.length ? `${new Intl.ListFormat("en").format([...found.people.slice(0, 3).map((p) => p.name), ...(found.people.length > 3 ? ["others"] : [])])} ${found.people.length === 1 ? "is" : "are"} using ${app.name} for this ${app.group}.` : app.about}</p>
      </div>
      <form onSubmit={join} className="space-y-4">
        {!found.me && <Field label="Your name" wrong={tried && !name.trim() ? "Say who you are, so the others know." : undefined}>{(p) => <Input {...p} autoComplete="given-name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />}</Field>}
        {problem && <p role="alert" className="font-medium text-bad">{problem}</p>}
        <Button type="submit" look="main" busy={busy} className="min-h-13 w-full text-lg">{found.already ? "Open it" : found.me ? `Join as ${found.me.name}` : "Join"}</Button>
      </form>
      {!found.me && <p className="text-soft">Have an account? <Link href="/sign-in?then=join" className="font-semibold text-ink underline underline-offset-4">Sign in</Link>{ways.length > 0 && ` with your email${ways.length > 1 ? "," : " or"} ${ways.map((w) => w[0].toUpperCase() + w.slice(1)).join(" or ")}`} first.</p>}
    </main>
  );
}
