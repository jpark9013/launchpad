"use client";
import Link from "next/link";
import { useState } from "react";
import { requestPasswordReset, resetPassword } from "@/lib/auth-client";

const field = "mt-1 block w-full rounded-md border border-current/25 bg-transparent px-3 py-2.5 text-base";

export function ResetForm({ token, expired }: { token?: string; expired: boolean }) {
  const [error, setError] = useState(expired ? "That link has been used or is too old. Send yourself a new one." : "");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState("");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget), email = String(form.get("email"));
    setBusy(true);
    setError("");
    const { error } = token ? await resetPassword({ token, newPassword: String(form.get("password")) }) : await requestPasswordReset({ email, redirectTo: "/reset" });
    setBusy(false);
    if (error) return setError(error.status === 429 ? "Too many attempts. Try again in an hour." : /token/i.test(error.message ?? "") ? "That link has been used or is too old. Go back and send yourself a new one." : (error.message ?? "That didn't work. Try again."));
    if (token) window.location.assign("/sign-in");
    else setSent(email);
  }

  if (sent) return <p role="status">If there's an account for {sent}, an email with a link is on its way. It works for one hour. Look in your spam folder if you don't see it.</p>;
  return (
    <form onSubmit={submit} className="space-y-4">
      {token ? (
        <label className="block text-sm font-medium">
          New password (10 characters or more)
          <input key="password" name="password" type="password" required minLength={10} autoComplete="new-password" className={field} />
        </label>
      ) : (
        <label className="block text-sm font-medium">
          Email
          <input key="email" name="email" type="email" required autoComplete="email" className={field} />
        </label>
      )}
      {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
      <button disabled={busy} className="min-h-11 w-full rounded-md bg-foreground px-4 font-medium text-background disabled:opacity-60">{busy ? "One moment…" : token ? "Save and sign in" : "Send me a link"}</button>
      <p className="text-sm"><Link href="/sign-in" className="underline underline-offset-4">Back to signing in</Link></p>
    </form>
  );
}
