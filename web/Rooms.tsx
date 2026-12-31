import { useEffect, useState } from "react";
import type { Rooms } from "../server/types.ts";
import { api, useAction, type Connections } from "./api.ts";
import { Dot, Err, Section } from "./bits.tsx";

const and = (names: string[]) => new Intl.ListFormat("en").format(names);

/** The one server that the live rooms of all apps share. */
export function RoomsPart({ c }: { c: Connections }) {
  const [r, setR] = useState<Rooms>();
  const { busy, error, act } = useAction();
  const call = (method: string) => act(async () => setR((await api<{ rooms: Rooms }>(method, "/api/rooms")).rooms));
  useEffect(() => void call("GET"), []);
  const waiting = r?.on && r.without.length > 0 && <p className="max-w-prose">{and(r.without)} {r.without.length > 1 ? "have" : "has"} rooms in the code, and {r.without.length > 1 ? "get" : "gets"} them the next time you ship.</p>;
  return (
    <Section title="Live rooms" note="Lets friends play or work together at the same moment, from different places. All your apps share one small server on your Fly.io.">
      {!r ? !error && <p className="text-soft">Loading…</p>
        : r.on ? (
          <div className="space-y-2">
            <p className="flex items-center gap-2.5"><Dot state="ok" /><span className="font-medium">On</span></p>
            <p className="max-w-prose">{r.apps.length ? `${and(r.apps)} ${r.apps.length > 1 ? "use" : "uses"} it.` : "No app uses it yet. Games and apps where people meet live get it when you ship them."} It stops by itself when nobody is in a room, and the first person to come back waits a few seconds.</p>
            {waiting}
            <p className="flex flex-wrap items-center gap-x-5">
              {r.old && <button className="btn" disabled={busy} onClick={() => confirm("Update the room server? Rooms that are open now are interrupted for a few seconds.") && void call("POST")}>{busy ? "Updating…" : "Update it"}</button>}
              <button className="link min-h-9 disabled:opacity-50" disabled={busy} onClick={() => confirm(`Delete the room server from your Fly.io? ${r.apps.length ? `People can't meet in ${and(r.apps)} until you set it up again and ship ${r.apps.length > 1 ? "them" : "it"}.` : "No app uses it."}`) && void call("DELETE")}>Turn off</button>
            </p>
          </div>
        ) : !c.fly.ok ? <p>Connect <a href="#/marketplace/fly" className="link">Fly.io</a> first. The server runs there.</p> : (
          <div className="space-y-3">
            <p className="max-w-prose">It costs about $2.20 a month if someone is always in a room, and next to nothing while nobody is. Fly.io's free plan covers the first $5 once you add a card there.</p>
            <button className="btn" disabled={busy} onClick={() => void call("POST")}>{busy ? "Putting it online. This takes a few minutes…" : "Set it up"}</button>
          </div>
        )}
      <div className="mt-3 empty:hidden"><Err>{error}</Err></div>
    </Section>
  );
}

/** What apps get without anyone setting anything up. */
export const BUILT_IN = {
  files: { name: "Photos and files", needs: true, about: "Each app keeps them in a private store of its own.", more: ["Launchpad makes the store on your Vercel when you ship an app that needs one, and deletes it with the app's hosting. Only people the app lets in can open what's in it.", "It's free up to 1 GB for all your apps together, with 2,000 uploads and 10,000 views a month. Over that, Vercel locks the files for 30 days instead of charging you. Apps shrink photos before they upload them."] },
  push: { name: "Phone notifications", needs: true, about: "News and reminders, also while the app is closed.", more: ["Shared everyday apps come with them: each person turns them on in the app's settings. Launchpad makes the keys when you ship. It's free.", "On an iPhone the app has to be on the home screen first. The app explains how. Reminders go out once an hour, so they can be up to an hour late."] },
  places: { name: "Maps, weather and calendars", needs: false, about: "Places on a map, forecasts, and dates in people's own calendar.", more: ["Ask for them in what you want built. None of them needs a key or an account.", "Maps come from OpenFreeMap and weather from Open-Meteo. Open-Meteo is free for private apps without ads or subscriptions, and both have to be credited, which the apps do."] },
  "discord-posts": { name: "Discord messages", needs: false, about: "An app posts news to a channel you choose.", more: ["Ask for it in what you want built. In Discord, open the channel's settings, then Integrations, then Webhooks, and copy the address of a new one into the app.", "Whoever has that address can post in the channel, so the app keeps it to itself and never shows it again."] },
} as const;
export type BuiltIn = keyof typeof BUILT_IN;
export const isBuiltIn = (id: string): id is BuiltIn => Object.hasOwn(BUILT_IN, id);

export function BuiltInPart({ id, c }: { id: BuiltIn; c: Connections }) {
  const { name, needs, more } = BUILT_IN[id];
  return (
    <Section title={name}>
      {needs && !c.vercel.ok ? <p className="mb-2">Connect <a href="#/marketplace/vercel" className="link">Vercel</a> first. After that there's nothing to set up.</p>
        : <p className="mb-2 flex items-center gap-2.5"><Dot state="ok" /><span className="font-medium">Nothing to set up</span></p>}
      {more.map((s) => <p key={s} className="mb-2 max-w-prose">{s}</p>)}
    </Section>
  );
}
