import { useState } from "react";
import { api, useAction, usePoll } from "./api.ts";
import { Err, Section } from "./bits.tsx";

interface State { login: string | null; repos: string[]; local: boolean; pending: string[]; watch: string | null }

export function LocalChecks() {
  const { data, error: offline, reload } = usePoll<State>("/api/actions", 300_000);
  const { busy, error, act } = useAction();
  const [result, setResult] = useState("");
  const apply = () => {
    if (!data?.login || !confirm(`Disable all GitHub Actions workflows, including any deployments, in these repos and before Launchpad pushes to other apps owned by ${data.login}?\n\n${data.repos.join("\n")}`)) return;
    void act(async () => {
      setResult("");
      const { failed } = await api<{ failed: string[] }>("POST", "/api/actions/disable", { login: data.login, repos: data.repos });
      await reload();
      if (!failed.length) setResult("GitHub Actions is off for the selected repos.");
    });
  };
  return (
    <Section title="Local checks">
      <p className="max-w-prose text-soft">Launchpad runs each app's check command here and watches live apps while it's open. Turning off GitHub Actions also stops any deployments that use those workflows.</p>
      {data?.login ? <>
        <p className="my-2 max-w-prose">{data.local ? "Launchpad turns off Actions before pushing to repos you own." : "Apply this to the apps you own here and to future pushes from Launchpad. Organization repos stay as they are."}</p>
        <button className="btn" disabled={busy} onClick={apply}>{busy ? "Turning off Actions…" : data.local ? "Apply to all my repos here again" : "Turn off GitHub Actions"}</button>
      </> : <p className="mt-2">Sign in to GitHub above to turn off Actions.</p>}
      {data?.pending.length ? <Err>Actions may still run in {data.pending.join(", ")}. Check your GitHub permissions and apply again.</Err>
        : result && <p role="status" className="mt-2">{result}</p>}
      <Err>{error || offline || data?.watch}</Err>
    </Section>
  );
}
