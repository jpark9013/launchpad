import { useState } from "react";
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
      </div>
    </Section>
  );
}

function Choice<T extends string>({ name, options, value, onPick, swatch }: { name: string; options: [T, string][]; value: T; onPick: (v: T) => void; swatch?: boolean }) {
  return (
    <fieldset>
      <legend className="mb-1.5 font-medium">{name}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([v, label]) => (
          <label key={v} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-line bg-panel px-3.5 hover:border-soft has-checked:border-ink has-checked:font-semibold has-checked:ring-1 has-checked:ring-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink">
            <input type="radio" className="sr-only" name={name} checked={value === v} onChange={() => onPick(v)} />
            {swatch && <span aria-hidden="true" data-accent={v} className="size-4 rounded-full bg-go ring-1 ring-ink/20" />}
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
