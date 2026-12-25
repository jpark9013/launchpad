// Shared by the server and the web app. Types only.

export type Provider = "claude" | "openai" | "chatgpt" | "gemini";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type Mode = "create" | "edit" | "ask" | "ship";
export type Priority = "balanced" | "quality" | "cheap" | "fast";
/** What the composer sends: "auto" lets Launchpad read the priority from the request. */
export type Choice = Priority | "auto";
export type Access = "open" | "invite";
/** A site or app people open, or a program that keeps running by itself. */
export type Kind = "web" | "service";

export interface Analysis {
  stack: string[];
  target: "vercel" | "vercel-neon" | "vercel-supabase" | "fly" | "container" | "streamlit" | "none";
  title: string;
  why: string;
  steps: string[];
  /** True when Launchpad can do the whole deploy by itself. */
  automatic: boolean;
  framework: string | null;
  rootDirectory: string | null;
  checkCommand: string | null;
  envNames: string[];
}

export interface Deployment {
  id: string;
  source: "vercel" | "github" | "fly";
  state: "ready" | "building" | "error" | "canceled";
  environment: string;
  url: string | null;
  inspect: string | null;
  commit: string | null;
  createdAt: number;
}

/** The outside services a repo can live on, each of which can be paused or removed. */
export type HostedService = "github" | "vercel" | "neon" | "fly";

/** Whether an app has something to look at, and whether it lets another page show it. */
export interface Preview { url: string | null; page: boolean; allowed: boolean }

export interface RepoStatus {
  checkedAt: number;
  exists: boolean;
  isGit: boolean;
  branch: string | null;
  dirty: number;
  ahead: number;
  behind: number;
  lastCommit: { hash: string; subject: string; at: number } | null;
  health: { ok: boolean; status: number; ms: number; at: number } | null;
  deployments: Deployment[];
  problem: string | null;
}

export interface Repo {
  id: string;
  name: string;
  path: string;
  origin: "created" | "imported";
  description: string;
  createdAt: number;
  github: string | null;
  autoShip: boolean;
  template: "base" | "fullstack" | "service" | null;
  access: Access | null;
  vercelProjectId: string | null;
  neonProjectId: string | null;
  flyApp?: string | null;
  /** Where the person wants it to run, when that isn't the recommendation. */
  host?: "vercel" | "fly" | null;
  liveUrl: string | null;
  /** Nothing ships while any of these is paused. */
  paused?: HostedService[];
  checkCommand: string | null;
  neededSecrets: { name: string; why: string }[];
  analysis: Analysis | null;
  status: RepoStatus | null;
  acceptedFindings: string[];
}

export interface Candidate {
  model: string;
  label: string;
  provider: Provider;
  effort: Effort;
  success: number;
  cost: number;
  minutes: number;
  extraPrompts: number;
  /** Total expected dollars to finish, with time and follow-up prompts priced in. Lower is better. */
  score: number;
}

export interface Route {
  chosen: Candidate;
  ranked: Candidate[];
  difficulty: number;
  reason: string;
  manual: boolean;
  /** What was optimised for, and why, when Launchpad chose that itself. */
  priority?: Priority;
  priorityWhy?: string | null;
  /** Agents to use, and how each team size compared. */
  agents?: number;
  crews?: Crew[];
}

/** One way to staff a task: a single agent, or a lead with helpers working in parallel. */
export interface Crew {
  agents: number;
  success: number;
  cost: number;
  minutes: number;
  score: number;
}

export interface TeamMember {
  id: string;
  name: string;
  task: string;
  model: string;
  state: "working" | "done" | "failed";
  summary: string | null;
  files: string[];
}

export type RunState = "running" | "succeeded" | "failed" | "cancelled";
export type Stage = "plan" | "scaffold" | "split" | "team" | "build" | "check" | "commit" | "database" | "hosting" | "deploy" | "live";

export interface Run {
  id: string;
  repoId: string | null;
  mode: Mode;
  prompt: string;
  state: RunState;
  stage: Stage | null;
  stages: Stage[];
  route: Route | null;
  startedAt: number;
  finishedAt: number | null;
  cost: number;
  tokensIn: number;
  tokensOut: number;
  summary: string | null;
  error: string | null;
  /** Commit holding the working tree as it was before the run. */
  snapshot: string | null;
  /** Commit holding the working tree as the run left it. */
  after: string | null;
  changed: string[];
  team?: TeamMember[];
  undone: boolean;
  needs: string[];
  feedback: "good" | "bad" | null;
  url: string | null;
}

export type RunEvent = { seq: number; at: number } & (
  | { type: "stage"; data: { stage: Stage; detail?: string } }
  | { type: "route"; data: Route }
  | { type: "text"; data: { text: string; agent?: string } }
  | { type: "thinking"; data: { text: string; agent?: string } }
  | { type: "tool"; data: { name: string; detail: string; ok: boolean; output?: string; agent?: string } }
  | { type: "log"; data: { text: string } }
  | { type: "notice"; data: { text: string; tone: "info" | "warn" | "error"; agent?: string } }
  | { type: "done"; data: { state: RunState } }
);

export interface Connection {
  ok: boolean;
  account: string | null;
  /** How it's connected, when both ways exist. */
  via: "browser" | "key" | null;
  /** An account this computer is already signed in to, usable with one click. */
  ready: string | null;
}
export type Service = "github" | "claude" | "chatgpt" | "openai" | "gemini" | "vercel" | "neon" | "fly";
export type Connections = Record<Service, Connection> & {
  /** Why model-written commands can't run on this computer, if they can't. */
  sandbox: string | null;
  /** True when one click, plus the system's own approval, sets it up. */
  sandboxFixable: boolean;
};
export interface SignIn {
  state: "idle" | "preparing" | "waiting" | "done" | "failed";
  url?: string;
  code?: string;
  error?: string;
}
