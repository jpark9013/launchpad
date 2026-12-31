"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { call } from "@/data/sync";
import { signIn, signUp } from "@/lib/auth-client";
import { Button, Field, Input } from "@/ui/controls";
import { Honeypot } from "./honeypot";

/** Why someone came back from Google without being signed in. */
const REFUSED = new Map([
  ["access_denied", "Google sign-in was cancelled."],
  ["signup_disabled", "There's no account for that Google address yet. Create one first."],
  ["account_not_linked", "There's already an account with that email. Sign in with its password."],
]);

/** `name` is a guest's, who came through a link and is now adding an address: their place in the group is their invite. */
export function AuthForm({ mode, name, needsInvite = false, google = false }: { mode: "sign-in" | "sign-up"; name?: string; needsInvite?: boolean; google?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [invited, setInvited] = useState(Boolean(name));
  const creating = mode === "sign-up";

  // Invite links look like /sign-up#code=... so the code never reaches server logs. This tab keeps it, because going to Google and back drops it.
  useEffect(() => {
    const given = new URLSearchParams(window.location.hash.slice(1)).get("code") ?? sessionStorage.getItem("invite") ?? "";
    (setCode(given), setInvited((i) => i || Boolean(given)));
    if (name) void call<{ groups: { invite: string }[] }>("GET", "/api/groups").then((r) => r.groups[0] && setCode(r.groups[0].invite), () => {});
    const refused = new URLSearchParams(window.location.search).get("error");
    if (refused) setError(REFUSED.get(refused) ?? "Google sign-in didn't work. Try again, or use your email and password.");
  }, [name]);
  /** Someone on their way into a group goes on to it. */
  const next = () => (!name && sessionStorage.getItem("invite")?.length === 22 ? "/join" : "/");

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
    window.location.assign(next());
  }

  async function withGoogle() {
    setBusy(true);
    setError("");
    if (code.trim()) sessionStorage.setItem("invite", code.trim());
    const { error } = await signIn.social(
      { provider: "google", requestSignUp: creating, callbackURL: next(), errorCallbackURL: creating ? "/sign-up" : "/sign-in" },
      { headers: { "x-invite-code": code.trim() } },
    );
    setBusy(false); // the browser is on its way to Google, and may come back to this page
    if (error) explain(error);
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {name && <p className="-mt-3 text-soft">Everything stays as it is, and you can get back to it from any device.</p>}
      {creating && <Field label="Name">{(p) => <Input {...p} name="name" required maxLength={80} autoComplete="name" defaultValue={name} />}</Field>}
      <Field label="Email">{(p) => <Input {...p} name="email" type="email" required autoComplete="email" />}</Field>
      <Field label="Password" hint={creating ? "10 characters or more." : undefined}>{(p) => <Input {...p} name="password" type="password" required minLength={creating ? 10 : undefined} autoComplete={creating ? "new-password" : "current-password"} />}</Field>
      {creating && needsInvite && !(invited && code) && <Field label="Invite code" hint="From whoever runs this app.">{(p) => <Input {...p} value={code} onChange={(e) => setCode(e.target.value)} required autoComplete="off" />}</Field>}
      {creating && <Honeypot />}
      {error && <p role="alert" className="font-medium text-bad">{error}{creating && invited && /invite code/.test(error) && <> <button type="button" className="underline" onClick={() => (setInvited(false), setError(""))}>Enter another</button></>}</p>}
      <Button type="submit" look="main" busy={busy} className="min-h-13 w-full text-lg">{creating ? "Create account" : "Sign in"}</Button>
      {google && (
        // Google asks for its logo in colour, on a plain light button.
        <button type="button" disabled={busy} onClick={withGoogle} className="pressable flex min-h-13 w-full items-center justify-center gap-2.5 rounded-(--radius-s) border border-[#747775] bg-white px-4 font-medium text-[#1f1f1f] disabled:opacity-60">
          <img src="/google.png" alt="" width={20} height={20} />
          Continue with Google
        </button>
      )}
      <p className="text-soft">
        {name ? "" : creating ? "Already have an account? " : "New here? "}
        <Link href={name ? "/" : creating ? "/sign-in" : "/sign-up"} className="font-semibold text-ink underline underline-offset-4">
          {name ? "Not now" : creating ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </form>
  );
}
