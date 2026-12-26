import type { ReactNode } from "react";
import { ago, type LiveRepo } from "./api.ts";

export type Tone = "ok" | "bad" | "busy" | "idle";

export function Dot({ state }: { state: Tone }) {
  const look = { ok: "bg-ok", bad: "bg-bad", busy: "bg-go ring-1 ring-ink/40 pulsing", idle: "border-[1.5px] border-soft" }[state];
  return <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${look}`} />;
}

export function repoState(r: LiveRepo): { tone: Tone; label: string } {
  const s = r.status;
  const latest = s?.deployments.find((d) => d.environment !== "preview") ?? s?.deployments[0];
  if (r.busy) return { tone: "busy", label: "Working" };
  if (s && !s.exists) return { tone: "bad", label: "Folder missing" };
  if (r.paused?.some((p) => p === "vercel" || p === "fly")) return { tone: "idle", label: "Paused" };
  if (latest?.state === "building") return { tone: "busy", label: "Deploying" };
  if (latest?.source === "fly" && latest.state === "canceled") return { tone: "idle", label: "Stopped" };
  if (r.liveUrl && s?.health) return s.health.ok ? { tone: "ok", label: "Live" } : { tone: "bad", label: s.health.status ? `Down (${s.health.status})` : "Not responding" };
  if (latest?.state === "error") return { tone: "bad", label: "Deploy failed" };
  if (r.liveUrl) return { tone: "ok", label: "Live" };
  if (latest?.source === "fly" && latest.state === "ready") return { tone: "ok", label: "Running" };
  return { tone: "idle", label: "Not deployed" };
}

export function gitLine(r: LiveRepo) {
  const s = r.status;
  if (!s) return "Checking…";
  if (!s.isGit) return "No git yet";
  const parts = [s.branch ?? "detached"];
  if (s.dirty) parts.push(`${s.dirty} uncommitted`);
  if (s.ahead) parts.push(`${s.ahead} to push`);
  if (s.behind) parts.push(`${s.behind} behind`);
  if (parts.length === 1 && s.lastCommit) parts.push(ago(s.lastCommit.at));
  return parts.join(", ");
}

export const Err = ({ children }: { children: ReactNode }) => (children ? <p role="alert" className="font-medium text-bad">{children}</p> : null);

/** Where a section's link leads. */
export const anchor = (title: string) => title.toLowerCase().replaceAll(" ", "-");

/** A screen that isn't an app's: the same width, margins and size of title on each. */
export function Page({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-5xl p-5 md:p-8">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {note && <p className="mt-1 max-w-prose text-soft">{note}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

export function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section id={anchor(title)} className="border-t border-line py-7 outline-none first:border-0 first:pt-0">
      <h2 className="text-lg font-semibold">{title}</h2>
      {note && <p className="mt-1 max-w-prose break-words text-soft">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}
