"use client";

import { CalendarPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { subscribeLinks } from "@/common/calendar-feed";
import { type Device, usePush } from "@/common/push/client";
import { call } from "@/data/sync";
import { app } from "@/lib/app";
import { Button, Field, Select, Switch } from "@/ui/controls";
import { say } from "@/ui/toast";
import { useSession } from "./session";

interface Wants { changes: boolean; remindHour: number | null }
interface Can { key: string; canRemind: boolean; feed: string | null; wants: Wants | null }
const hour = (h: number) => new Date(2026, 0, 1, h).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Notifications on this device, and the app's dates in people's own calendar. Nothing shows where the app or the browser can't do it. */
export function Alerts() {
  const { group } = useSession(), [can, setCan] = useState<Can>(), at = `/api/groups/${group.id}/alerts`;
  useEffect(() => void call<Can>("GET", at).then(setCan, () => {}), [at]);
  const { state, turnOn, turnOff } = usePush(can?.key ?? "");
  if (!can) return null;
  const wants = can.wants ?? { changes: !app.solo, remindHour: can.canRemind ? 8 : null };
  const put = async (next: Wants, device?: Device) => {
    const before = can.wants;
    setCan({ ...can, wants: next });
    try { await call("PUT", at, { ...next, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(device && { device }) }); } catch (e) { (setCan({ ...can, wants: before }), say((e as Error).message)); if (device) throw e; }
  };
  const flip = async (on: boolean) => { try { await (on ? turnOn((d) => put(wants, d)) : turnOff((endpoint) => call("DELETE", at, { endpoint }))); } catch (e) { say((e as Error).message); } };
  const useful = !app.solo || can.canRemind, links = can.feed && subscribeLinks(`${location.origin}${can.feed}`);
  return (
    <>
      {useful && state !== "never" && state !== "checking" && (
        <section>
          <h3 className="mb-1 text-lg">Notifications</h3>
          {state === "install" ? <p className="text-soft">On an iPhone or iPad this works from the home screen: press Share, then Add to Home Screen, and open {app.name} from there.</p>
            : state === "blocked" ? <p className="text-soft">They're blocked for {app.name} in this browser's settings. Allow them there first.</p>
            : (
              <div className="space-y-2">
                <Switch label="On this device" on={state === "on"} onChange={(on) => void flip(on)} />
                {state === "on" && !app.solo && <Switch label="When someone adds or changes something" hint="Once, and then not again until you've had a look." on={wants.changes} onChange={(changes) => void put({ ...wants, changes })} />}
                {state === "on" && can.canRemind && <Field label="What's due today">{(p) => <Select {...p} value={wants.remindHour ?? ""} onChange={(e) => void put({ ...wants, remindHour: e.target.value === "" ? null : Number(e.target.value) })}><option value="">Don't remind me</option>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>At {hour(h)}</option>)}</Select>}</Field>}
              </div>
            )}
        </section>
      )}
      {links && (
        <section>
          <h3 className="mb-1 text-lg">In your own calendar</h3>
          <p className="mb-3 text-soft">Follow the dates here and they stay up to date there. The address is yours alone, so don't share it.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => { location.href = links.apple; }}><CalendarPlus className="size-4.5" aria-hidden />Apple or Outlook</Button>
            <Button onClick={() => window.open(links.google, "_blank", "noopener")}><CalendarPlus className="size-4.5" aria-hidden />Google</Button>
            <Button look="plain" onClick={() => void navigator.clipboard.writeText(`${location.origin}${can.feed}`).then(() => say("Copied"), () => say("Copying didn't work."))}>Copy the address</Button>
          </div>
        </section>
      )}
    </>
  );
}
