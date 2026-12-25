import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** How to run a repo on Fly.io: any files it lacks, and whether it answers on the web. */
export interface Recipe {
  files: Record<string, string>;
  web: boolean;
}

const FLASK = /^(\w+)\s*=\s*Flask\(/m;
const ASGI = /^(\w+)\s*=\s*(?:FastAPI|Starlette|Quart)\(/m;

/** The six regions Fly.io is keeping, by the clock of whoever is deploying. */
export function nearestRegion(minutesWestOfUtc = new Date(new Date().getFullYear(), 0, 1).getTimezoneOffset()) {
  const h = -minutesWestOfUtc / 60;
  return h <= -7 ? "sjc" : h <= -2 ? "iad" : h < 1 ? "lhr" : h < 4.5 ? "fra" : h < 9 ? "sin" : h === 9 ? "nrt" : "sin";
}

/** Null when the way to start it can't be read from the files. */
export function recipe(root: string, tracked: string[], o: { server: boolean }): Recipe | null {
  const read = (f: string) => {
    try {
      return readFileSync(path.join(root, f), "utf8");
    } catch {
      return "";
    }
  };
  const has = (f: string) => tracked.includes(f) && existsSync(path.join(root, f));
  if (has("fly.toml")) return { files: {}, web: /^\s*(\[http_service\]|\[\[services\]\])/m.test(read("fly.toml")) };

  let port = 8080;
  let web = o.server;
  let dockerfile = "";
  if (has("Dockerfile")) {
    const open = /^\s*EXPOSE\s+(\d+)/im.exec(read("Dockerfile"))?.[1];
    if (open) (port = Number(open)), (web = true);
  } else {
    const proc = /^(web|worker|bot|app):\s*(.+)$/m.exec(read("Procfile"));
    if (proc) web = proc[1] === "web";
    const image = has("package.json") ? node(proc?.[2]) : python(proc?.[2]);
    if (!image) return null;
    dockerfile = image;
  }

  function node(start?: string) {
    if (["pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"].some(has)) return null;
    let scripts: Record<string, string> = {};
    try {
      scripts = JSON.parse(read("package.json")).scripts ?? {};
    } catch {
      return null;
    }
    const run = start ?? (scripts.start ? "npm start" : ["index.js", "server.js", "bot.js"].filter(has).map((f) => `node ${f}`)[0]);
    if (!run) return null;
    // The slim image has no certificates, so programs other than Node itself couldn't reach any https address.
    return `FROM node:26-slim\nRUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*\nWORKDIR /app\nCOPY . .\nRUN ${has("package-lock.json") ? "npm ci" : "npm install"}${scripts.build ? " && npm run build" : ""}\nENV NODE_ENV=production PORT=8080 HOST=0.0.0.0\nCMD ${run}\n`;
  }
  function python(start?: string) {
    const install = has("requirements.txt") ? "-r requirements.txt" : has("pyproject.toml") ? "." : null;
    if (!install) return null;
    let run = start;
    let extra = "";
    for (const f of tracked.filter((t) => /^[\w/]+\.py$/.test(t) && t.split("/").length <= 2 && !/test/.test(t))) {
      if (run) break;
      const module = f.slice(0, -3).replaceAll("/", ".");
      const [asgi, flask] = [ASGI, FLASK].map((re) => re.exec(read(f))?.[1]);
      if (asgi) (run = `uvicorn ${module}:${asgi} --host 0.0.0.0 --port 8080`), (extra = " uvicorn"), (web = true);
      else if (flask) (run = `gunicorn --bind 0.0.0.0:8080 ${module}:${flask}`), (extra = " gunicorn"), (web = true);
    }
    const file = ["main.py", "bot.py", "app.py", "run.py", "scraper.py"].find(has);
    run ??= file && `python ${file}`;
    return run ? `FROM python:3.14-slim\nWORKDIR /app\nCOPY . .\nRUN pip install --no-cache-dir ${install}${extra}\nENV PORT=8080 PYTHONUNBUFFERED=1\nCMD ${run}\n` : null;
  }

  const toml = `primary_region = "${nearestRegion()}"

[build]
  dockerfile = "Dockerfile"
${web ? `
[http_service]
  internal_port = ${port}
  force_https = true
  auto_stop_machines = "off"
  auto_start_machines = false
  min_machines_running = 1
` : ""}
[[restart]]
  policy = "always"

[[vm]]
  cpu_kind = "shared"
  cpus = 1
  memory = "512mb"
`;
  return { files: { "fly.toml": toml, ...(dockerfile ? { Dockerfile: dockerfile } : {}) }, web };
}

/** What a model may not ask for in an app Launchpad runs by itself, because it costs real money every month. */
export function tooBig(toml: string): string | null {
  if (/performance|gpu/i.test(toml.replace(/#.*$/gm, ""))) return "a dedicated processor";
  for (const [, n, unit] of toml.matchAll(/^\s*memory(?:_mb)?\s*=\s*["']?(\d+)\s*(gb|mb)?/gim)) if (Number(n) * (unit?.toLowerCase() === "gb" ? 1024 : 1) > 2048) return "more than 2 GB of memory";
  if (/^\s*size\s*=\s*["']shared-cpu-[248]x/im.test(toml)) return "a larger machine";
  for (const [, n] of toml.matchAll(/^\s*(?:cpus|min_machines_running)\s*=\s*(\d+)/gm)) if (Number(n) > 2) return "more than two processors or machines";
  for (const [, n] of toml.matchAll(/^\s*initial_size\s*=\s*["']?(\d+)/gm)) if (Number(n) > 10) return "more than 10 GB of storage";
  return null;
}
