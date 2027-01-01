import { existsSync } from "node:fs";
import { repos, runs, settings } from "./db.ts";
import { GAMES, isGame } from "./instructions.ts";
import { bus, busy, resume, start } from "./pipeline.ts";
import { redact } from "./scan.ts";
import type { GameUpdate, Repo, Run, RunEvent } from "./types.ts";

/**
 * Brings games made earlier up to what new ones start with. Nobody's game changes until they ask.
 * What was asked for is written down, and where it stands is read from the runs themselves, so a
 * restart neither forgets a game nor starts one twice.
 */
const MOST = 2;
interface Asked { id: string; at: number; /** Why it couldn't even be started. */ error?: string }
const KEY = "gameUpdates";
const asked = () => settings.get<Asked[]>(KEY, []);

/** Made here, online or not, and begun before the newest engine. */
const behind = (r: Repo) => !r.self && Boolean(r.template) && r.template !== "service" && !r.paused?.length && (r.games ?? 0) < GAMES && existsSync(r.path) && isGame(r);
/** The newest run for what was asked. One that's carried on is a new run with the same mark. */
const runOf = (a: Asked) => runs.forGame(a.id, a.at);
const stateOf = (a: Asked, run = runOf(a)): GameUpdate["state"] => ((repos.get(a.id)?.games ?? 0) >= GAMES ? "done" : run?.state === "running" ? "working" : run || a.error ? "failed" : "queued");

/** The games that can be updated and the ones that are, for the page. Empty once there's nothing left to do or say. */
export function gameUpdates(all = repos.all()): GameUpdate[] {
  const list = asked().flatMap((a): GameUpdate[] => {
    const repo = all.find((r) => r.id === a.id), run = runOf(a), state = stateOf(a, run);
    if (!repo || (state !== "done" && state !== "working" && !behind(repo))) return [];
    return [{ id: a.id, name: repo.name, state, run: run?.id, ...(state === "failed" && { why: a.error ?? (run!.state === "cancelled" ? "Stopped before it was done." : (run!.error ?? "It didn't finish.")) }) }];
  });
  const open = all.filter((r) => behind(r) && !list.some((g) => g.id === r.id)).map((r): GameUpdate => ({ id: r.id, name: r.name, state: "ready" }));
  return list.every((g) => g.state === "done") ? open : [...list, ...open];
}

/** Puts games in the queue. Asking for one again after it failed is asking anew; one that's waiting or under way stays as it is. */
export function updateGames(ids: string[]) {
  const known = new Map(gameUpdates().map((g) => [g.id, g.state]));
  const wanted = [...new Set(ids)].filter((id) => known.get(id) === "ready" || known.get(id) === "failed");
  if (!wanted.length) throw new Error("There's nothing left to update there.");
  const kept = asked().filter((a) => known.has(a.id) && !wanted.includes(a.id));
  settings.set(KEY, [...kept, ...wanted.map((id): Asked => ({ id, at: Date.now() }))]);
  nextGames();
}
/** Takes one out that hasn't begun. */
export function leaveGame(id: string) {
  if (!asked().some((a) => a.id === id && stateOf(a) === "queued")) throw new Error("It has already begun. Stop it on its page instead.");
  settings.set(KEY, asked().filter((a) => a.id !== id));
}

/** Starts what there's room for. Called when something is asked for, when one ends, and every minute for games that were busy. */
export function nextGames() {
  const list = asked();
  let room = MOST - list.filter((a) => stateOf(a) === "working").length;
  for (const a of list) {
    const repo = repos.get(a.id);
    if (room <= 0) return;
    if (!repo || !behind(repo) || busy(a.id) || stateOf(a) !== "queued") continue;
    try {
      const run = begin(a.id);
      bus.on(run.id, function ended(e: RunEvent) {
        if (e.type !== "done") return;
        bus.off(run.id, ended);
        setImmediate(nextGames);
      });
      room--;
    } catch (e) {
      settings.set(KEY, asked().map((x) => (x.id === a.id ? { ...x, error: redact((e as Error).message) } : x)));
    }
  }
}
/** Goes on from where an earlier try ended, if nothing else has happened there since. */
function begin(id: string): Run {
  const was = runs.forRepo(id, 1)[0];
  if (was?.asked?.games && !was.undone && (was.state === "failed" || was.state === "cancelled")) return resume(was.id);
  return start({ mode: "edit", repoId: id, prompt: "Bring this game up to date", games: GAMES });
}
