// Shared by the server and the web app. Types only.

export type Provider = "claude" | "openai" | "chatgpt" | "gemini";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type Mode = "create" | "edit" | "ask" | "ship";
export type Priority = "balanced" | "quality" | "cheap" | "fast";
export type Access = "open" | "invite";

export interface Analysis {
  stack: string[];
  target: "vercel" | "vercel-neon" | "vercel-supabase" | "container" | "streamlit" | "none";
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
  source: "vercel" | "github";
  state: "ready" | "building" | "error" | "canceled";
  environment: string;
  url: string | null;
  inspect: string | null;
  commit: string | null;
  createdAt: number;
}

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
  template: "base" | "fullstack" | null;
  access: Access | null;
  vercelProjectId: string | null;
  neonProjectId: string | null;
  liveUrl: string | null;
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
}

export type RunState = "running" | "succeeded" | "failed" | "cancelled";
export type Stage = "plan" | "scaffold" | "build" | "check" | "commit" | "database" | "hosting" | "deploy" | "live";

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
  undone: boolean;
  needs: string[];
  feedback: "good" | "bad" | null;
  url: string | null;
}

export type RunEvent = { seq: number; at: number } & (
  | { type: "stage"; data: { stage: Stage; detail?: string } }
  | { type: "route"; data: Route }
  | { type: "text"; data: { text: string } }
  | { type: "thinking"; data: { text: string } }
  | { type: "tool"; data: { name: string; detail: string; ok: boolean; output?: string } }
  | { type: "log"; data: { text: string } }
  | { type: "notice"; data: { text: string; tone: "info" | "warn" | "error" } }
  | { type: "done"; data: { state: RunState } }
);

export interface Connections {
  github: { ok: boolean; account: string | null };
  claude: boolean;
  openai: boolean;
  gemini: boolean;
  chatgpt: { installed: boolean; signedIn: boolean; enabled: boolean };
  vercel: { ok: boolean; account: string | null };
  neon: { ok: boolean; account: string | null };
}
