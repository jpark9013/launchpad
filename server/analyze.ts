import { existsSync, readdirSync, readFileSync, type Dirent } from "node:fs";
import path from "node:path";
import { trackedAndNew, isRepo } from "./git.ts";
import type { Analysis } from "./types.ts";

const read = (root: string, f: string) => {
  try {
    return readFileSync(path.join(root, f), "utf8");
  } catch {
    return "";
  }
};

const FRAMEWORKS: [dep: string, preset: string, label: string][] = [
  ["next", "nextjs", "Next.js"],
  ["nuxt", "nuxtjs", "Nuxt"],
  ["@sveltejs/kit", "sveltekit-1", "SvelteKit"],
  ["astro", "astro", "Astro"],
  ["@remix-run/react", "remix", "Remix"],
  ["react-scripts", "create-react-app", "Create React App"],
  ["@angular/core", "angular", "Angular"],
  ["gatsby", "gatsby", "Gatsby"],
  ["vite", "vite", "Vite"],
];

const DATABASES = /^(pg|postgres|mysql2?|mongoose|mongodb|better-sqlite3|sqlite3|@prisma\/client|prisma|drizzle-orm|typeorm|sequelize|@neondatabase\/serverless|knex|psycopg2?(-binary)?|sqlalchemy|asyncpg|pymongo|django)$/i;
const LONG_LIVED = /^(socket\.io|ws|bullmq|bull|agenda|node-cron|discord\.js|telegraf|discord\.py|discord|celery|apscheduler|python-telegram-bot|websockets)$/i;
const WEB_PY = /^(flask|fastapi|django|starlette|tornado|aiohttp|quart)$/i;

const SKIP = /^(node_modules|\.git|\.venv|venv|dist|build|\.next|__pycache__|target|vendor)$/;
/** For folders without git: the same list, minus the usual generated folders. */
function walk(root: string, dir = "", depth = 0, out: string[] = []): string[] {
  let entries: Dirent[] = [];
  try {
    entries = readdirSync(path.join(root, dir), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (out.length >= 5000) break;
    if (e.isFile()) out.push(path.posix.join(dir, e.name));
    else if (e.isDirectory() && depth < 5 && !SKIP.test(e.name)) walk(root, path.posix.join(dir, e.name), depth + 1, out);
  }
  return out;
}

/** Reads the repo and says where it should run. Rules only, so it is instant and free. */
export async function analyze(root: string): Promise<Analysis> {
  const files = isRepo(root) ? await trackedAndNew(root) : walk(root);
  const has = (f: string) => files.includes(f) || existsSync(path.join(root, f));
  const ext = (e: string) => files.filter((f) => f.endsWith(e) && !/(^|\/)(node_modules|vendor|third_party)\//.test(f)).length;
  const base: Analysis = { stack: [], target: "none", title: "", why: "", steps: [], automatic: false, framework: null, rootDirectory: null, checkCommand: null, envNames: [] };

  // The web app may live in a subfolder: prefer a package.json that names a framework.
  const manifests = files.filter((f) => /(^|\/)package\.json$/.test(f) && f.split("/").length <= 3).sort((a, b) => a.split("/").length - b.split("/").length);
  if (!manifests.length && has("package.json")) manifests.push("package.json");
  const parsed = manifests.flatMap((f) => {
    try {
      const p = JSON.parse(read(root, f));
      return [{ dir: path.dirname(f), scripts: (p.scripts ?? {}) as Record<string, string>, deps: { ...p.devDependencies, ...p.dependencies } as Record<string, string> }];
    } catch {
      return [];
    }
  });
  const web = parsed.find((p) => FRAMEWORKS.some(([d]) => d in p.deps)) ?? parsed[0];
  const jsDeps = new Set(parsed.flatMap((p) => Object.keys(p.deps)));
  const pyText = files.filter((f) => /(^|\/)(requirements[^/]*\.txt|pyproject\.toml|Pipfile)$/.test(f)).map((f) => read(root, f)).join("\n") || read(root, "requirements.txt");
  // One per line in requirements.txt; quoted anywhere, several to a line, in pyproject.toml.
  const pyDeps = new Set(
    [/^\s*([A-Za-z0-9_.-]+)\s*(?:\[[^\]]*\])?\s*(?:[=<>~!;]|$)/gm, /["']([A-Za-z0-9_.-]+)\s*(?:\[[^\]]*\])?\s*(?:[=<>~!;][^"']*)?["']/g].flatMap((re) => [...pyText.matchAll(re)].map((m) => m[1].toLowerCase())),
  );
  const deps = [...jsDeps, ...pyDeps];

  const framework = web && FRAMEWORKS.find(([d]) => d in web.deps);
  const database = deps.find((d) => DATABASES.test(d));
  const supabase = deps.some((d) => d.startsWith("@supabase/") || d === "supabase");
  const longLived = deps.find((d) => LONG_LIVED.test(d));
  const pyWeb = [...pyDeps].find((d) => WEB_PY.test(d));
  const nodeServer = ["express", "fastify", "koa", "hono", "@nestjs/core", "apollo-server"].find((d) => jsDeps.has(d));

  if (framework) base.stack.push(framework[2]);
  if (nodeServer) base.stack.push(nodeServer === "@nestjs/core" ? "NestJS" : nodeServer[0].toUpperCase() + nodeServer.slice(1));
  if (pyWeb) base.stack.push(pyWeb === "fastapi" ? "FastAPI" : pyWeb[0].toUpperCase() + pyWeb.slice(1));
  if (pyDeps.has("streamlit")) base.stack.push("Streamlit");
  if (supabase) base.stack.push("Supabase");
  if (database) base.stack.push(database);
  if (has("Dockerfile")) base.stack.push("Docker");
  for (const [e, label] of [[".ts", "TypeScript"], [".tsx", "TypeScript"], [".js", "JavaScript"], [".py", "Python"], [".cpp", "C++"], [".rs", "Rust"], [".go", "Go"], [".java", "Java"], [".swift", "Swift"], [".ipynb", "Jupyter"]] as const) {
    if (ext(e) && !base.stack.includes(label)) base.stack.push(label);
  }
  base.stack = base.stack.slice(0, 7);

  const example = files.filter((f) => /\.env\.(example|sample|template)$/.test(f)).map((f) => read(root, f)).join("\n");
  base.envNames = [...new Set([...example.matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]+)\s*=/gm)].map((m) => m[1]))].slice(0, 40);

  if (web) {
    base.rootDirectory = web.dir === "." ? null : web.dir;
    const script = ["check", "build", "typecheck", "test"].find((s) => web.scripts[s] && !/no test specified/.test(web.scripts[s]));
    if (script) base.checkCommand = `${web.dir === "." ? "" : `cd ${JSON.stringify(web.dir)} && `}npm run ${script}`;
  }

  const set = (a: Partial<Analysis>) => ({ ...base, ...a });

  if (pyDeps.has("streamlit")) {
    return set({ target: "streamlit", title: "Streamlit Community Cloud", why: "Streamlit apps need a live Python process with an open connection, which Vercel's functions don't give you. Streamlit's own hosting is free and reads straight from GitHub.", steps: ["Push the repo to GitHub.", "At share.streamlit.io choose New app and pick this repo.", "Paste any secrets into its Secrets box."] });
  }
  if (longLived && (nodeServer || pyWeb || !framework)) {
    return set({ target: "container", title: "Railway or Fly.io", why: `${longLived} needs a process that stays running. Vercel's functions stop between requests, so connections and jobs would drop.`, steps: ["Push the repo to GitHub.", "In Railway choose Deploy from GitHub repo.", "Add your variables, then Generate Domain."] });
  }
  if (framework) {
    if (supabase) return set({ target: "vercel-supabase", title: "Vercel, keeping Supabase", why: "The app already uses Supabase, so its data and sign-in should stay there. Vercel runs the front end.", automatic: true, framework: framework[1], steps: ["Add the Supabase URL and keys under Secrets.", "Press Ship."] });
    const server = pyWeb ?? (["nextjs", "nuxtjs", "sveltekit-1", "remix"].includes(framework[1]) ? undefined : nodeServer);
    if (server) {
      return set({ target: "container", title: "Vercel for the site, Railway for the API", why: `The ${framework[2]} front end and the ${server} server are separate programs. Vercel alone would put up a page whose requests go nowhere.`, framework: framework[1], steps: ["Deploy the server folder on Railway and copy its address.", "Set that address as the front end's API variable.", "Deploy the front end on Vercel."] });
    }
    if (database) return set({ target: "vercel-neon", title: "Vercel with Neon Postgres", why: `It's a ${framework[2]} app that stores data on a server (${database}). Neon gives each app its own free Postgres that sleeps when idle; Supabase's free plan stops at two projects.`, automatic: true, framework: framework[1], steps: ["Check that the app speaks Postgres; other databases need a change first.", "Add its connection string under Secrets.", "Press Ship."] });
    return set({ target: "vercel", title: "Vercel", why: `It's a ${framework[2]} app with no server-side storage. Vercel's free plan covers it.`, automatic: true, framework: framework[1], steps: ["Press Ship."] });
  }
  if (pyWeb || nodeServer || has("Dockerfile")) {
    return set({ target: "container", title: "Railway or Fly.io", why: `This is a ${pyWeb ?? nodeServer ?? "containerised"} server. It runs best as one long-lived process next to its database.`, steps: ["Push the repo to GitHub.", "In Railway choose Deploy from GitHub repo.", "Add a Postgres service if it needs one, then Generate Domain."] });
  }
  const extension = files.find((f) => /(^|\/)manifest\.json$/.test(f) && /"manifest_version"/.test(read(root, f)));
  if (extension) return set({ title: "Browser extension stores", why: "This is a browser extension. People install it from the Chrome Web Store or Firefox Add-ons, so there's no site to host.", steps: ["Zip the extension's folder.", "Upload it in the store's developer dashboard."] });
  if (has("index.html")) return set({ target: "vercel", title: "Vercel", why: "It's a static site: plain files with nothing to run on a server.", automatic: true, steps: ["Press Ship."] });
  const nested = files.find((f) => /^[^/]+\/index\.html$/.test(f) && !/^(docs|coverage|test)/.test(f));
  if (nested) return set({ target: "vercel", title: "Vercel", why: `The site is plain files in ${path.dirname(nested)}/.`, automatic: true, rootDirectory: path.dirname(nested), steps: ["Press Ship."] });
  return set({ title: "Nothing to host", why: files.length ? "This looks like a library, a command-line program or coursework. There's no web server or page to put online." : "This folder has no tracked files yet.", steps: files.length ? ["If you want it on the web, ask for a small site around it, then ship that."] : [] });
}
