import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { api, useAction } from "./api.ts";
import { Err, Section } from "./bits.tsx";

interface State { on: boolean; url: string | null; problem: string | null; apps: number }

/** GitHub keeps an eye on the live apps while this computer is off. */
export function Cloud() {
  const [s, setS] = useState<State | null>(null);
  const { busy, error, act } = useAction();
  useEffect(() => void api<State>("GET", "/api/cloud").then(setS, () => {}), []);
  if (!s) return null;
  return (
    <Section title="While your computer is off">
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 size-4 accent-ink" checked={s.on} disabled={busy || (!s.on && !s.apps)} onChange={(e) => void act(async () => setS(await api<State>("PUT", "/api/cloud", { on: e.target.checked })))} />
        <span><span className="font-medium">Have GitHub watch my live apps</span><span className="block max-w-prose text-soft">Makes a private repo in your GitHub account that checks your apps every half hour and tries them in a browser four times a day, without a model or any of your keys. GitHub tells you when something breaks, and Launchpad fixes it once it's open. It uses roughly $4.50 of the $12 of Actions a free GitHub account gets each month.</span></span>
      </label>
      {busy && <p className="mt-2 ml-7 text-soft">{s.on ? "Stopping it…" : "Setting it up on GitHub…"}</p>}
      {!s.on && !s.apps && <p className="mt-2 ml-7 text-soft">Put an app online first.</p>}
      {s.url && <a className="link mt-2 ml-7 inline-flex items-center gap-1" href={`${s.url}/issues`} target="_blank" rel="noreferrer">See what it found <ExternalLink className="size-3.5" /></a>}
      <Err>{error || s.problem}</Err>
    </Section>
  );
}
