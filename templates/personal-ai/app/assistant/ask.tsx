"use client";
import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";

export function Ask({ action }: { action: (last: string, form: FormData) => Promise<string> }) {
  const [reply, send, pending] = useActionState(action, "");
  const router = useRouter();
  useEffect(() => { if (reply && !pending) router.refresh(); }, [reply, pending, router]);
  return (
    <form action={send} className="space-y-3">
      <label className="block">Only this question is sent to your AI provider.
        <textarea name="question" required maxLength={4000} className="mt-2 min-h-28 w-full rounded-lg border p-3" />
      </label>
      <button disabled={pending} className="min-h-11 rounded-lg bg-foreground px-4 font-semibold text-background">{pending ? "Thinking…" : "Ask"}</button>
      <p role="status" className="break-words whitespace-pre-wrap">{reply}</p>
    </form>
  );
}
