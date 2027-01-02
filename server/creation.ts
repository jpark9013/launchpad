import type { Form, Kind, Setup } from "./types.ts";

/** What people can ask for, in the words the screens use. */
export const KINDS: Record<Kind, string> = {
  web: "Website or app", service: "Always-on program", extension: "Browser extension", script: "Script or automation", addon: "Extension for another app", engine: "Game in a game engine",
};
export const isForm = (kind?: string | null): kind is Form => kind === "extension" || kind === "script" || kind === "addon" || kind === "engine";

const SITE = /\b(web ?(app|site|page)|site|dashboard|landing page)\b/i;
/** By how the request opens, since a long one mentions everything. */
function guessForm(start: string): Form | null {
  if (SITE.test(start)) return null;
  if (/\b(unreal|unity|godot|gamemaker|roblox|defold|bevy|cryengine)\b/i.test(start) && !/\b(script|tool|plug-?in|add-?on|extension) for\b/i.test(start)) return "engine";
  if (/\b(browser|chrome|firefox|edge|safari|brave|opera|chromium) (extension|add-?on|plug-?in)\b|\b(extension|add-?on|plug-?in) for (my )?(the )?(browser|chrome|firefox|edge|safari|brave|opera)\b|\buser ?scripts?\b/i.test(start)) return "extension";
  if (/\b(plug-?in|extension|add-?on|add-?in|mod)s? (for|to|in)\b|\b(vs ?code|visual studio|obsidian|figma|blender|photoshop|illustrator|premiere|after effects|lightroom|cider|spotify|slack|notion|raycast|alfred|excel|word|outlook|unity|unreal|godot|wordpress|minecraft|jetbrains|intellij|sketch|ableton|obs|zotero|jupyter) (plug-?in|extension|add-?on|add-?in|mod|theme)\b/i.test(start)) return "addon";
  if (/\b(matlab|simulink|octave|power ?shell|bash|zsh|shell|batch|apple ?script|auto ?hot ?key|python|julia|ruby|r|vba|excel|lua|node) (scripts?|macros?|functions?|automation)\b|\b(matlab|simulink|apple ?script|auto ?hot ?key|power ?shell|vba)\b|\b(command[- ]line|cli|terminal) (tool|program|utility|app)\b|\bscripts? (that|to|which|for)\b/i.test(start)) return "script";
  return null;
}

/** Without a model to ask: words for things that run by themselves, unless it's plainly a site. */
export const guessKind = (prompt: string): Kind =>
  guessForm(prompt.slice(0, 200)) ?? (/\b(bot|scrap(e|er|es|ing)|crawl(er|s|ing)?|worker|daemon|cron|background (job|service|program)|monitors?|watch(es|er) for|every (\d+ )?(minutes?|hours?|day|night|morning)|24\/7|always[- ]on|backend[- ]only)\b/i.test(prompt) && !/\b(web ?(app|site|page)|site|dashboard|landing page|chat ?bot (page|site))\b/i.test(prompt) ? "service" : "web");

export const needsAccounts = (prompt: string) =>
  !/\b(no (accounts?|sign[- ]?in|log[- ]?in|backend)|without (an? )?(accounts?|sign[- ]?in|log[- ]?in)|memory only|on (this|my) device only)\b/i.test(prompt) &&
  /\b(account|log[- ]?in|sign[- ]?(in|up)|user|persistent|postgres|database|share[ds]?|friend|team|sync|history|leaderboard|invite|crud|authentication|oauth|across devices|save online|store online)s?\b/i.test(prompt);

/** Explicit choices take precedence over either planner, including on retries. */
export function appShape(prompt: string, setup: Setup, predicted?: { kind: Kind; backend: boolean }) {
  const session = setup.session ?? (setup.access ? "persistent" : undefined);
  const kind = setup.kind ?? (session ? "web" : predicted?.kind ?? guessKind(prompt));
  const backend = kind === "web" && (session ? session === "persistent" : predicted?.backend ?? needsAccounts(prompt));
  return { kind, backend };
}

export function setupBrief(s: Setup) {
  return [
    s.session === "memory" && "Use React state in memory only. A reload starts fresh. No storage, accounts, cookies or database for user data.",
    s.session === "device" && "Save on this device only, with no accounts or server database.",
    (s.session === "persistent" || s.access) && "Use the existing persistent account workspace, private records and saved user settings.",
    s.access && (s.access === "invite" ? "Require an invite to register." : "Anyone can register."),
    s.passwordOnly && "Use email and password only. Keep Google sign-in off.",
    s.visitorAi && "Include visitor-funded AI and the account's saved model preference. Use the managed helpers and keep the connection controls.",
  ].filter(Boolean).join(" ");
}

export const gameRequest = (prompt: string) => /\b(games?|gameplay|arcade|platformer|bhop\w*|bunny ?-?hop\w*|surf(ing)?|parkour|ramp run|shooter|puzzle|simulat(or|ion|ions|e|es)|sim|rpg|roguelike|chess|racing|flight)\b/i.test(prompt);

/** Only games asking for skill progression need a measured challenge curve. */
export const needsPlaytest = (prompt: string) =>
  gameRequest(prompt) &&
  /\b(hard|difficult(y|ies)?|expert|increasing challenge|levels that get harder|challenging|harder maps?)\b/i.test(prompt) &&
  !/\b(no way to lose|no difficulty|relaxing|no fail|peaceful sandbox)\b/i.test(prompt);

/** A small finished game to begin from. Each kind of 3D game has the one that moves the way it does. */
export type Sample = "walk" | "drive" | "fly" | "surf";
export function sampleFor(prompt: string): Sample | null {
  if (!gameRequest(prompt)) return null;
  // These are played on ramps and blocks in the air, and nobody thinks to say they're 3D. Waves and the web are surfed differently.
  const momentum = /\b(surf|bhop\w*|bunny ?-?hop\w*|(surf(ing)?|ramp|momentum|strafe|kz) (maps?|ramps?|courses?|runs?|game|jump\w*)|air[- ]?straf\w*)\b/i, waves = /\b(waves?|ocean|beach|surf ?boards?|surf the (web|net|internet))\b/i;
  const said = /\b(3-?d|three\.?js|first[- ]person|third[- ]person|fps)\b/i.test(prompt), flat = /\b(2(\.5)?-?d|isometric|pixel art|phaser|text[- ](only|based|adventure)|top[- ]down|side[- ]scroll\w*|board game|card game|played in text)\b/i.test(prompt);
  // "It's 3D" is an answer to that question, so it wins over a passing mention of the other.
  if (flat && !/\bit'?s 3-?d\b/i.test(prompt)) return null;
  const drive = /\b(rac(e|ing) (game|cars?|track)|racing|cars?|karts?|driv(e|ing)|drift\w*|motorbikes?|trucks?|rally)\b/i, fly = /\b(flying|flight|(air)?planes?|aircraft|jets?|space ?ships?|starships?|helicopters?|dogfights?|drones?|gliders?)\b/i;
  // Judged by how it opens, since a long description mentions everything.
  const start = prompt.slice(0, 200), shoot = /\b(shooter|shooting game|fps)\b/i;
  if (momentum.test(start) && !waves.test(start)) return "surf";
  if (!said && !shoot.test(start) && !/\bracing\b/i.test(start) && !/\bflight|flying game\b/i.test(start)) return null;
  if (/\b(shooter|fps|horror|sandbox|sports?|football|tennis|golf|basketball|parkour|on foot)\b/i.test(start)) return "walk";
  return fly.test(start) ? "fly" : drive.test(start) ? "drive" : "walk";
}

/** How an everyday app begins: one of the kit's looks, and what people share in it. */
export interface Kit { theme: keyof typeof THEMES; group: string; groups: string; /** One person on all their devices. */ solo: boolean }
/** Each look's own colour, which its icon has too. */
export const THEMES = { pantry: "#176c36", enamel: "#1d37c4", trail: "#a8380a", dusk: "#a83a1f", ledger: "#0a5bd3", almanac: "#7b2450", party: "#bb1852" };
const KITS: Record<string, [theme: Kit["theme"], group?: string, groups?: string]> = {
  groceries: ["pantry"], meals: ["pantry", "kitchen", "kitchens"], plants: ["pantry", "home", "homes"], habits: ["dusk"], workout: ["trail"], journal: ["almanac", "journal", "journals"],
  trip: ["trail", "trip", "trips"], chores: ["enamel", "household", "households"], family: ["almanac", "family", "families"], events: ["party", "event", "events"],
  split: ["ledger", "group", "groups"], board: ["ledger", "board", "boards"], customers: ["ledger", "team", "teams"], stock: ["ledger", "stockroom", "stockrooms"], wiki: ["almanac", "wiki", "wikis"], chat: ["dusk", "chat", "chats"], whiteboard: ["enamel", "board", "boards"],
};
/** Words for things people keep, tick off and share, for requests that began without a template. */
const EVERYDAY = /\b(track(er|ing)|planner|(shopping|grocery|packing|reading|wish|to-?do) ?lists?|to-?dos?|chores?|habits?|recipes?|meal plan\w*|journal|diary|log ?book|(workout|training) log|budget|expenses?|split (the )?(bills?|costs?)|inventory|household|family tree|wiki|kanban|task board|bookings?|rota|potluck)\b/i;
/** Null where the kit would only be in the way: games, sites, things that keep nothing, and AI apps, which have a start of their own. */
export function kitFor(prompt: string, setup: Setup): Kit | null {
  const known = KITS[setup.from ?? ""], start = prompt.slice(0, 200);
  if ((setup.kind && setup.kind !== "web") || setup.session === "memory" || setup.visitorAi || gameRequest(start)) return null;
  if (!known && (setup.from || !EVERYDAY.test(start) || /\b(landing page|website|blog|portfolio|dashboard|api|extension)\b/i.test(start))) return null;
  const [theme, group = "list", groups = "lists"] = known ?? ["enamel"];
  return { theme: /\bIt looks bold\b/i.test(prompt) ? "enamel" : /\bIt looks warm\b/i.test(prompt) && theme !== "party" ? "pantry" : /\bIt's compact\b/i.test(prompt) ? "ledger" : theme, group, groups, solo: /\bjust for me\b/i.test(prompt) };
}
