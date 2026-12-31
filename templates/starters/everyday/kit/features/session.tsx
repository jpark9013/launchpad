"use client";

import { Settings } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { forgetAll, load, save } from "@/data/local";
import { store, useStatus } from "@/data/store";
import { Waiting } from "@/ui/bits";
import { Button, IconButton } from "@/ui/controls";
import { ModeChoice } from "@/ui/mode";
import { ask, Sheet } from "@/ui/sheet";
import { say } from "@/ui/toast";

export interface Person { id: string; name: string; here?: boolean }
const ME: Person[] = [];
/** Everyone things can be given to. Nobody else uses this app, so there's no one to choose. */
export const usePeople = () => ({ me: "me", people: ME });

export function Session({ children }: { children: ReactNode }) {
  const { ready } = useStatus();
  useEffect(() => void store.open("me", "me"), []);
  return ready ? children : <main className="mx-auto max-w-2xl px-4 pt-20"><Waiting /></main>;
}

/** The button at the top right: how it looks, and what's kept here. */
export function People() {
  const [open, setOpen] = useState(false);
  const copy = async () => {
    const { things } = await load("me"), a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ made: new Date().toISOString(), things: things.filter((t) => !t.gone) }, null, 1)], { type: "application/json" }));
    (a.download = `${document.title.toLowerCase().replace(/\W+/g, "-")}-${new Date().toISOString().slice(0, 10)}.json`, a.click(), setTimeout(() => URL.revokeObjectURL(a.href), 5000));
  };
  const back = async (file?: File) => {
    try {
      const { things } = JSON.parse(await file!.text());
      if (!Array.isArray(things) || things.some((t) => typeof t?.id !== "string" || typeof t.data !== "object")) throw 0;
      (await save("me", things), location.reload());
    } catch { say("That isn't a copy made by this app."); }
  };
  return (
    <>
      <IconButton label="Settings" onClick={() => setOpen(true)}><Settings /></IconButton>
      <Sheet open={open} close={() => setOpen(false)} title="Settings">
        <h3 className="mb-2">Look</h3>
        <ModeChoice />
        <h3 className="mt-7">What you've saved</h3>
        <p className="mt-1 mb-3 text-soft">It's kept in this browser only. Save a copy now and then, or to move it to another device.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void copy()}>Save a copy</Button>
          <label className="pressable inline-flex min-h-11 cursor-pointer items-center rounded-(--radius-s) bg-tint px-4 font-semibold focus-within:outline-3 focus-within:outline-accent">Bring back a copy<input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => void back(e.target.files?.[0])} /></label>
        </div>
        <Button look="plain" className="mt-6 -ml-4 text-bad" onClick={async () => { if (await ask("Delete everything?", "Delete everything", "All you've saved in this app is removed from this device. This can't be undone.")) (await forgetAll(), location.reload()); }}>Delete everything</Button>
      </Sheet>
    </>
  );
}
