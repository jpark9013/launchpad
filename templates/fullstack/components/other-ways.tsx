"use client";

export type Way = "google" | "discord";
const NAME: Record<Way, string> = { google: "Google", discord: "Discord" };

/** Why someone came back without being signed in. */
export function refusedBecause(code: string, by: Way) {
  const name = NAME[by] ?? "that service";
  if (code === "access_denied") return `Signing in with ${name} was cancelled.`;
  if (code === "signup_disabled") return `There's no account for that ${name} address yet. Create one first.`;
  if (code === "account_not_linked") return "There's already an account with that email. Sign in with its password.";
  if (code === "email_not_verified") return `${name} hasn't confirmed your email address yet. Do that there first, or use your email and a password here.`;
  return `Signing in with ${name} didn't work. Try again, or use your email and password.`;
}

/** Google asks for its logo in colour on a plain light button, and Discord for white on its own blue. */
export function OtherWays({ ways, busy, go, className }: { ways: Way[]; busy: boolean; go: (way: Way) => void; className: string }) {
  return ways.map((way) => (
    <button key={way} type="button" disabled={busy} onClick={() => go(way)} className={`flex w-full items-center justify-center gap-2.5 px-4 font-medium disabled:opacity-60 ${way === "google" ? "border border-[#747775] bg-white text-[#1f1f1f]" : "bg-[#5865f2] text-white"} ${className}`}>
      <img src={way === "google" ? "/google.png" : "/discord.svg"} alt="" width={20} height={20} />
      Continue with {NAME[way]}
    </button>
  ));
}
