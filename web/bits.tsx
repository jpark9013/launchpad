import { lazy, Suspense, type ReactNode } from "react";
import { Database, Plane, Square } from "lucide-react";
import type { HostedService } from "../server/types.ts";
import { api, useAction, ago, type LiveRepo } from "./api.ts";

const RichText = lazy(() => import("react-markdown"));
export const Markdown = ({ children }: { children: string }) => (
  <Suspense fallback={<span className="whitespace-pre-wrap">{children}</span>}><RichText>{children}</RichText></Suspense>
);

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
  if (r.form) return r.github ? { tone: "ok", label: "On GitHub" } : { tone: "idle", label: "On this computer" };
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

/** A screen that isn't an app's: the same margins and size of title on each, and all of the window to use. Text keeps to a width that reads well by itself. */
export function Page({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="page max-w-[120rem] p-5 md:p-8">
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

/** Stops a run. There's one for each run on a page. What goes wrong is said under it, so the button stays put. */
export function Stop({ id, again }: { id: string; again: () => unknown }) {
  const { busy, error, act } = useAction();
  return (
    <div className="ml-auto flex max-w-60 shrink-0 flex-col items-end gap-1 text-right">
      <button className="btn" disabled={busy} onClick={() => void act(async () => (await api("POST", `/api/runs/${id}/stop`), await again()))}><Square className="size-3.5" /> Stop</button>
      <Err>{error}</Err>
    </div>
  );
}

/** Marks lucide doesn't have. They take the colour of the text around them, so a step's state still shows. */
interface Props { className?: string }

export const GitHubMark = ({ className }: Props) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
  </svg>
);
export const VercelMark = ({ className }: Props) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className={className}><path d="M12 1.6 24 22.4H0z" /></svg>
);
export const SERVICE_ICONS: Record<HostedService, (p: Props) => React.ReactNode> = { github: GitHubMark, vercel: VercelMark, neon: (p) => <Database {...p} />, fly: (p) => <Plane {...p} /> };
