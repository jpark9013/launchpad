"use client";
import Link from "next/link";
import { useState } from "react";
import { requestPasswordReset, resetPassword } from "@/lib/auth-client";
import { Button, Field, Input } from "@/ui/controls";

export function ResetForm({ token, expired }: { token?: string; expired: boolean }) {
  const [error, setError] = useState(expired ? "That link has been used or is too old. Send yourself a new one." : ""), [busy, setBusy] = useState(false), [sent, setSent] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget), email = String(form.get("email"));
    (setBusy(true), setError(""));
    const { error } = token ? await resetPassword({ token, newPassword: String(form.get("password")) }) : await requestPasswordReset({ email, redirectTo: "/reset" });
    setBusy(false);
    if (error) return setError(error.status === 429 ? "Too many attempts. Try again in an hour." : /token/i.test(error.message ?? "") ? "That link has been used or is too old. Go back and send yourself a new one." : (error.message ?? "That didn't work. Try again."));
    if (token) location.assign("/sign-in");
    else setSent(email);
  }
  if (sent) return <p role="status" className="text-lg text-soft">If there's an account for {sent}, an email with a link is on its way. It works for one hour. Look in your spam folder if you don't see it.</p>;
  return (
    <form onSubmit={submit} className="space-y-5">
      {token ? <Field key="password" label="New password" hint="10 characters or more.">{(p) => <Input {...p} name="password" type="password" required minLength={10} autoComplete="new-password" />}</Field>
        : <Field key="email" label="Email">{(p) => <Input {...p} name="email" type="email" required autoComplete="email" />}</Field>}
      {error && <p role="alert" className="font-medium text-bad">{error}</p>}
      <Button type="submit" look="main" busy={busy} className="min-h-13 w-full text-lg">{token ? "Save and sign in" : "Send me a link"}</Button>
      <p><Link href="/sign-in" className="font-semibold text-ink underline underline-offset-4">Back to signing in</Link></p>
    </form>
  );
}
