import { ClipboardList, Database, FlaskConical, GitFork, GitPullRequest, Hammer, MessageSquare, MousePointerClick, Plane, Rocket, ShieldCheck, Users } from "lucide-react";
import type { Repo, Run } from "../server/types.ts";
import { GitHubMark, VercelMark } from "./bits.tsx";
import { lineOf, passedOf, servicesOf, stepsOf, type StepState } from "./steps.ts";

const LOOK: Record<StepState, string> = {
  done: "border-ok text-ok",
  now: "border-go bg-go text-go-ink pulsing",
  failed: "border-bad bg-bad text-panel",
  stopped: "border-soft text-soft",
  todo: "border-line text-soft",
};
const SAID: Record<StepState, string> = { done: "done", now: "in progress", failed: "failed", stopped: "not finished", todo: "to do" };
const ICONS = {
  Plan: ClipboardList,
  "Size it up": ClipboardList,
  "Write the plan": ClipboardList,
  Build: Hammer,
  Answer: MessageSquare,
  Divide: GitFork,
  Team: Users,
  Check: ShieldCheck,
  "Try it": MousePointerClick,
  GitHub: GitHubMark,
  "Pull request": GitPullRequest,
  "Full tests": FlaskConical,
  Neon: Database,
  Vercel: VercelMark,
  "Fly.io": Plane,
  Deploy: Rocket,
} as const;

/** From one service to the next one down, in rem: a row and the gap under it. */
const PITCH = 3.75;

/** The arrow into a step from the one before. `down` is how much lower this step is, in rem. */
function Edge({ state, down }: { state: StepState; down: number }) {
  const box = `absolute right-[calc(50%+1.2rem)] left-[calc(-50%+1.2rem)] ${state === "todo" ? "text-line" : "text-ok"}`;
  const head = "absolute right-0 size-2 rotate-45 border-t-2 border-r-2 border-current";
  if (!down) return <span aria-hidden className={`${box} top-3.5 h-0.5 -translate-y-1/2 bg-current`}><span className={`${head} top-1/2 -translate-y-1/2`} /></span>;
  return (
    <span aria-hidden className={box} style={{ top: `${0.875 - Math.max(down, 0)}rem`, height: `${Math.abs(down)}rem` }}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="size-full overflow-visible">
        <path d={down > 0 ? "M0 0C60 0 40 100 100 100" : "M0 100C60 100 40 0 100 0"} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className={`${head} ${down > 0 ? "bottom-0 translate-y-1/2" : "top-0 -translate-y-1/2"}`} />
    </span>
  );
}

/** The steps of a run. GitHub has an arrow to each service, and those are stacked in the last column. */
export function Flow({ run, repo, line = true }: { run: Run; /** For kept runs that don't say where they went. */ repo?: Repo; /** Whether to say underneath what's going on. */ line?: boolean }) {
  const steps = stepsOf({ ...run, services: servicesOf(run, repo) }, passedOf(run));
  const rows = Math.max(1, steps.filter((s) => s.fans).length);
  const path = steps.filter((s) => !s.fans).length;
  const said = line && lineOf(run);
  return (
    <div>
      <ol className={`grid gap-y-2 ${rows > 1 ? "auto-rows-[3.25rem]" : ""}`} style={{ gridTemplateColumns: `repeat(${path + (steps.length > path ? 1 : 0)}, minmax(0, 6rem))` }} aria-label="Progress">
        {steps.map(({ name, state, fans }, i) => {
          const middle = ((rows - 1) * PITCH) / 2;
          return (
            <li key={name} aria-current={state === "now" ? "step" : undefined} className="relative flex min-w-0 flex-col items-center gap-1 self-start"
              style={fans ? { gridColumn: path + 1, gridRow: i - path + 1 } : { gridColumn: i + 1, gridRow: `1 / span ${rows}`, marginTop: `${middle}rem` }}>
              {(fans ? path : i) > 0 && <Edge state={state} down={fans ? (i - path) * PITCH - middle : 0} />}
              <span aria-hidden className={`grid size-7 place-items-center rounded-full border-2 ${LOOK[state]}`}>
                {(() => {
                  const Icon = ICONS[name as keyof typeof ICONS] ?? Rocket;
                  return <Icon className="size-3.5" />;
                })()}
              </span>
              <span className={`text-center text-sm leading-tight ${state === "now" ? "font-semibold" : state === "failed" ? "font-semibold text-bad" : state === "done" ? "font-medium" : "text-soft"}`}>{name}<span className="sr-only">, {SAID[state]}</span></span>
            </li>
          );
        })}
      </ol>
      {said && <p className={`mt-2 text-sm ${run.state === "failed" ? "text-bad" : "text-soft"}`}>{said}</p>}
    </div>
  );
}
