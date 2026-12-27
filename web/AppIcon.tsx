import { Bot, BookOpen, Box, Calculator, Calendar, Camera, ChartCandlestick, CloudSun, Code, CreditCard, Dumbbell, FileText, Folder, Gamepad2, GraduationCap, Heart, Image, Languages, ListChecks, Mail, Map, MessageCircle, Music, Plane, Search, ShoppingCart, TowerControl, Users, Utensils, Wrench, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { Repo } from "./api.ts";

/** In the order they're tried: the first one whose words are in the app's name wins, then in its description. */
const ICONS: Record<string, [LucideIcon, RegExp]> = {
  tower: [TowerControl, /\b(tower|radar|air ?traffic)/],
  languages: [Languages, /translat|language|vocab|dictionary|korean|spanish|japanese/],
  card: [CreditCard, /subscription|billing|payment|expense|budget|invoice|money|tip\b/],
  chart: [ChartCandlestick, /exchange|trading|stock|market|financ|crypto|portfolio/],
  map: [Map, /\bmap|atlas|geograph|location/],
  study: [GraduationCap, /practice|learn|study|quiz|course|interview|flashcard/],
  code: [Code, /\bcode|coding|visualizer|compiler|editor|developer|cpp|c\+\+/],
  bot: [Bot, /\bbot\b|agent|scraper|assistant|monitor/],
  game: [Gamepad2, /\bgame|play|platformer|puzzle|chess|delve|dungeon|terraria/],
  cart: [ShoppingCart, /grocer|shop|store|cart/],
  food: [Utensils, /recipe|food|meal|cook|restaurant/],
  calendar: [Calendar, /calendar|schedul|event|booking/],
  list: [ListChecks, /\btodo|task|checklist|habit|list\b/],
  chat: [MessageCircle, /chat|messag|forum|comment/],
  mail: [Mail, /mail|newsletter/],
  music: [Music, /music|song|audio|podcast/],
  photo: [Camera, /photo|camera/],
  image: [Image, /image|picture|draw|gallery/],
  travel: [Plane, /travel|flight|trip/],
  weather: [CloudSun, /weather|forecast/],
  fitness: [Dumbbell, /fitness|workout|gym|exercise/],
  health: [Heart, /health|medical|dating/],
  people: [Users, /social|team|roommate|friends/],
  sums: [Calculator, /calculat|convert|splitter/],
  book: [BookOpen, /book|read|history|library/],
  notes: [FileText, /note|document|blog|writing/],
  search: [Search, /search|find/],
  tools: [Wrench, /tool|utility/],
  box: [Box, /$^/],
};
export const ICON_NAMES = Object.keys(ICONS);
/** Dark on light, readable in both themes. */
const TILES = ["#ffd9a0", "#bfe3c0", "#b9dcf5", "#f7c3bd", "#d9ccf4", "#c3e6e0", "#f3d0e3", "#dfe3a6"];

function guess({ name, description }: Pick<Repo, "name" | "description">) {
  const words = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  for (const s of [words(name), words(description)]) for (const [k, [, r]] of Object.entries(ICONS)) if (r.test(s)) return k;
  return "";
}
const pick = (id: string) => TILES[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TILES.length];

/** The app's own icon if it has one, else one that suits its name, else its first letter. */
export function AppIcon({ repo, icon = repo.icon, className = "size-6" }: { repo: Pick<Repo, "id" | "name" | "description" | "icon">; icon?: string | null; className?: string }) {
  const [none, setNone] = useState(false);
  if (!icon && !none) return <img src={`/api/repos/${repo.id}/icon`} alt="" className={`${className} shrink-0 rounded-md object-contain`} onError={() => setNone(true)} />;
  const Icon = ICONS[icon || guess(repo)]?.[0];
  return <span aria-hidden="true" className={`${className} grid shrink-0 place-items-center rounded-md text-sm font-semibold text-[#17211d]`} style={{ background: pick(repo.id) }}>{Icon ? <Icon className="size-[62%]" /> : (/[\p{L}\p{N}]/u.exec(repo.name)?.[0] ?? "?").toUpperCase()}</span>;
}

/** Always shaped like a folder, so it can't be taken for an app. Its icon sits on the front. */
export function FolderIcon({ name, icon }: { name: string; icon?: string }) {
  const Icon = ICONS[icon || guess({ name, description: "" })]?.[0];
  return (
    <span aria-hidden="true" className="relative grid size-7 place-items-center">
      <Folder className="size-7 text-soft" fill={pick(name)} strokeWidth={1} />
      {Icon && <Icon className="absolute top-[38%] size-3 text-[#17211d]" strokeWidth={2.25} />}
    </span>
  );
}

/** For Options: let it be chosen, or pick one. */
export function IconChoice({ repo, busy, save }: { repo: Pick<Repo, "id" | "name" | "description" | "icon">; busy: boolean; save: (icon: string | null) => void }) {
  const box = "grid size-11 cursor-pointer place-items-center rounded-lg border border-transparent hover:border-soft aria-checked:border-ink disabled:opacity-50";
  return (
    <div>
      <p className="font-medium">Icon</p>
      <div role="radiogroup" aria-label={`Icon for ${repo.name}`} className="mt-1 flex flex-wrap gap-1">
        <button type="button" role="radio" aria-checked={!repo.icon} aria-label="Automatic" title="Choose automatically" disabled={busy} className="min-h-11 rounded-lg border border-transparent px-3 hover:border-soft aria-checked:border-ink" onClick={() => save(null)}>Automatic</button>
        {ICON_NAMES.map((n) => <button key={n} type="button" role="radio" aria-checked={repo.icon === n} aria-label={n} disabled={busy} className={box} onClick={() => save(n)}><AppIcon repo={repo} icon={n} className="size-7" /></button>)}
      </div>
    </div>
  );
}
