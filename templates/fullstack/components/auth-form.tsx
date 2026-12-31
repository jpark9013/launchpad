"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { signIn, signUp } from "@/lib/auth-client";
import { Honeypot } from "./honeypot";
import { OtherWays, refusedBecause, type Way } from "./other-ways";

const field = "mt-1 block w-full rounded-md border border-current/25 bg-transparent px-3 py-2.5 text-base";

export function AuthForm({ mode, needsInvite = false, ways = [], canReset = false }: { mode: "sign-in" | "sign-up"; needsInvite?: boolean; ways?: Way[]; canReset?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const creating = mode === "sign-up";

  // Invite links look like /sign-up#code=... so the code never reaches server logs. This tab keeps it, because going to Google or Discord and back drops it.
  useEffect(() => {
    setCode(new URLSearchParams(window.location.hash.slice(1)).get("code") ?? sessionStorage.getItem("invite") ?? "");
    const refused = new URLSearchParams(window.location.search).get("error");
    if (refused) setError(refusedBecause(refused, sessionStorage.getItem("way") as Way));
  }, []);

  function explain(error: { status: number; message?: string }) {
    setError(error.status === 429 ? "Too many attempts. Wait a minute and try again." : (error.message ?? "That didn't work. Try again."));
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    setBusy(true);
    setError("");
    const { error } = creating
      ? await signUp.email(
          { email, password, name: String(form.get("name")) },
          { headers: { "x-invite-code": code.trim(), "x-form-extra": String(form.get("company_site") ?? "") } },
        )
      : await signIn.email({ email, password });
    if (error) {
      setBusy(false);
      explain(error);
      return;
    }
    window.location.assign("/");
  }

  async function withOther(provider: Way) {
    setBusy(true);
    setError("");
    sessionStorage.setItem("invite", code.trim());
    sessionStorage.setItem("way", provider);
    const { error } = await signIn.social(
      { provider, requestSignUp: creating, callbackURL: "/", errorCallbackURL: creating ? "/sign-up" : "/sign-in" },
      { headers: { "x-invite-code": code.trim() } },
    );
    setBusy(false); // the browser is on its way there, and may come back to this page
    if (error) explain(error);
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {creating && (
        <label className="block text-sm font-medium">
          Name
          <input name="name" required maxLength={80} autoComplete="name" className={field} />
        </label>
      )}
      <label className="block text-sm font-medium">
        Email
        <input name="email" type="email" required autoComplete="email" className={field} />
      </label>
      <label className="block text-sm font-medium">
        Password{creating && " (10 characters or more)"}
        <input
          name="password"
          type="password"
          required
          minLength={creating ? 10 : undefined}
          autoComplete={creating ? "new-password" : "current-password"}
          className={field}
        />
      </label>
      {creating && needsInvite && (
        <label className="block text-sm font-medium">
          Invite code
          <input value={code} onChange={(e) => setCode(e.target.value)} required autoComplete="off" className={field} />
        </label>
      )}
      {creating && <Honeypot />}
      {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
      <button disabled={busy} className="min-h-11 w-full rounded-md bg-foreground px-4 font-medium text-background disabled:opacity-60">
        {busy ? "One moment…" : creating ? "Create account" : "Sign in"}
      </button>
      <OtherWays ways={ways} busy={busy} go={withOther} className="min-h-11 rounded-md" />
      {!creating && canReset && <p className="text-sm"><Link href="/reset" className="underline underline-offset-4">Forgot your password?</Link></p>}
      <p className="text-sm">
        {creating ? "Already have an account? " : "New here? "}
        <Link href={creating ? "/sign-in" : "/sign-up"} className="underline underline-offset-4">
          {creating ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </form>
  );
}
