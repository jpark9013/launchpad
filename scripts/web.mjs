// @ts-check
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";

/**
 * Puts Launchpad on the internet, on a machine of your own at Fly.io:
 *   node scripts/web.mjs create [region]   makes it and prints the link for the first passkey
 *   node scripts/web.mjs update <name>     puts this version there
 *   node scripts/web.mjs recover <name>    a new setup link, if every passkey is lost
 */
const root = path.resolve(import.meta.dirname, "..");
const [what, arg] = process.argv.slice(2);
const fly = (/** @type {string[]} */ args, input = /** @type {string | undefined} */ (undefined)) => void execFileSync("fly", args, { cwd: root, input, stdio: [input === undefined ? "inherit" : "pipe", "inherit", "inherit"] });
/** Through stdin, so nothing secret shows in the list of running programs. */
const secrets = (/** @type {string} */ app, /** @type {Record<string, string>} */ all, /** @type {string[]} */ ...more) => fly(["secrets", "import", "--app", app, ...more], Object.entries(all).map(([k, v]) => `${k}=${v}`).join("\n"));
const deploy = (/** @type {string} */ app, /** @type {string[]} */ ...more) => fly(["deploy", ".", "--app", app, "--config", "hosting/fly.toml", "--dockerfile", "hosting/Dockerfile", "--ha=false", "--env", `LAUNCHPAD_WEB=https://${app}.fly.dev`, ...more]);
const say = (/** @type {string} */ app, /** @type {string} */ code) => console.log(`\nOpen this link to make your passkey. It works once, and until then whoever has it can take over this Launchpad:\n  https://${app}.fly.dev/#setup=${code}\n`);
const code = () => randomBytes(32).toString("base64url");

if (what === "create") {
  // Hard to guess, though what keeps people out is the passkey. A network of its own keeps your other Fly.io apps out of its reach.
  const app = `launchpad-${randomBytes(5).toString("hex")}`;
  const setup = code();
  fly(["apps", "create", app, "--network", app]);
  secrets(app, { LAUNCHPAD_MASTER_KEY: randomBytes(32).toString("hex"), LAUNCHPAD_SETUP: setup }, "--stage");
  deploy(app, ...(arg ? ["--primary-region", arg] : []));
  say(app, setup);
} else if (what === "update" && arg) deploy(arg);
else if (what === "recover" && arg) {
  const setup = code();
  secrets(arg, { LAUNCHPAD_SETUP: setup });
  say(arg, setup);
} else {
  console.error("node scripts/web.mjs create [region] | update <name> | recover <name>");
  process.exit(1);
}
