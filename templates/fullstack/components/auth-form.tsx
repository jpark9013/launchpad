"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { signIn, signUp } from "@/lib/auth-client";
import { Honeypot } from "./honeypot";

/** Why someone came back from Google without being signed in. */
const REFUSED = new Map([
  ["access_denied", "Google sign-in was cancelled."],
  ["signup_disabled", "There's no account for that Google address yet. Create one first."],
  ["account_not_linked", "There's already an account with that email. Sign in with its password."],
]);

const field = "mt-1 block w-full rounded-md border border-current/25 bg-transparent px-3 py-2.5 text-base";

export function AuthForm({ mode, needsInvite = false, google = false }: { mode: "sign-in" | "sign-up"; needsInvite?: boolean; google?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const creating = mode === "sign-up";

  // Invite links look like /sign-up#code=... so the code never reaches server logs. This tab keeps it, because going to Google and back drops it.
  useEffect(() => {
    setCode(new URLSearchParams(window.location.hash.slice(1)).get("code") ?? sessionStorage.getItem("invite") ?? "");
    const refused = new URLSearchParams(window.location.search).get("error");
    if (refused) setError(REFUSED.get(refused) ?? "Google sign-in didn't work. Try again, or use your email and password.");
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

  async function withGoogle() {
    setBusy(true);
    setError("");
    sessionStorage.setItem("invite", code.trim());
    const { error } = await signIn.social(
      { provider: "google", requestSignUp: creating, callbackURL: "/", errorCallbackURL: creating ? "/sign-up" : "/sign-in" },
      { headers: { "x-invite-code": code.trim() } },
    );
    setBusy(false); // the browser is on its way to Google, and may come back to this page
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
      {google && (
        // Google asks for its logo in colour, on a plain light button.
        <button type="button" disabled={busy} onClick={withGoogle} className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-md border border-[#747775] bg-white px-4 font-medium text-[#1f1f1f] disabled:opacity-60">
          <img src="/google.png" alt="" width={20} height={20} />
          Continue with Google
        </button>
      )}
      <p className="text-sm">
        {creating ? "Already have an account? " : "New here? "}
        <Link href={creating ? "/sign-in" : "/sign-up"} className="underline underline-offset-4">
          {creating ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </form>
  );
}
