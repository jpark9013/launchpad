"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Sign-in for the app's AI features. Restyle it to match the app; keep saying whose account pays. */
export function AiConnect({ connected }: { connected: boolean }) {
  const path = usePathname();
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(new URLSearchParams(window.location.search).get("ai") === "failed"), []);
  if (connected) {
    return (
      <p className="max-w-prose text-sm">
        AI runs on your own account, and only when you ask for it here. You can see what was used, or cancel this app's access, in{" "}
        <a className="underline" href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer">your OpenRouter settings</a>.{" "}
        <button className="min-h-11 underline" onClick={() => void fetch("/api/ai/disconnect", { method: "POST" }).then(() => router.refresh())}>
          Sign out of AI
        </button>
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {failed && <p role="alert">The sign-in didn't finish. Try again.</p>}
      {/* A plain link: this leaves the site. */}
      <a className="inline-flex min-h-11 items-center rounded-md border px-4 font-medium" href={`/api/ai/connect?back=${encodeURIComponent(path)}`}>
        Sign in to use AI
      </a>
      <p className="max-w-prose text-sm">
        You sign in with OpenRouter, which gives you Claude, OpenAI and Gemini models from one account. What you use here is paid from that account, up to a limit you choose. This site doesn't keep your key.
      </p>
    </div>
  );
}
