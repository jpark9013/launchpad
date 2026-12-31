import type { Kind, Setup } from "./types.ts";

/** Without a model to ask: words for things that run by themselves, unless it's plainly a site. */
export const guessKind = (prompt: string): Kind =>
  /\b(bot|scrap(e|er|es|ing)|crawl(er|s|ing)?|worker|daemon|cron|background (job|service|program)|monitors?|watch(es|er) for|every (\d+ )?(minutes?|hours?|day|night|morning)|24\/7|always[- ]on|backend[- ]only)\b/i.test(prompt) && !/\b(web ?(app|site|page)|site|dashboard|landing page|chat ?bot (page|site))\b/i.test(prompt) ? "service" : "web";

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

export const gameRequest = (prompt: string) => /\b(games?|gameplay|arcade|platformer|bhop|surf(ing)?|parkour|ramp run|shooter|puzzle|simulat(or|ion|ions|e|es)|sim|rpg|roguelike|chess|racing|flight)\b/i.test(prompt);

/** Only games asking for skill progression need a measured challenge curve. */
export const needsPlaytest = (prompt: string) =>
  gameRequest(prompt) &&
  /\b(hard|difficult(y|ies)?|expert|increasing challenge|levels that get harder|challenging|harder maps?)\b/i.test(prompt) &&
  !/\b(no way to lose|no difficulty|relaxing|no fail|peaceful sandbox)\b/i.test(prompt);
