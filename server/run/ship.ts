import { createECDH, randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { push } from "../actions.ts";
import { analyze } from "../analyze.ts";
import { endpoints } from "../config.ts";
import { repos, runs, settings } from "../db.ts";
import { sleep } from "../deploy/http.ts";
import * as fly from "../deploy/fly.ts";
import { createDatabase } from "../deploy/neon.ts";
import { tooBig } from "../deploy/recipe.ts";
import * as vercel from "../deploy/vercel.ts";
import { commitAll, createPrivateRemote, gh, git, githubAccount, goTo, remoteOf, trackedAndNew, assertNoLeaks } from "../git.ts";
import { aiParts, isAiKey, ownerAi, refusal, WHY } from "../guardrail.ts";
import { endpointVars, getsEndpoint } from "../endpoint.ts";
import { roomVars, usesRooms } from "../rooms.ts";
import { restoreGate } from "../scaffold.ts";
import { redact } from "../scan.ts";
import { inShort, tryOut } from "../tryout.ts";
import type { Fault, Live, Repo } from "../types.ts";
import { vault } from "../vault.ts";
import { Mender } from "./mend.ts";
import { isWeb, asVisitor, answers, remember, tracked, howToRun, fingerprint, noteFaults, hostOf, servicesOf, type Sent, subject, slugOf } from "./common.ts";

/** From a passing check to an address that works for a stranger, and back to the last good version if it doesn't. */
export abstract class Shipper extends Mender {
  protected async ship(repoId: string, message = subject(this.req.prompt) || "Update") {
    let repo = repos.get(repoId)!;
    const { broken = [] } = this.run.trial ?? {};
    if (broken.length) throw new Error(`It isn't online, because trying it out found ${broken.length === 1 ? "something" : `${broken.length} things`} broken that couldn't be fixed. The app is finished otherwise: continue to have another go at it, or ship it anyway.`);
    if (this.req.mode === "ship" && !this.req.auto && repo.held) repo = repos.update(repo.id, { held: false }); // the person has decided
    // Ship can also be pressed after a hand edit, without going through build().
    if (this.req.mode === "ship" && !this.req.outage && repo.checkCommand) {
      this.stage("check");
      await this.visitorsPay(repo);
      const check = await this.check(repo);
      if (!check.ok) throw new Error(`The local check failed. Fix the errors and press Ship again.\n${redact(check.output).slice(-800)}`);
    }
    this.stage("commit");
    if (repo.template || repo.form) {
      const problem = restoreGate(repo.path, repo, await trackedAndNew(repo.path));
      if (problem) throw new Error(problem);
    }
    if (await commitAll(repo, message)) this.log(`Committed: ${message}`);
    // A host that watches GitHub deploys on push, so for anything already online this comes first.
    if (repo.template || repo.vercelProjectId || repo.flyApp || repo.liveUrl) await this.visitorsPay(repo);
    let github = await remoteOf(repo.path);
    const foreignRemote = !github && (await git(repo.path, ["remote"])).trim() !== "";
    if (!github && !foreignRemote) {
      if (await githubAccount()) {
        assertNoLeaks(repo, await trackedAndNew(repo.path));
        github = await createPrivateRemote(repo);
        this.notice(`Created the private repo ${github}.`);
      } else {
        this.need("github");
        this.notice("GitHub isn't connected, so the code is only on this computer.", "warn");
      }
    }
    if (github || foreignRemote) await push(repo);
    repo = repos.update(repo.id, { github });

    let plan = repo.analysis;
    // "container" is what older versions said before Fly.io was built in.
    if (!plan || (plan.target === "container" && !repo.template)) repo = repos.update(repo.id, { analysis: (plan = await analyze(repo.path, repo.form)) });
    runs.update(this.id, { services: servicesOf(repo) });
    if (hostOf(repo, plan) === "fly" || repo.template || plan.automatic || repo.host) await this.visitorsPay(repo);
    if (hostOf(repo, plan) === "fly") return this.shipToFly(repo, github);
    if (!repo.template && !plan.automatic && repo.host !== "vercel") {
      this.need("manual-host");
      if (github) this.notice(repo.form ? "Saved to GitHub. It runs on your own computer: Use it, on its page, says how to install and start it." : plan.target === "none" ? "Pushed to GitHub. There's nothing in this repo to put online." : `Pushed to GitHub. ${plan.title} is the right host for this one, and that part is by hand: see the Deploy tab.`);
      return;
    }
    if (!vault.has("provider", "Vercel token")) {
      this.need("vercel");
      return this.notice("The code is ready. Connect Vercel in Settings, then press Ship to put it online.", "warn");
    }
    if (repo.template === "fullstack" && !vault.has(`repo:${repo.id}`, "DATABASE_URL") && !vault.has("provider", "Neon API key")) {
      this.need("neon");
      return this.notice("This app needs a database. Connect Neon in Settings, then press Ship to put it online.", "warn");
    }
    await this.deploy(repo, plan.framework ?? (repo.template ? "nextjs" : null), plan.rootDirectory, github);
  }

  /** Stops anything that would let strangers use AI on the owner's account. */
  protected async visitorsPay(repo: Repo) {
    const uses = ownerAi(repo.path, await trackedAndNew(repo.path), isWeb(repo));
    if (uses.length) throw new Error(refusal(uses));
    const saved = vault.names(`repo:${repo.id}`).filter((n) => isAiKey(n, vault.get(`repo:${repo.id}`, n) ?? ""));
    if (saved.length) throw new Error(`I didn't put this online, because ${saved.join(" and ")} under Secrets would run AI on your account. ${WHY} Delete ${saved.length > 1 ? "them" : "it"} there, then press Ship.`);
  }

  protected async deploy(repo: Repo, framework: string | null, rootDirectory: string | null, github: string | null) {
    const scope = `repo:${repo.id}` as const;
    this.stage("hosting");
    let project: vercel.Project;
    if (repo.vercelProjectId) project = await vercel.getProject(repo.vercelProjectId);
    else {
      project = (repo.origin === "imported" && github && (await vercel.findProjectFor(github))) || (await vercel.createProject(slugOf(repo), { framework, rootDirectory }));
      repo = repos.update(repo.id, { vercelProjectId: project.id });
    }

    if (repo.template === "fullstack") {
      if (!vault.has(scope, "DATABASE_URL")) {
        this.log("Creating a Postgres database just for this app…");
        const d = await createDatabase(slugOf(repo), this.signal);
        vault.set(scope, "DATABASE_URL", d.pooled);
        vault.set(scope, "DATABASE_URL_UNPOOLED", d.direct);
        repo = repos.update(repo.id, { neonProjectId: d.projectId });
      }
      if (!vault.has(scope, "BETTER_AUTH_SECRET")) vault.set(scope, "BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
      if (!vault.has(scope, "INVITE_CODE")) vault.set(scope, "INVITE_CODE", randomBytes(9).toString("base64url"));
      vault.set(scope, "ACCESS_MODE", repo.access ?? "invite");
      const domain = await vercel.productionDomain(project.id);
      const origin = domain && `${endpoints.liveScheme}://${domain}`;
      if (origin) vault.set(scope, "BETTER_AUTH_URL", origin);
      await this.give(repo, project.id, endpointVars(repo, origin));
    }
    repo = await this.supply(repo, project.id);
    const nameless = repo.template === "fullstack" && !vault.has(scope, "BETTER_AUTH_URL");
    // Vercel keeps this one so that nobody can read it back, and no copy stays here: with it, the owner could decrypt visitors' AI keys.
    if (isWeb(repo)) {
      if (vault.has(scope, "AI_COOKIE_SECRET")) vault.delete(scope, "AI_COOKIE_SECRET");
      if (aiParts(repo.path, await tracked(repo)).ai && !(await vercel.hasEnv(project.id, "AI_COOKIE_SECRET"))) await vercel.setEnv(project.id, { AI_COOKIE_SECRET: randomBytes(32).toString("hex") });
    }
    // Only this repo's scope is read here; provider keys and other repos' secrets have no path to Vercel.
    const names = vault.names(scope);
    await vercel.setEnv(project.id, Object.fromEntries(names.map((n) => [n, vault.get(scope, n)!])));
    this.missingSecrets(repo, names);

    await this.publish(repo, "Vercel", github, async (files) => {
      const commit = (await git(repo.path, ["rev-parse", "HEAD"])).trim();
      const d = await vercel.upload(project.id, project.name, repo.path, files, framework, commit, this.signal);
      const result = await vercel.waitUntilLive((d.id ?? d.uid)!, this.log, this.signal);
      if (result.ok) {
        const domain = (await vercel.productionDomain(project.id)) ?? result.aliases.sort((a, b) => a.length - b.length)[0] ?? d.url;
        const problem = await this.confirmLive(repo, `${endpoints.liveScheme}://${domain}`, github);
        if (problem) return { ok: false, log: result.log, problem };
      }
      return { ...result, live: { host: "vercel" as const, ref: (d.id ?? d.uid)! } };
    });
    // Vercel may give out the address only with the first deploy, and signing in with Google and sending email go with the address.
    if (nameless && getsEndpoint(repo) && (await vercel.productionDomain(project.id))) await this.deploy(repos.get(repo.id)!, framework, rootDirectory, github);
  }

  private async give(repo: Repo, projectId: string, vars: Record<string, string | null>) {
    const scope = `repo:${repo.id}` as const;
    for (const [name, value] of Object.entries(vars)) {
      if (value) vault.set(scope, name, value);
      else if (vault.has(scope, name)) (await vercel.removeEnv(projectId, name), vault.delete(scope, name));
    }
  }

  /** What the parts from the common library need to work online. */
  private async supply(repo: Repo, projectId: string) {
    const scope = `repo:${repo.id}` as const, has = (file: string) => existsSync(path.join(repo.path, file));
    if (has("common/push/server.ts") && !vault.has(scope, "PUSH_PRIVATE_KEY")) {
      // Devices know the app by these, so they stay the same for good.
      const key = createECDH("prime256v1");
      key.generateKeys();
      vault.set(scope, "PUSH_PUBLIC_KEY", key.getPublicKey("base64url"));
      vault.set(scope, "PUSH_PRIVATE_KEY", key.getPrivateKey("base64url").padStart(43, "A"));
    }
    // An imported project may have set its own on Vercel.
    if (isWeb(repo) && has("vercel.json") && /"(schedules|crons)"/.test(readFileSync(path.join(repo.path, "vercel.json"), "utf8")) && !vault.has(scope, "CRON_SECRET")) vault.set(scope, "CRON_SECRET", randomBytes(32).toString("hex"));
    const live = roomVars(repo);
    await this.give(repo, projectId, live);
    if (usesRooms(repo) && !live.ROOMS_URL) this.notice("People can't meet in this app's live rooms yet. Set up Live rooms in Settings, then press Ship again.", "warn");
    if (has("common/files/index.ts") && !repo.blobStoreId) {
      this.log("Creating a private store for this app's photos and files…");
      try {
        return repos.update(repo.id, { blobStoreId: await vercel.createStore(`${slugOf(repo)}-files`, projectId) });
      } catch (e) {
        this.signal.throwIfAborted();
        this.notice(`Vercel didn't give this app a store for photos and files: ${(e as Error).message.slice(0, 200)} Everything else works, and the next Ship tries again.`, "warn");
      }
    }
    return repo;
  }

  /** For programs that have to keep running: one small machine on Fly.io, with the repo's own secrets and nothing else. */
  protected async shipToFly(repo: Repo, github: string | null) {
    if (!vault.has("provider", "Fly.io token")) {
      this.need("fly");
      return this.notice("The code is ready. Connect Fly.io in Settings, then press Ship to put it online.", "warn");
    }
    const plan = async (files: string[]) => {
      const how = howToRun(repo, files);
      if (!how) throw new Error("I can't tell how this program starts. Ask for a Dockerfile in the box on its page, then press Ship.");
      const big = (repo.template || this.mended) && existsSync(path.join(repo.path, "fly.toml")) && tooBig(readFileSync(path.join(repo.path, "fly.toml"), "utf8"));
      if (big) throw new Error(`fly.toml asks for ${big}, which costs a lot more each month than these programs normally need, so I didn't deploy it. Ask for something smaller, or deploy it yourself with fly deploy.`);
      return how;
    };
    const { web } = await plan(await tracked(repo));

    this.stage("hosting");
    let app = repo.flyApp ?? null;
    if (!app && !repo.template) {
      const named = fly.namedApp(repo.path);
      if (named && (await fly.appExists(named))) app = named;
    }
    app ??= await fly.createApp(slugOf(repo));
    repo = repos.update(repo.id, { flyApp: app });
    const scope = `repo:${repo.id}` as const;
    const names = vault.names(scope);
    await fly.setSecrets(app, Object.fromEntries(names.map((n) => [n, vault.get(scope, n)!])));
    this.missingSecrets(repo, names);

    await this.publish(repo, "Fly.io", github, async (files) => {
      const how = await plan(files);
      const dir = fly.exportFiles(repo.path, files, how);
      let result: Awaited<ReturnType<typeof fly.deploy>>;
      try {
        result = await fly.deploy(app, dir, this.log, this.signal);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      // The program's own words say more about a crash than the deploy does.
      const failed = async (problem?: string) => ({ ok: false, problem, log: `${result.log}\n${await this.flyLog(app)}` });
      if (!result.ok) return failed();
      await fly.power(app, true).catch(() => {}); // it may have been stopped by hand
      // Fly.io already said nobody will reach it. That can be a slow start, so it gets a moment, not minutes.
      const deaf = /not listening on the expected address/i.test(result.log);
      const problem = how.web ? await this.confirmLive(repo, `${endpoints.liveScheme}://${endpoints.flyHost(app)}`, github, deaf ? 45_000 : undefined) : await this.confirmRunning(app);
      if (problem) return failed(deaf ? `${problem.replace(/\.$/, "")}: the program isn't listening on the port Fly.io uses` : problem);
      const cost = await fly.monthlyCost(app).catch(() => null);
      if (cost) this.notice(`It runs all the time and costs about $${cost.toFixed(2)} a month on Fly.io, plus 15 cents per GB of storage. You can pause it on its page.`);
      repos.update(repo.id, { setup: fingerprint(how) });
      const ref = await fly.imageOf(app).catch(() => null);
      return { ok: true, log: "", live: ref ? { host: "fly" as const, ref, toml: how.files["fly.toml"] ?? readFileSync(path.join(repo.path, "fly.toml"), "utf8") } : undefined };
    }, web);
  }

  /** With no web address to try, "running" means it is still up after a while. Null when it is, else its log. */
  protected async confirmRunning(app: string): Promise<string | null> {
    this.stage("live", "Fly.io");
    let good = 0;
    for (let i = 0; i < 24; i++) {
      await sleep(endpoints.liveScheme === "http" ? 50 : 5000, this.signal);
      const all = await fly.listMachines(app);
      good = all.some((m) => m.state === "ready") ? good + 1 : 0;
      if (good === 4) return this.notice("It's running on Fly.io."), null;
    }
    return "The program keeps stopping.";
  }
  protected missingSecrets(repo: Repo, names: string[]) {
    const missing = repo.neededSecrets.filter((s) => !names.includes(s.name));
    if (!missing.length) return;
    this.need("secrets");
    this.notice(`The app is missing ${missing.map((s) => s.name).join(", ")}. Add ${missing.length > 1 ? "them" : "it"} under Secrets, then press Ship.`, "warn");
  }

  /** Puts it online. If that takes down something that worked, or a fix breaks something else, the last good version goes back. */
  protected async publish(repo: Repo, host: string, github: string | null, send: (files: string[]) => Promise<Sent>, page = true) {
    this.good = await this.onlineNow(repo);
    let error: unknown;
    try {
      await this.deliver(repo, host, github, send, page);
      if (!this.worse) return;
    } catch (e) {
      this.signal.throwIfAborted();
      error = e;
    }
    const now = repos.get(repo.id)!;
    const down = async () => this.sent && settings.get("autoDebug", true) && (this.down || !(await answers(now)));
    if (this.good && (this.worse || (await down()))) {
      this.notice(this.worse ? "The fix broke something else, so I'm putting the version before it back online." : "Visitors can't use it now, so I'm putting the last version that worked back online.", "warn");
      try {
        // Work the person asked for stays in the folder. A fix nobody asked for doesn't.
        await this.goBack(now, this.good, this.goodIsOurs || this.req.auto === "debug");
        if (!error) return;
      } catch (e) {
        this.signal.throwIfAborted();
        this.notice(`Putting it back didn't work: ${redact((e as Error).message)}`, "error");
      }
    }
    if (error) throw error;
  }

  /** The last version seen working, and whether this run made it. */
  protected good: Live | null = null;
  protected goodIsOurs = false;
  /** Whether this run got as far as sending anything, and whether visitors were let down by the last thing it sent. */
  protected sent = false;
  protected down = false;
  /** A fix left the app with faults it didn't have. */
  protected worse = false;

  /** What the host serves before this deploy, if a visitor can use it. It's asked, since a deploy may have come from elsewhere. */
  protected async onlineNow(repo: Repo): Promise<Live | null> {
    if (!(await answers(repo))) return null;
    try {
      const { lives = [] } = repo;
      let live: Live;
      if (repo.flyApp) {
        const ref = await fly.imageOf(repo.flyApp);
        if (!ref) return null;
        const toml = howToRun(repo, await tracked(repo))?.files["fly.toml"] ?? readFileSync(path.join(repo.path, "fly.toml"), "utf8");
        live = { ref, host: "fly", toml, commit: lives.length ? null : (repo.shipped ?? null), at: Date.now() };
      } else {
        const d = await vercel.serving(new URL(repo.liveUrl!).host);
        live = { ref: (d.id ?? d.uid)!, host: "vercel", commit: d.meta?.launchpadCommit ?? d.meta?.githubCommitSha ?? null, at: d.createdAt ?? Date.now() };
      }
      const known = lives.find((l) => l.ref === live.ref);
      remember(repo.id, known ?? live);
      return known ?? live;
    } catch (e) {
      console.warn(`Couldn't note what ${repo.name} runs now:`, (e as Error).message);
      return null;
    }
  }

  /** An earlier version goes online again as it was built then. With `code`, the folder follows, so that the next Ship doesn't undo it. */
  protected async goBack(repo: Repo, to: Live, code: boolean) {
    this.stage("deploy", "Putting the earlier version back");
    if (to.host === "vercel") {
      if (!repo.vercelProjectId) throw new Error("This app isn't on Vercel any more.");
      await vercel.promote(repo.vercelProjectId, to.ref, this.signal);
    } else {
      if (!repo.flyApp || !to.toml) throw new Error("This app isn't on Fly.io any more.");
      const dir = fly.exportFiles(repo.path, [], { files: { "fly.toml": to.toml }, web: true });
      try {
        const r = await fly.deploy(repo.flyApp, dir, this.log, this.signal, to.ref);
        if (!r.ok) throw new Error(`Fly.io couldn't start the earlier version:\n${redact(r.log).slice(-1000)}`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      await fly.power(repo.flyApp, true).catch(() => {});
    }
    // It's online from here on, whatever happens to the folder.
    remember(repo.id, to);
    repos.update(repo.id, { shipped: to.commit ?? undefined, setup: undefined });
    // A deploy that never got anything online doesn't get the older version to its name.
    if (this.req.back || this.run.commit) runs.update(this.id, { commit: to.commit ?? undefined });
    const problem = repo.liveUrl ? await this.confirmLive(repo, repo.liveUrl, null) : await this.confirmRunning(repo.flyApp!);
    if (problem) throw new Error(problem);
    // What was already wrong in it isn't news: nothing should set out to fix it again by itself.
    if (repo.liveUrl) await this.tryIt(repos.get(repo.id)!, true);
    const folder = code ? await this.folderTo(repo, to) : "The folder still has the newer work, so fix that before you press Ship.";
    runs.update(this.id, { summary: `The version from ${new Date(to.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })} is back online. ${folder} Data the app saved isn't changed by this.` });
  }

  /** Makes the folder match, as a new commit, unless there's other work in it. Says which it was. */
  protected async folderTo(repo: Repo, to: Live): Promise<string> {
    const keep = (why: string) => `I left the folder alone because ${why}, so the next Ship puts the newer code online again.`;
    if (!to.commit || !(await git(repo.path, ["cat-file", "-e", `${to.commit}^{commit}`]).then(() => true, () => false))) return keep("I don't know which code that version was");
    if ((await git(repo.path, ["status", "--porcelain"])).trim()) return keep("it has changes that aren't committed");
    const before = (await git(repo.path, ["rev-parse", "HEAD"])).trim();
    const changed = await goTo(repo.path, before, to.commit);
    if (changed.length) {
      await commitAll(repo, "Go back to an earlier version");
      const after = (await git(repo.path, ["rev-parse", "HEAD"])).trim();
      runs.update(this.id, { snapshot: this.run.snapshot ?? before, after, changed });
      if (await remoteOf(repo.path)) await push(repo).catch((e) => this.notice(`GitHub doesn't have this yet: ${redact((e as Error).message)}`, "warn"));
    }
    repos.update(repo.id, { shipped: (await git(repo.path, ["rev-parse", "HEAD"])).trim() });
    return "The folder matches it, and the newer code is still in its history.";
  }

  /** Scans, uploads and, with auto-debug on, has a failure looked into and tries again. */
  protected async deliver(repo: Repo, host: string, github: string | null, send: (files: string[]) => Promise<Sent>, page: boolean) {
    // Only a fix can be worse than what it fixes: new faults in work the person asked for are theirs to judge.
    const keys = () => (repos.get(repo.id)!.tried?.faults ?? []).map((f) => f.key);
    let had = this.mended ? new Set([...(this.req.outage?.faults ?? []).map((f) => f.key), ...keys()]) : null;
    for (;;) {
      this.stage("deploy");
      const files = await tracked(repo);
      assertNoLeaks(repo, files);
      await this.visitorsPay(repo);
      this.sent = true;
      const result = await send(files);
      this.down = Boolean(result.problem);
      const mayMend = (this.req.debug ?? settings.get("autoDebug", true)) && this.mended < 2;
      if (result.ok) {
        const commit = (await git(repo.path, ["rev-parse", "HEAD"])).trim();
        repos.update(repo.id, { shipped: commit });
        runs.update(this.id, { commit });
        const faults = page ? await this.tryIt(repos.get(repo.id)!) : [];
        const seen = repos.get(repo.id)!;
        this.worse = Boolean(had && this.good && keys().some((k) => !had!.has(k)));
        had ??= new Set(keys());
        if (result.live) {
          const live = { ...result.live, commit: seen.shipped!, at: Date.now(), faults: !page || seen.tried?.blind ? undefined : keys().length };
          remember(repo.id, live);
          if (!this.worse) [this.good, this.goodIsOurs] = [live, true];
        }
        if (!faults.length) return;
        this.notice(`It's online, but something in it doesn't work. ${inShort(faults)}`, "warn");
        if (!mayMend) return;
        // It is online and mostly working, so not managing to fix this isn't a failed deploy.
        try {
          await this.mend(repo, host, inShort(faults), await this.clues(repo, faults));
        } catch (e) {
          this.signal.throwIfAborted();
          return this.notice(`I couldn't fix it: ${redact((e as Error).message)}`, "warn");
        }
        continue;
      }
      // It never worked, so it can't be said to have gone down later.
      if (result.problem) repos.update(repo.id, { up: false, downAt: null });
      const problem = result.problem ?? `${host} couldn't build or start it:\n${redact(result.log).slice(-1500)}`;
      if (!mayMend) throw new Error(problem);
      await this.mend(repo, host, problem, await this.clues(repo, [], result.log));
    }
  }

  /** Goes through the live app as a visitor would. Gives back what's broken that nobody has worked on yet. */
  protected async tryIt(repo: Repo, quiet = false): Promise<Fault[]> {
    if (!repo.liveUrl) return [];
    this.stage("live", "Trying it out in a browser");
    const faults = await tryOut(repo.liveUrl, this.signal).catch((e) => (this.signal.throwIfAborted(), console.warn(`Trying ${repo.name} failed:`, (e as Error).message), null));
    // After a fix, the same fault again means the fix didn't work, so it's looked at once more.
    const news = noteFaults(repo, faults, this.mended > 0 || this.req.debug);
    return quiet ? [] : news;
  }

  /** "Deployed" means a stranger's phone can open it, so test exactly that. */
  protected async confirmLive(repo: Repo, url: string, github: string | null, patience = 180_000): Promise<string | null> {
    this.stage("live", url);
    let last = "";
    for (const until = Date.now() + (endpoints.liveScheme === "http" ? 1500 : patience); Date.now() < until; ) {
      this.signal.throwIfAborted();
      try {
        await asVisitor(repo, url);
        repos.update(repo.id, { liveUrl: url });
        runs.update(this.id, { url });
        if (github && repo.origin === "created") await gh(["repo", "edit", github, "--homepage", url]).catch(() => {});
        this.notice(`Live at ${url}`);
        return null;
      } catch (e) {
        last = /timeout/i.test((e as Error).name) ? "it never answers" : (e as Error).message === "fetch failed" ? "nothing answers there" : (e as Error).message;
        await sleep(endpoints.liveScheme === "http" ? 300 : 3000, this.signal);
      }
    }
    repos.update(repo.id, { liveUrl: url });
    return `It deployed to ${url}, but ${last}.`;
  }
}
