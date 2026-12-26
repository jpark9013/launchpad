import { Check, Square, X } from "lucide-react";
import type { Run, Stage } from "../server/types.ts";
import { PARTS, partOf, stepsOf, type StepState } from "./steps.ts";

const LOOK: Record<StepState, string> = {
  done: "border-ok text-ok",
  now: "border-go bg-go text-go-ink",
  failed: "border-bad bg-bad text-panel",
  stopped: "border-soft text-soft",
  todo: "border-line text-soft",
};
const SAID: Record<StepState, string> = { done: "done", now: "in progress", failed: "failed", stopped: "not finished", todo: "to do" };

export function Flow({ run, passed, detail }: { run: Run; passed: Set<Stage>; detail?: string }) {
  const steps = stepsOf(run, passed);
  const part = run.stage && PARTS[run.stage] ? partOf(run.stage, detail) : undefined;
  return (
    <div>
      <ol className="flex" aria-label="Progress">
        {steps.map(({ name, state }, i) => (
          <li key={name} aria-current={state === "now" ? "step" : undefined} className="relative flex max-w-32 min-w-0 flex-1 flex-col items-center gap-1">
            {i > 0 && (
              <span aria-hidden className={`absolute top-3.5 right-[calc(50%+1.2rem)] left-[calc(-50%+1.2rem)] h-0.5 -translate-y-1/2 ${state === "todo" ? "text-line" : "text-ok"} bg-current`}>
                <span className="absolute top-1/2 right-0 size-2 -translate-y-1/2 rotate-45 border-t-2 border-r-2 border-current" />
              </span>
            )}
            <span aria-hidden className={`grid size-7 place-items-center rounded-full border-2 ${LOOK[state]}`}>
              {state === "done" ? <Check className="size-4" /> : state === "failed" ? <X className="size-4" /> : state === "stopped" ? <Square className="size-3" /> : state === "now" ? <span className="pulsing size-2.5 rounded-full bg-go-ink" /> : null}
            </span>
            <span className={`text-center text-sm leading-tight ${state === "now" ? "font-semibold" : state === "failed" ? "font-semibold text-bad" : state === "done" ? "font-medium" : "text-soft"}`}>{name}<span className="sr-only">, {SAID[state]}</span></span>
          </li>
        ))}
      </ol>
      {part && run.state === "running" && <p className="mt-2 text-sm text-soft">{part}…</p>}
      {part && run.state === "failed" && <p className="mt-2 text-sm text-bad">Failed at: {part[0].toLowerCase() + part.slice(1)}</p>}
    </div>
  );
}
