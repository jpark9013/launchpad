"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** The same shape as AiAccess in lib/ai.ts, which only runs on the server. */
interface Access { chatgpt: boolean | null; openrouter: boolean; free: number }

/** Sign-in for the app's AI features. Restyle it to match the app; keep both choices, ChatGPT first, and keep saying whose account pays. */
export function AiConnect({ access }: { access: Access }) {
  const path = usePathname();
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(new URLSearchParams(window.location.search).get("ai") === "failed"), []);
  const { chatgpt, openrouter, free } = access;
  // Plain links: they leave the site.
  const to = (account: "chatgpt" | "openrouter") => `/api/ai/connect?with=${account}&back=${encodeURIComponent(path)}`;
  const button = "inline-flex min-h-11 items-center rounded-md border px-4 font-medium";
  if (chatgpt || openrouter) {
    return (
      <div className="max-w-prose text-sm">
        <p>
          {chatgpt
            ? `AI runs on your ChatGPT plan, and only when you ask for it here.${openrouter ? " If your plan is at its limit, your OpenRouter account pays instead." : ""}`
            : "AI runs on your OpenRouter account, and only when you ask for it here."}{" "}
          {openrouter && <>You can see what was used, or cancel this app's access, in <a className="underline" href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer">your OpenRouter settings</a>.</>}
        </p>
        <p className="flex flex-wrap gap-x-4">
          {chatgpt === false && <a className="inline-flex min-h-11 items-center underline" data-oai-siwc-button href={to("chatgpt")}>Continue with ChatGPT instead</a>}
          {!openrouter && <a className="inline-flex min-h-11 items-center underline" href={to("openrouter")}>Add OpenRouter as a backup</a>}
          <button className="min-h-11 underline" onClick={() => void fetch("/api/ai/disconnect", { method: "POST" }).then(() => router.refresh())}>Sign out of AI</button>
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {failed && <p role="alert">The sign-in didn't finish. Try again.</p>}
      {free > 0 && <p>{free === 1 ? "You have 1 free use left today." : `You have ${free} free uses left today.`} Sign in for more.</p>}
      <div className="flex flex-wrap gap-2">
        {chatgpt === false && <a className={button} data-oai-siwc-button href={to("chatgpt")}>Continue with ChatGPT</a>}
        <a className={button} href={to("openrouter")}>Continue with OpenRouter</a>
      </div>
      <p className="max-w-prose text-sm">
        {chatgpt === false && "ChatGPT uses the plan you already have. "}
        OpenRouter gives you Claude, OpenAI and Gemini models from one account, and you pay there for what you use, up to a limit you choose. This site doesn't keep your sign-in.
      </p>
    </div>
  );
}
