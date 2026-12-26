import { KeyRound, LogOut } from "lucide-react";
import { ago, api, useAction, usePoll } from "./api.ts";
import { Err, Section } from "./bits.tsx";

interface Key { id: string; name: string; at: number; used: number; here: boolean }
interface Device { id: string; device: string; at: number; seen: number; here: boolean }

/** On the internet only: who can get in, and where they are. */
export function Devices() {
  const { data, error: loadError, reload } = usePoll<{ passkeys: Key[]; sessions: Device[] }>("/api/gate", 30_000);
  const { busy, error, act } = useAction();
  const add = () => act(async () => {
    const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(await api("POST", "/api/gate/add/options", {}));
    const made = (await navigator.credentials.create({ publicKey }).catch((e: Error) => Promise.reject(new Error(e.name === "InvalidStateError" ? "This device already has a passkey here." : "No passkey was made.")))) as PublicKeyCredential;
    await api("POST", "/api/gate/add", { answer: made.toJSON() });
    await reload();
  });
  return (
    <Section title="Sign-in and devices" note="Only your passkeys open this Launchpad. Keep at least two, so losing a device doesn't lock you out. You're asked for one again before adding a tool that runs outside the sandbox, or pausing or removing a project.">
      {!data && !loadError && <p className="text-soft">Loading…</p>}
      {data && <><ul className="divide-y divide-line rounded-lg border border-line bg-panel">
        {data.passkeys.map((k) => (
          <li key={k.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
            <KeyRound className="size-4 shrink-0 text-soft" /><span className="min-w-0 flex-1 break-words"><span className="font-medium">{k.name}</span>{k.here && " (used here)"}<span className="mt-0.5 block text-sm text-soft">Added {ago(k.at)}, last used {ago(k.used)}</span></span>
            {data.passkeys.length > 1 && <button className="link min-h-9 disabled:opacity-50" disabled={busy} onClick={() => confirm(`Remove the passkey from ${k.name}? Whoever is signed in with it is signed out.`) && void act(async () => (await api("DELETE", `/api/gate/passkeys/${encodeURIComponent(k.id)}`), reload()))}>Remove</button>}
          </li>
        ))}
      </ul>
      <p className="mt-4 font-medium">Signed in now</p>
      <ul className="mt-1 space-y-1 text-soft">{data.sessions.map((s) => <li key={s.id}>{s.device}{s.here ? ", this one" : `, last seen ${ago(s.seen)}`}</li>)}</ul></>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn" disabled={busy} onClick={() => void add()}><KeyRound className="size-4" /> Add a passkey</button>
        {(data?.sessions.length ?? 0) > 1 && <button className="btn" disabled={busy} onClick={() => void act(async () => (await api("POST", "/api/gate/leave-others"), reload()))}>Sign out everywhere else</button>}
        <button className="btn" disabled={busy} onClick={() => void act(async () => (await api("POST", "/api/gate/leave"), location.reload()))}><LogOut className="size-4" /> Sign out</button>
      </div>
      <div className="mt-2 empty:hidden"><Err>{error || loadError}</Err></div>
    </Section>
  );
}
