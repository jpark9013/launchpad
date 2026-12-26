import { useState } from "react";
import { api, money, useAction, usePoll, type FreeAi, type LiveRepo } from "./api.ts";
import { Err } from "./bits.tsx";

/** Who pays for the AI inside an app: its visitors, and the owner for a few free uses if they choose. */
export function AppAi({ repo }: { repo: LiveRepo }) {
  const path = `/api/repos/${repo.id}/free-ai`;
  const { data, error: loadError, reload } = usePoll<FreeAi>(path, 4000);
  const [daily, setDaily] = useState("5");
  const [dollars, setDollars] = useState("5");
  const [url, setUrl] = useState("");
  const { busy, error, act } = useAction();
  if (!data) return <p className="text-soft">{loadError || "Loading…"}</p>;
  const start = () => act(async () => (setUrl((await api<{ url: string }>("POST", path, { daily: Number(daily), dollars: Number(dollars) })).url), await reload()));
  const amount = (n: number) => (n ? money(n) : "$0");
  const form = (
    <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(e) => (e.preventDefault(), void start())}>
      <label className="font-medium">Free uses per visitor a day<input className="field mt-1 block w-28 font-normal" type="number" min={1} max={50} required value={daily} onChange={(e) => setDaily(e.target.value)} /></label>
      <label className="font-medium">Most it may cost you, in dollars<input className="field mt-1 block w-28 font-normal" type="number" min={1} max={100} required value={dollars} onChange={(e) => setDollars(e.target.value)} /></label>
      <button className="btn-go" disabled={busy}>{data.on ? "Approve a new amount" : "Turn on"}</button>
    </form>
  );
  return (
    <div className="max-w-2xl space-y-8">
      <section>
        <h2 className="text-base font-semibold">Free uses</h2>
        <p className="mt-1 max-w-prose text-soft">Visitors pay for AI with their own ChatGPT or OpenRouter account. You can let each one try it a few times a day first, on your OpenRouter credit. OpenRouter stops at the amount you approve, whatever happens in the app.</p>
        {data.on && (
          <div className="mt-4 space-y-2">
            <p className="font-medium">{data.gone ? "The key was deleted at OpenRouter, so free uses have stopped." : `On: ${data.daily} a day for each visitor`}</p>
            {data.limit !== null && data.left !== null && <p>{amount(data.limit - data.left)} of {amount(data.limit)} used{data.monthly ? " this month" : ". When it's gone, free uses stop until you approve a new amount"}.</p>}
            {data.limit === null && !data.gone && <p className="text-soft">OpenRouter didn't say how much has been used. Trying again.</p>}
            <p className="flex flex-wrap items-center gap-x-5">
              <button className="link min-h-9 disabled:opacity-50" disabled={busy} onClick={() => void act(async () => (await api("DELETE", path), await reload()))}>Turn off</button>
              <a className="link inline-flex min-h-9 items-center" href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer">Your OpenRouter keys</a>
            </p>
            <p className="max-w-prose text-soft">Changes here reach the live app the next time you press Ship. To stop free uses at once, delete the key at OpenRouter.</p>
          </div>
        )}
        {data.waiting ? <p className="mt-4">Approve it on the OpenRouter page that opened in your browser, and leave the limit as it is.{url && <> <a className="link" href={url} target="_blank" rel="noreferrer">Open it again</a></>}</p> : form}
        <div className="mt-3 empty:hidden"><Err>{error || data.error}</Err></div>
      </section>
      <section>
        <h2 className="text-base font-semibold">ChatGPT sign-in</h2>
        <p className="mt-1 max-w-prose text-soft">Visitors always see OpenRouter. ChatGPT appears once OpenAI has approved this website, and is then used first. Ask for that with <a className="link" href="https://openai.com/form/sign-in-with-chatgpt-interest/" target="_blank" rel="noreferrer">OpenAI's form</a>.</p>
        <p className="mt-2 max-w-prose text-soft">When OpenAI gives you a client ID, save it under Secrets as <span className="font-mono text-sm">CHATGPT_CLIENT_ID</span>, with <span className="font-mono text-sm">CHATGPT_CLIENT_SECRET</span> if there is one, and press Ship.{repo.liveUrl && <> The callback address to give them is <span className="font-mono text-sm break-all">{new URL("/api/ai/chatgpt", repo.liveUrl).href}</span>.</>}</p>
      </section>
    </div>
  );
}
