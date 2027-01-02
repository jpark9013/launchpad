import { existsSync, readdirSync, readFileSync, type Dirent } from "node:fs";
import path from "node:path";
import { recipe } from "./deploy/recipe.ts";
import { trackedAndNew, isRepo } from "./git.ts";
import type { Analysis, Form } from "./types.ts";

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
const LONG_LIVED = /^(socket\.io|ws|bullmq|bull|agenda|node-cron|discord\.js|telegraf|discord\.py|discord|slack-bolt|@slack\/bolt|celery|apscheduler|python-telegram-bot|websockets)$/i;
/** Scrapers and bots: always-on only when the code also loops. */
const ALWAYS_ON = /^(berserk|scrapy|playwright|puppeteer|selenium|beautifulsoup4|bs4|schedule|croner|praw|tweepy|ccxt)$/i;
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

/** How something that isn't hosted reaches the people who use it. */
const HANDED: Record<Form, Pick<Analysis, "title" | "why" | "steps">> = {
  extension: { title: "In your browser, then its store", why: "A browser extension runs in the browser of whoever installs it, so there's no site to host. You can load it from its folder right away, and others get it from the browser's store.", steps: ["Load it from its folder, as the README says.", "To share it, zip what the browser loads and upload that in the Chrome Web Store or Firefox Add-ons developer dashboard."] },
  script: { title: "On your computer", why: "It runs where the program it works with is installed, so there's nothing to host.", steps: ["Run it as the README says.", "To share it, give people access to the repo on GitHub."] },
  addon: { title: "Inside the program it extends", why: "It's installed in another program, so there's nothing to host.", steps: ["Install it as the README says.", "To share it, hand in the built files at that program's own marketplace, if it has one."] },
  engine: { title: "In the game engine, then a store", why: "The engine on your computer runs it and builds it for each system, so there's nothing to host.", steps: ["Open its folder in the engine, as the README says.", "Export a build there, and upload that to itch.io, Steam or an app store to share it."] },
};

/** Reads the repo and says where it should run. Rules only, so it is instant and free. */
export async function analyze(root: string, form?: Form): Promise<Analysis> {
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
  // Made as one of these, so what it uses doesn't turn it into something to host.
  if (form) return set({ ...HANDED[form], rootDirectory: null, checkCommand: null });

  if (pyDeps.has("streamlit")) {
    return set({ target: "streamlit", title: "Streamlit Community Cloud", why: "Streamlit apps need a live Python process with an open connection, which Vercel's functions don't give you. Streamlit's own hosting is free and reads straight from GitHub.", steps: ["Push the repo to GitHub.", "At share.streamlit.io choose New app and pick this repo.", "Paste any secrets into its Secrets box."] });
  }
  /** Fly.io, by itself when the files say how to start the program. */
  const fly = (why: string) => {
    const how = recipe(root, files, { server: Boolean(nodeServer || pyWeb || framework) });
    const forgets = deps.some((d) => /^(better-)?sqlite3$/.test(d)) && !/\[\[mounts\]\]/.test(read(root, "fly.toml"));
    const extra = `${database && !/sqlite/.test(database) ? " Its database is separate: add the connection string under Secrets." : ""}${forgets ? " Its SQLite file would be lost on each deploy unless fly.toml gives it a volume." : ""}`;
    return set({
      target: "fly", title: "Fly.io", why: `${why} It costs about $2 to $4 a month while it runs; Fly.io's free plan covers the first $5 once you add a card.${extra}`, automatic: how !== null,
      steps: how ? ["Connect Fly.io in Settings.", "Press Ship."] : ["Launchpad can't tell how this program starts. Ask for a Dockerfile in the box above.", "Press Ship."],
    });
  };
  if (has("fly.toml")) return fly("It already has a fly.toml, so it's set up for Fly.io.");
  if (longLived && (nodeServer || pyWeb || !framework)) return fly(`${longLived} needs a program that stays running. Vercel's functions stop between requests, so connections and jobs would drop.`);
  if (framework) {
    if (supabase) return set({ target: "vercel-supabase", title: "Vercel, keeping Supabase", why: "The app already uses Supabase, so its data and sign-in should stay there. Vercel runs the front end.", automatic: true, framework: framework[1], steps: ["Add the Supabase URL and keys under Secrets.", "Press Ship."] });
    const server = pyWeb ?? (["nextjs", "nuxtjs", "sveltekit-1", "remix"].includes(framework[1]) ? undefined : nodeServer);
    if (server) {
      return set({ target: "container", title: "Vercel for the site, Fly.io for the API", why: `The ${framework[2]} front end and the ${server} server are separate programs. Vercel alone would put up a page whose requests go nowhere.`, framework: framework[1], steps: ["Import the server's folder here as its own repo, press Ship, and copy its Fly.io address.", "Set that address as the front end's API variable.", "Import the front end's folder too, and press Ship to put it on Vercel."] });
    }
    const other = database && /^(mongoose|mongodb|pymongo)$/i.test(database) ? ["MongoDB", "MongoDB Atlas has a free plan that fits a small app."] : database && /^mysql2?$/i.test(database) ? ["MySQL", "Any hosted MySQL works."] : null;
    if (other) return set({ target: "vercel", title: `Vercel, keeping ${other[0]}`, why: `It's a ${framework[2]} app that already uses ${other[0]} (${database}), so its data can stay there. Vercel runs the app, and the database is hosted separately.`, automatic: true, framework: framework[1], steps: [`Have a hosted ${other[0]} database. ${other[1]}`, "Add its connection string under Secrets.", "Press Ship."] });
    if (database) return set({ target: "vercel-neon", title: "Vercel with Neon Postgres", why: `It's a ${framework[2]} app that stores data on a server (${database}). Neon gives each app its own free Postgres that sleeps when idle; Supabase's free plan stops at two projects.`, automatic: true, framework: framework[1], steps: ["Check that the app speaks Postgres; other databases need a change first.", "Add its connection string under Secrets.", "Press Ship."] });
    return set({ target: "vercel", title: "Vercel", why: `It's a ${framework[2]} app with no server-side storage. Vercel's free plan covers it.`, automatic: true, framework: framework[1], steps: ["Press Ship."] });
  }
  if (pyWeb || nodeServer || has("Dockerfile")) {
    return fly(`This is a ${pyWeb ?? nodeServer ?? "containerised"} server. It runs best as one program that stays up.`);
  }
  const loop = deps.find((d) => ALWAYS_ON.test(d));
  if (loop && /while True|setInterval\(|schedule\.|new Cron|polling/.test(files.filter((f) => /\.(py|[jt]s|mjs)$/.test(f)).slice(0, 60).map((f) => read(root, f)).join("\n"))) return fly(`It uses ${loop} and keeps going by itself, so it needs a program that stays running rather than a website host.`);
  const extension = files.find((f) => /(^|\/)manifest\.json$/.test(f) && /"manifest_version"/.test(read(root, f)));
  if (extension) return set({ title: "Browser extension stores", why: "This is a browser extension. People install it from the Chrome Web Store or Firefox Add-ons, so there's no site to host.", steps: ["Zip the extension's folder.", "Upload it in the store's developer dashboard."] });
  if (has("index.html")) return set({ target: "vercel", title: "Vercel", why: "It's a static site: plain files with nothing to run on a server.", automatic: true, steps: ["Press Ship."] });
  const nested = files.find((f) => /^[^/]+\/index\.html$/.test(f) && !/^(docs|coverage|test)/.test(f));
  if (nested) return set({ target: "vercel", title: "Vercel", why: `The site is plain files in ${path.dirname(nested)}/.`, automatic: true, rootDirectory: path.dirname(nested), steps: ["Press Ship."] });
  return set({ title: "Nothing to host", why: files.length ? "This looks like a library, a command-line program or coursework. There's no web server or page to put online." : "This folder has no tracked files yet.", steps: files.length ? ["If you want it on the web, ask for a small site around it, then ship that."] : [] });
}
