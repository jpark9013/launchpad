// Shared by the server and the web app. Types only.

/** Plans people already pay for, reached by signing in. The rest are billed per use. */
export type PlanProvider = "chatgpt" | "claudeplan" | "googleplan";
export type Provider = "claude" | "openai" | "gemini" | PlanProvider;
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type Mode = "create" | "edit" | "ask" | "ship";
export type Priority = "balanced" | "quality" | "cheap" | "fast";
/** What the composer sends: "auto" lets Launchpad read the priority from the request. */
export type Choice = Priority | "auto";
export type Access = "open" | "invite";
/** Made here but run somewhere else, so there's nothing to put online: in a browser, in MATLAB or a terminal, inside another program, or in a game engine. */
export type Form = "extension" | "script" | "addon" | "engine";
/** A site or app people open, a program that keeps running by itself, or one of the forms above. */
export type Kind = "web" | "service" | Form;

/** Shared by the local preview, fallback planner and the actual scaffold. */
export interface Setup {
  kind?: Kind;
  access?: Access;
  session?: "memory" | "device" | "persistent";
  passwordOnly?: boolean;
  visitorAi?: boolean;
  /** The template the request came from, by its id. */
  from?: string;
}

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

/** A game made earlier, and how far along it is in getting what new ones have. */
export interface GameUpdate { id: string; name: string; state: "ready" | "queued" | "working" | "failed" | "done"; run?: string; /** What went wrong. */ why?: string }

/** The outside services a repo can live on, each of which can be paused or removed. */
export type HostedService = "github" | "vercel" | "neon" | "fly";

/** Whether an app has something to look at, and whether it lets another page show it. */
export interface Preview { url: string | null; page: boolean; allowed: boolean }

export interface RepoStatus {
  usesAi?: boolean;
  /** Changes that aren't online yet: commits since what Launchpad last put there, and one for uncommitted files. */
  waiting?: number;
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
  /** What kind of project it is when it isn't an app to host. Then it has no template. */
  form?: Form;
  access: Access | null;
  passwordOnly?: boolean;
  playtest?: boolean;
  /** For a game: the version of Launchpad's engine and rules it was last brought up to. See GAMES. */
  games?: number;
  /** The template it was made from, which says what's expected of it. */
  from?: string;
  vercelProjectId: string | null;
  neonProjectId: string | null;
  /** Its private store for photos and other files, on Vercel. */
  blobStoreId?: string | null;
  flyApp?: string | null;
  /** Where the person wants it to run, when that isn't the recommendation. */
  host?: "vercel" | "fly" | null;
  liveUrl: string | null;
  /** Nothing ships while any of these is paused. */
  paused?: HostedService[];
  checkCommand: string | null;
  neededSecrets: { name: string; why: string }[];
  /** What the person wants of this app in particular, on top of what holds for every app. */
  instructions?: Instruction[];
  /** The folder it's in, by name, and an icon chosen for it. */
  folder?: string | null;
  icon?: string | null;
  /** Launchpad's own source, where it fixes itself. Never shown or shipped as an app. */
  self?: boolean;
  analysis: Analysis | null;
  status: RepoStatus | null;
  acceptedFindings: string[];
  /** Left out, the choice in Settings applies. */
  review?: Review | null;
  /** The last look: when, at which code, about what, and how many in a row found the code unchanged. */
  /** The last look: when, at which commit, and what the one before had seen. */
  reviewed?: { at: number; commit?: string; before?: string };
  /** Whether it was working when last seen so, since when it isn't, and when it was last put right by itself. */
  up?: boolean;
  downAt?: number | null;
  fixedAt?: number;
  /** The commit that's online, as far as Launchpad put it there, and a fingerprint of the setup it wrote for it. */
  shipped?: string;
  setup?: string;
  /** Versions that can be put back online, the one that's there now first. */
  lives?: Live[];
  /** The last time a browser went through the live app, what broke, and which of that was already worked on. */
  tried?: { at: number; faults: Fault[]; known: string[]; /** No browser here to do it with. */ blind?: boolean };
  /** It was found broken when it was last tried out before shipping. */
  held?: boolean;
}

/** Where Launchpad's own update stands. */
export type UpdateState =
  | { stage: "none" }
  | { stage: "available" | "ready"; version: string; url: string; problem?: string }
  | { stage: "downloading"; version: string; url: string; percent: number }
  | { stage: "problem"; problem: string };

/** A version that was online and answered. The ref is what its host needs to bring it back without building it again. */
export interface Live { ref: string; host: "vercel" | "fly"; commit: string | null; at: number; /** Things in it that didn't work, if it was tried. */ faults?: number; toml?: string }

/** Something that broke when a visitor's steps were followed. The key stays the same from one visit to the next. */
export interface Fault { key: string; did: string; saw: string; /** It works, but it looks wrong. */ taste?: boolean }

/** Something that went wrong in Launchpad itself. Certain when nothing caught it. */
export interface OwnFault {
  key: string; where: string; what: string; trace: string; times: number; since: number; at: number; version: string; certain: boolean;
  /** The one time a model looked, and the pull request it made if it changed something. */
  work?: { at: number; run: string; url?: string; state?: "open" | "merged" | "closed"; checked?: number };
}

/** A change to Launchpad made from inside it, waiting to be released. */
export interface OwnChange { state: "open" | "merged" | "closed"; url: string; title: string; head: string; /** What testing or releasing it is doing now. */ step: string | null; /** This commit is tested and built with main as it is now, so releasing it only changes GitHub. */ tested: boolean; problem: string | null; version: string | null; done: boolean }

/** A request that ended part-way. Shipping waits until it's finished or left out. */
export interface Unfinished { id: string; prompt: string; state: "failed" | "cancelled"; error: string | null; at: number }

/** Another pull request to Launchpad that's open beside that one, and what became of those when they were joined. */
export interface OtherChange { title: string; url: string }
export interface Joined { joined: string[]; skipped: { title: string; why: string }[] }

/** One block of standing instructions. Models only see it while it's on. */
export interface Instruction { id: string; title: string; text: string; on: boolean; /** Only for agents that build, only for ones that look into what's broken, or only in games. Left out, for all. */ for?: "build" | "debug" | "game" }

/** How often another model looks an app over, and whether it may change things. 0 hours is off. */
export interface Review { every: number; does: "suggest" | "change"; paused?: boolean }

/** A program or address that gives every model more tools. Its secrets are in the vault by name. */
export interface McpServer {
  name: string; on: boolean; url?: string; command?: string; args?: string[]; plain: Record<string, string>; secrets: string[]; tools: McpTool[];
  /** What people call it, and its picture, when it came from the registry. */
  title?: string; icon?: string | null;
  /** Models get only the tools that say they change nothing, until the person allows the others. */
  careful?: boolean;
  /** Signed in to in the browser. What's secret about it is in the vault. */
  login?: McpLogin;
}
export interface McpLogin { /** The address that hands out tokens, with what it said about itself. */ issuer: string; about?: object; client: Record<string, unknown>; resource?: string; expires: number | null; /** It has to be done again. */ over?: boolean }
export interface McpTool { name: string; description: string; schema: Record<string, unknown>; /** It says it changes nothing. */ reads: boolean }

/** One allowance that refills, such as ChatGPT's five hours. */
export interface LimitWindow { name: string; used: number; minutes: number | null; resetsAt: number | null }
export interface Usage {
  provider: Provider;
  label: string;
  windows: LimitWindow[];
  /** Dollars Launchpad has spent there this month. Null for a plan. */
  spent: number | null;
  budget: number | null;
  full: boolean;
  fullUntil: number | null;
  /** Running out faster than it refills, so Auto holds back. */
  low: boolean;
}

/** What a hosting account has used and what it's allowed, as far as the service will say. */
export interface HostUsage {
  service: HostedService;
  label: string;
  plan: string | null;
  /** `used` and `limit` share a unit. No limit means it's only counted, or billed. */
  items: { name: string; used: number; limit: number | null; unit: string }[];
  /** When it refills, and anything else worth knowing. */
  note: string | null;
  /** Where the service shows all of it. */
  link: string;
  /** One click would let Launchpad read it. */
  allow?: boolean;
}

/** Something the person added, or a new wording of the request, while the run was going. */
export interface Note { id: string; kind: "add" | "edit"; text: string; at: number; read: boolean; files?: Attached[] }

/** A picture or file added to a prompt. */
export interface Attached { id: string; name: string; type: string; size: number }

export interface Candidate {
  model: string;
  label: string;
  provider: Provider;
  effort: Effort;
  success: number;
  cost: number;
  minutes: number;
  extraPrompts: number;
  /** The cost with how scarce the account is priced in. Only for comparing. */
  price?: number;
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
export type Stage = "plan" | "scaffold" | "split" | "team" | "build" | "check" | "try" | "commit" | "test" | "database" | "hosting" | "deploy" | "live";

/** What was found by using a finished app. Anything broken keeps it from going online by itself. */
export interface Trial { broken: string[]; taste: string[]; /** Out of ten, from the model that tried it. */ score: number | null; by: string | null }
export interface Waiting { why: string; until: number | null; /** What could go on right now, if anything can. */ weaker: { label: string; success: number } | null }

export interface Run {
  /** A conversation within the repo. Older requests belong to the main chat. */
  thread?: string;
  id: string;
  repoId: string | null;
  mode: Mode;
  prompt: string;
  files?: Attached[];
  /** Launchpad started this by itself. */
  auto?: "debug" | "review";
  /** The run was asked for a plan to approve, not for the work itself. */
  plan?: boolean;
  /** The run whose plan this one carries out. */
  follows?: string;
  /** The run that stopped part-way and is carried on here, and what else was chosen when sending this one. */
  resumes?: string;
  asked?: Setup & { /** It brings a game up to this version. */ games?: number; priority?: Choice; agents?: number; manual?: { model: string; provider: Provider; effort?: Effort }; cap?: number | null; debug?: boolean; /** Never wait for a better model. */ weaker?: boolean };
  /** Launchpad was closed in an orderly way while this was going. */
  closed?: boolean;
  state: RunState;
  stage: Stage | null;
  stages: Stage[];
  /** The stages it got to, and what the current one is doing. Runs from before these were kept have neither. */
  passed?: Stage[];
  doing?: string;
  /** Where it puts the app: GitHub, then each service that gets it from there. */
  services?: HostedService[];
  /** The commit it put online. */
  commit?: string;
  route: Route | null;
  startedAt: number;
  finishedAt: number | null;
  cost: number;
  tokensIn: number;
  tokensOut: number;
  /** The part of tokensIn that was read from the provider's cache, at about a tenth of the price. */
  tokensCached?: number;
  summary: string | null;
  error: string | null;
  /** Commit holding the working tree as it was before the run. */
  snapshot: string | null;
  /** Commit holding the working tree as the run left it. */
  after: string | null;
  changed: string[];
  team?: TeamMember[];
  notes?: Note[];
  /** The run that took over whatever was added too late for this one, or all of it when Launchpad closed. */
  next?: string;
  undone: boolean;
  /** It ended part-way and the person decided to leave it at that. */
  dropped?: boolean;
  needs: string[];
  /** What came of using the app before it ships. */
  trial?: Trial;
  /** It's standing still until an account refills, or until another team is done. A run that ended keeps it when the wait would have taken days. */
  waiting?: Waiting | null;
  feedback: "good" | "bad" | null;
  url: string | null;
  /** The pull request with a fix to Launchpad itself. */
  pull?: string;
}

export type RunEvent = { seq: number; at: number } & (
  | { type: "stage"; data: { stage: Stage; detail?: string } }
  | { type: "route"; data: Route }
  | { type: "text"; data: { text: string; agent?: string } }
  | { type: "thinking"; data: { text: string; agent?: string } }
  | { type: "tool"; data: { name: string; detail: string; ok: boolean; output?: string; agent?: string } }
  | { type: "note"; data: { text: string; kind: Note["kind"]; files?: Attached[] } }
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
export type Service = Provider | "github" | "vercel" | "neon" | "fly";
export type Connections = Record<Service, Connection> & {
  /** Why model-written commands can't run on this computer, if they can't. */
  sandbox: string | null;
  /** Whether the sandbox works isn't known yet. */
  checking: boolean;
  /** True when one click, plus the system's own approval, sets it up. */
  sandboxFixable: boolean;
};
export interface SignIn {
  state: "idle" | "preparing" | "waiting" | "done" | "failed";
  url?: string;
  code?: string;
  error?: string;
}

/** Free uses of an app's AI, paid for by its owner up to a fixed amount. */
export type FreeAi = { waiting: boolean; error: string | null } & ({ on: false } | {
  on: true;
  /** Per visitor. */
  daily: number;
  /** The key was deleted at OpenRouter. */
  gone: boolean;
  /** In dollars; null when OpenRouter couldn't be asked. */
  limit: number | null;
  left: number | null;
  monthly: boolean;
});

/** One part of the endpoint that all apps with accounts share: Google sign-in, Discord sign-in or email. */
export interface EndpointPart {
  /** What it uses: a client ID, or for email the Gmail address. Null while it's off. */
  on: string | null;
  /** The apps online with it. */
  apps: string[];
  /** Apps with accounts, made before it came with them. */
  without: string[];
  /** Opens a sign-in with no app behind it. */
  tryIt?: string | null;
}
export interface Endpoint {
  /** The address Google and Discord have to be told. */
  callback: string;
  google: EndpointPart;
  discord: EndpointPart;
  mail: EndpointPart;
}

/** The server all apps' live rooms share. */
export interface Rooms {
  /** Its name on Fly.io, or null while it isn't set up. */
  on: string | null;
  /** Launchpad has a newer one than what's online. */
  old: boolean;
  /** The apps online with it, and those that have rooms in their code but were shipped without it. */
  apps: string[];
  without: string[];
}

/** Something in the common library. */
export interface Piece { name: string; about: string; usedBy: string[] }
