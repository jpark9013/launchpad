import { permission } from "./native.ts";
import { useEffect, useState } from "react";
import { Section } from "./bits.tsx";

interface Look { theme: "system" | "light" | "dark"; accent: "yellow" | "coral" | "mint" | "sky" | "lilac"; size: "small" | "normal" | "large" | "huge" }
declare global {
  /** From public/appearance.js, which runs before the page is drawn. */
  interface Window { appearance: { get(): Look; set(change: Partial<Look>): Look } }
}

const THEMES: [Look["theme"], string][] = [["system", "Match my computer"], ["light", "Light"], ["dark", "Dark"]];
const SIZES: [Look["size"], string][] = [["small", "Small"], ["normal", "Normal"], ["large", "Large"], ["huge", "Largest"]];
const ACCENTS: [Look["accent"], string][] = [["yellow", "Yellow"], ["coral", "Coral"], ["mint", "Mint"], ["sky", "Sky"], ["lilac", "Lilac"]];

export function Appearance() {
  const [look, setLook] = useState(() => window.appearance.get());
  const change = (c: Partial<Look>) => setLook(window.appearance.set(c));
  return (
    <Section title="Appearance" note="Changes right away, on this computer only.">
      <div className="space-y-5">
        <Choice name="Theme" options={THEMES} value={look.theme} onPick={(theme) => change({ theme })} />
        <Choice name="Text size" options={SIZES} value={look.size} onPick={(size) => change({ size })} />
        <Choice name="Button color" options={ACCENTS} value={look.accent} onPick={(accent) => change({ accent })} swatch />
        <Notices />
      </div>
    </Section>
  );
}

/** Ask only when the person turns them on. */
function Notices() {
  const [now, setNow] = useState<NotificationPermission>();
  useEffect(() => { void permission().then(setNow); }, []);
  return (
    <div>
      <p className="font-medium">Notifications</p>
      <p className="mt-0.5 max-w-prose text-soft">{now === "granted" ? "On. You're told when a request finishes or an app becomes ready to ship while you're elsewhere." : now === "denied" ? "Turned off for this page in your browser or system settings." : "Be told when a request finishes or an app becomes ready to ship while you're elsewhere."}</p>
      {now === "default" && <button className="btn mt-2" onClick={() => void permission(true).then(setNow)}>Turn on notifications</button>}
    </div>
  );
}

function Choice<T extends string>({ name, options, value, onPick, swatch }: { name: string; options: [T, string][]; value: T; onPick: (v: T) => void; swatch?: boolean }) {
  return (
    <fieldset>
      <legend className="mb-1.5 font-medium">{name}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([v, label]) => (
          <label key={v} className="flex min-h-(--tall) cursor-pointer items-center justify-center gap-2 max-sm:grow rounded-md border border-line bg-panel px-3.5 hover:border-soft has-checked:border-ink has-checked:font-semibold has-checked:ring-1 has-checked:ring-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink">
            <input type="radio" className="sr-only" name={name} checked={value === v} onChange={() => onPick(v)} />
            {swatch && <span aria-hidden="true" data-accent={v} className="size-4 rounded-full bg-go ring-1 ring-ink/20" />}
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
