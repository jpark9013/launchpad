import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { DATA_DIR, DEFAULT_PARENT } from "./config.ts";
import type { RunSummary } from "./notices.ts";
import type { Repo, Run, RunEvent } from "./types.ts";

// Another process may be writing, such as a Launchpad that is just closing: wait instead of failing.
const db = new DatabaseSync(path.join(DATA_DIR, "launchpad.db"), { timeout: 5000 });
db.exec(`
  pragma journal_mode = wal;
  pragma foreign_keys = on;
  create table if not exists repos (
    id text primary key, name text not null, path text not null unique, data text not null, created_at integer not null
  );
  create table if not exists runs (
    id text primary key, repo_id text references repos(id) on delete cascade, data text not null, started_at integer not null
  );
  create index if not exists runs_recent on runs(started_at desc);
  create index if not exists runs_repo on runs(repo_id, started_at desc);
  create table if not exists events (
    seq integer primary key autoincrement, run_id text not null references runs(id) on delete cascade,
    type text not null, data text not null, at integer not null
  );
  create index if not exists events_run on events(run_id, seq);
  create table if not exists secrets (scope text, name text, blob text not null, updated_at integer not null, primary key (scope, name));
  create table if not exists settings (key text primary key, value text not null);
  -- Kept for its history only: until December 2026 a win meant no more than that the app compiled.
  create table if not exists outcomes (model text, effort text, bucket integer, wins real not null, losses real not null, primary key (model, effort, bucket));
  create table if not exists results (model text, effort text, bucket integer, wins real not null, losses real not null, primary key (model, effort, bucket));
`);

export { db };

export const settings = {
  get<T>(key: string, fallback: T): T {
    const row = db.prepare("select value from settings where key = ?").get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : fallback;
  },
  set(key: string, value: unknown) {
    db.prepare("insert into settings values (?, ?) on conflict(key) do update set value = excluded.value").run(key, JSON.stringify(value));
  },
};


const parse = <T>(row: unknown) => (row ? (JSON.parse((row as { data: string }).data) as T) : undefined);

export const repos = {
  all: () => db.prepare("select data from repos order by created_at desc").all().map((r) => parse<Repo>(r)!),
  get: (id: string) => parse<Repo>(db.prepare("select data from repos where id = ?").get(id)),
  byPath: (p: string) => parse<Repo>(db.prepare("select data from repos where path = ?").get(p)),
  insert(repo: Repo) {
    db.prepare("insert into repos values (?, ?, ?, ?, ?)").run(repo.id, repo.name, repo.path, JSON.stringify(repo), repo.createdAt);
    return repo;
  },
  /** Merges into the stored row, so two writers touching different fields don't clobber each other. */
  update(id: string, patch: Partial<Repo>) {
    const current = repos.get(id);
    if (!current) throw new Error("That repo is no longer tracked.");
    const next = { ...current, ...patch };
    db.prepare("update repos set name = ?, data = ? where id = ?").run(next.name, JSON.stringify(next), id);
    return next;
  },
  remove(id: string) {
    db.prepare("delete from repos where id = ?").run(id);
    db.prepare("delete from secrets where scope = ?").run(`repo:${id}`);
  },
};

/** Where new apps are created: the chosen folder, or beside the last app made, or the default. */
export const parentDir = (all?: Repo[]) => {
  const parent = process.env.LAUNCHPAD_PARENT ?? settings.get<string | null>("parent", null);
  if (parent) return parent;
  const last = (all ?? repos.all()).find((r) => r.origin === "created");
  return last ? path.dirname(last.path) : DEFAULT_PARENT;
};

// Pure deploys have a history of their own. See onlyShips on the page.
const inChat = `(data ->> 'mode' != 'ship' or data ->> 'auto' is not null or json_array_length(data, '$.changed') > 0)`;
export const runs = {
  chats: (id: string) =>
    db.prepare(`select coalesce(data ->> 'thread', '') as thread, substr(data ->> 'prompt', 1, 60) as title, count(*) as total, min(started_at) as first
      from runs where repo_id = ? and ${inChat} group by thread order by first`).all(id),
  inChat: (id: string, thread = "", limit = 50, offset = 0) =>
    db.prepare(`select data from runs where repo_id = ? and coalesce(data ->> 'thread', '') = ? and ${inChat}
      order by started_at desc, rowid desc limit ? offset ?`).all(id, thread, limit, offset).map((r) => parse<Run>(r)!),
  get: (id: string) => parse<Run>(db.prepare("select data from runs where id = ?").get(id)),
  forRepo: (repoId: string, limit = 50) =>
    db.prepare("select data from runs where repo_id = ? order by started_at desc, rowid desc limit ?").all(repoId, limit).map((r) => parse<Run>(r)!),
  /** Newest first, with only what it takes to tell whether each one was finished. Read one at a time, so stopping early costs nothing. */
  history: (repoId: string) =>
    db.prepare(`select id, coalesce(data ->> 'thread', '') as thread, data ->> 'mode' as mode, data ->> 'auto' as auto, data ->> 'state' as state, data ->> 'stage' as stage,
      substr(data ->> 'prompt', 1, 500) as prompt, substr(data ->> 'error', 1, 500) as error, started_at as at,
      (data ->> 'next' is not null or data ->> 'pull' is not null or coalesce(data ->> 'undone', 0) or coalesce(data ->> 'dropped', 0)) as settled,
      (data ->> 'state' = 'succeeded' and (data ->> 'mode' = 'ship' or data ->> 'stage' = 'live')) as online
      from runs where repo_id = ? order by started_at desc, rowid desc limit 300`).iterate(repoId) as Iterable<Pick<Run, "id" | "mode" | "auto" | "state" | "stage" | "prompt" | "error"> & { thread: string; at: number; settled: number; online: number }>,
  /** The newest one since then that brings this game up to date. */
  forGame: (repoId: string, since: number) =>
    parse<Run>(db.prepare("select data from runs where repo_id = ? and started_at >= ? and data -> 'asked' ->> 'games' is not null order by started_at desc, rowid desc limit 1").get(repoId, since)),
  /** Those that tried to put the app online, newest first. A pull request to Launchpad never goes live, so it isn't one. Kept runs from before `passed` have only the stage they ended at. */
  deploys: (repoId: string, before = Number.MAX_SAFE_INTEGER, limit = 20) =>
    db.prepare(`select data from runs where repo_id = ? and started_at < ? and exists (select 1 from json_each(data, '$.stages') where value = 'live')
      and (data ->> 'mode' = 'ship' or data ->> 'stage' in ('commit', 'database', 'hosting', 'deploy', 'live') or exists (select 1 from json_each(data, '$.passed') where value = 'commit'))
      order by started_at desc limit ?`).all(repoId, before, limit).map((r) => parse<Run>(r)!),
  // Only the sidebar and a short notification need these. Large model rankings,
  // attachments, team histories and full prompts stay on the individual run endpoint.
  overview: () => db.prepare(`select id, repo_id as repoId, data ->> 'mode' as mode,
    data ->> 'state' as state, data ->> 'finishedAt' as finishedAt,
    substr(coalesce(data ->> 'error', data ->> 'summary', data ->> 'prompt', ''), 1, 160) as message
    from runs order by started_at desc, rowid desc limit 30`).all() as RunSummary[],
  recent: (limit = 200) => db.prepare("select data from runs order by started_at desc limit ?").all(limit).map((r) => parse<Run>(r)!),
  insert(run: Run) {
    db.prepare("insert into runs values (?, ?, ?, ?)").run(run.id, run.repoId, JSON.stringify(run), run.startedAt);
    return run;
  },
  update(id: string, patch: Partial<Run>) {
    const next = { ...runs.get(id)!, ...patch };
    db.prepare("update runs set repo_id = ?, data = ? where id = ?").run(next.repoId, JSON.stringify(next), id);
    return next;
  },
};

export const events = {
  add(runId: string, type: string, data: unknown): RunEvent {
    const at = Date.now();
    const { lastInsertRowid } = db.prepare("insert into events (run_id, type, data, at) values (?, ?, ?, ?)").run(runId, type, JSON.stringify(data), at);
    return { seq: Number(lastInsertRowid), type, data, at } as RunEvent;
  },
  /** The latest thing a run did, for a one-line view of it. */
  step: (runId: string) => {
    const e = db.prepare("select seq, type, data, at from events where run_id = ? and type in ('tool', 'stage', 'note') order by seq desc limit 1").get(runId) as { data: string } | undefined;
    return e ? ({ ...e, data: JSON.parse(e.data) } as RunEvent) : null;
  },
  after: (runId: string, seq: number) =>
    (db.prepare("select seq, type, data, at from events where run_id = ? and seq > ? order by seq").all(runId, seq) as { seq: number; type: string; data: string; at: number }[])
      .map((e) => ({ ...e, data: JSON.parse(e.data) }) as RunEvent),
};
