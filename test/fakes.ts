import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import signIn from "../templates/endpoint/api/[step].mjs";
import mail from "../templates/endpoint/api/mail.mjs";

/** Stand-ins for every outside service, recording what they were sent. */
export interface Turn {
  text?: string;
  calls?: { name: string; input: unknown }[];
  error?: number;
}
export type Script = (turn: { provider: string; model: string; body: any; n: number }) => Turn | Promise<Turn>;

export async function fakes(script: Script, plan: () => object) {
  const seen = { stores: [] as any[], requests: [] as { path: string; method: string; body: any }[], uploads: new Map<string, string>(), env: {} as Record<string, string>, fly: { apps: ["taken"], secrets: {} as Record<string, string | null>, state: "started", events: [] as object[], image: () => undefined as string | undefined, auth: new Set<string>() }, gone: [] as string[], power: [] as string[], limits: {} as Record<string, string>, siteHeaders: { "content-type": "text/html" } as Record<string, string>, site: {} as Record<string, [number, string]>, envTargets: [] as any[], deploys: [] as any[], online: "", named: true, promoted: [] as string[], models: [] as string[], openrouter: { limit: 5 as number | null, left: 5 } };
  let n = 0;
  let failBuilds = 0;
  const read = async (q: IncomingMessage) => {
    const parts: Buffer[] = [];
    for await (const c of q) parts.push(c as Buffer);
    return Buffer.concat(parts);
  };
  const server = createServer(async (q, s) => {
    const url = new URL(q.url!, "http://x");
    const raw = await read(q);
    let body: any = {};
    try { body = JSON.parse(raw.toString()); } catch { /* file upload */ }
    seen.requests.push({ path: url.pathname, method: q.method!, body });
    for (const [k, v] of Object.entries(seen.limits)) s.setHeader(k, v);
    const json = (v: unknown, code = 200) => (s.writeHead(code, { "content-type": "application/json" }), s.end(JSON.stringify(v)));
    const sse = (events: [string | null, unknown][]) => {
      s.writeHead(200, { "content-type": "text/event-stream" });
      for (const [name, data] of events) s.write(`${name ? `event: ${name}\n` : ""}data: ${JSON.stringify(data)}\n\n`);
      s.end();
    };
    const p = url.pathname;
    const next = (provider: string, model: string) => (seen.models.push(`${provider}:${model}`), script({ provider, model, body, n: n++ }));

    if (p === "/anthropic/v1/models") return json({ data: [], has_more: false });
    if (p === "/anthropic/v1/messages") {
      if (body.output_config?.format) return json({ id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(plan()) }], stop_reason: "end_turn", usage: { input_tokens: 500, output_tokens: 300 } });
      const t = await next("claude", body.model);
      if (t.error) return json({ type: "error", error: { type: "authentication_error", message: "bad key" } }, t.error);
      const blocks: any[] = [...(t.text ? [{ type: "text", text: t.text }] : []), ...(t.calls ?? []).map((c, i) => ({ type: "tool_use", id: `toolu_${n}_${i}`, name: c.name, input: c.input }))];
      const ev: [string, unknown][] = [["message_start", { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0 } } }]];
      blocks.forEach((b, index) => {
        ev.push(["content_block_start", { type: "content_block_start", index, content_block: b.type === "text" ? { type: "text", text: "" } : { ...b, input: {} } }]);
        ev.push(["content_block_delta", { type: "content_block_delta", index, delta: b.type === "text" ? { type: "text_delta", text: b.text } : { type: "input_json_delta", partial_json: JSON.stringify(b.input) } }]);
        ev.push(["content_block_stop", { type: "content_block_stop", index }]);
      });
      ev.push(["message_delta", { type: "message_delta", delta: { stop_reason: t.calls?.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 200 } }], ["message_stop", { type: "message_stop" }]);
      return sse(ev);
    }
    if (p === "/openai/models") return json({ object: "list", data: [] });
    if (p === "/openai/responses") {
      const t = body.stream ? await next("openai", body.model) : { text: JSON.stringify(plan()) };
      if ("error" in t && t.error) return json({ error: { type: "insufficient_quota", code: "insufficient_quota", message: "You exceeded your current quota" } }, 400);
      const output = [
        { type: "reasoning", id: `rs_${n}`, summary: [], encrypted_content: "opaque" },
        ...(t.text ? [{ type: "message", id: `msg_${n}`, role: "assistant", status: "completed", content: [{ type: "output_text", text: t.text, annotations: [] }] }] : []),
        ...(t.calls ?? []).map((c, i) => ({ type: "function_call", id: `fc_${n}_${i}`, call_id: `call_${n}_${i}`, name: c.name, arguments: JSON.stringify(c.input), status: "completed" })),
      ];
      const response = { id: "r", object: "response", status: "completed", output, output_text: t.text ?? "", usage: { input_tokens: 5000, input_tokens_details: { cached_tokens: 4000 }, output_tokens: 200 } };
      if (!body.stream) return json(response);
      return sse([...(t.text ? [["response.output_text.delta", { type: "response.output_text.delta", delta: t.text }] as [string, unknown]] : []), ["response.completed", { type: "response.completed", response }]]);
    }
    if (/^\/gemini\/v1(beta)?\/models$/.test(p)) return json({ models: [] });
    if (/^\/gemini\/v1(beta)?\/models\/.*:streamGenerateContent$/.test(p)) {
      const t = await next("gemini", p.split("/").at(-1)!.split(":")[0]);
      // With 429 Google's library would keep trying for a while first.
      if (t.error) return json({ error: { code: t.error, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" } }, 400);
      const parts = [...(t.text ? [{ text: t.text }] : []), ...(t.calls ?? []).map((c) => ({ functionCall: { name: c.name, args: c.input }, thoughtSignature: "c2ln" }))];
      return sse([[null, { candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 5000, cachedContentTokenCount: 4000, candidatesTokenCount: 200 } }]]);
    }
    if (/:generateContent$/.test(p)) return json({ candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify(plan()) }] }, finishReason: "STOP" }] });

    if (p === "/openrouter/api/v1/auth/keys") return body.code === "good" ? json({ key: "sk-or-v1-madeforthisapp0123456789" }) : json({ error: { message: "Invalid code" } }, 403);
    if (p === "/openrouter/api/v1/key") return json({ data: { limit: seen.openrouter.limit, limit_remaining: seen.openrouter.left, limit_reset: null } });
    if (p === "/neon/users/me/organizations") return json({ organizations: [{ id: "org-1", name: "me" }] });
    if (p === "/neon/users/me") return json({ email: "tester" });
    if (p === "/neon/projects" && q.method === "GET") return json({ projects: [{ id: "neon-1", name: "shop" }] });
    if (p === "/neon/projects/neon-1" && q.method === "GET") return json({ project: { compute_time_seconds: 180_000, data_transfer_bytes: 1e9, branch_logical_size_limit_bytes: 1e9, consumption_period_end: "2027-01-01T00:00:00Z", owner: { subscription_type: "free_v3" } } });
    if (p === "/neon/projects/neon-1/branches") return json({ branches: [{ logical_size: 9e8 }] });
    if (p === "/neon/projects") return json({ project: { id: "neon-1" }, connection_uris: [{ connection_uri: `postgresql://owner:${"npg_generatedpassword"}@ep-x.neon.tech/neondb`, connection_parameters: { host: "ep-x.neon.tech", pooler_host: "ep-x-pooler.neon.tech" } }] }, 201);
    if (p === "/neon/projects/neon-1/endpoints") return json({ endpoints: [{ id: "ep-x" }] });
    if (p === "/neon/projects/neon-1/endpoints/ep-x") return seen.power.push(`neon ${body.endpoint.disabled ? "off" : "on"}`), json({});
    if (p === "/neon/projects/neon-1" && q.method === "DELETE") return seen.gone.push("neon"), json({});
    if (p === "/neon/projects/neon-1/operations") return json({ operations: [{ status: "finished" }] });

    if (p.startsWith("/fly/v1/")) {
      seen.fly.auth.add(q.headers.authorization ?? "");
      const [, , , , app, what, , action] = p.split("/");
      if (!app && q.method === "GET") return json({ total_apps: 0, apps: [] });
      if (!app) return seen.fly.apps.includes(body.name) ? json({ error: "Name has already been taken" }, 422) : (seen.fly.apps.push(body.name), json({ id: "a", created_at: 1 }, 201));
      if (!seen.fly.apps.includes(app)) return json({ error: "not found" }, 404);
      if (!what && q.method === "DELETE") return (seen.fly.apps = seen.fly.apps.filter((a) => a !== app)), seen.gone.push(app), s.writeHead(202).end();
      if (what === "secrets") return Object.assign(seen.fly.secrets, body.values), json({ secrets: [] });
      if (action?.endsWith("cordon")) return seen.power.push(`fly ${action}`), json({ ok: true });
      if (action) return (seen.fly.state = action === "stop" ? "stopped" : "started"), json({ ok: true });
      if (what === "machines") return json([{ id: "m1", state: seen.fly.state, events: seen.fly.events, region: "iad", created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z", config: { image: seen.fly.image(), guest: { cpu_kind: "shared", cpus: 1, memory_mb: 256 } } }]);
      return json({ id: "a", name: app });
    }
    if (p === "/vercel/v2/user") return json({ user: { username: "tester", defaultTeamId: "team_1" } });
    if (p === "/vercel/v9/projects") return json({ projects: [] });
    if (p === "/vercel/v11/projects") return body.name === "taken" ? json({ error: { code: "conflict", message: "exists" } }, 409) : json({ id: "prj_1", name: body.name });
    if (/^\/vercel\/v1\/projects\/prj_1\/(un)?pause$/.test(p)) return seen.power.push(`vercel ${p.split("/").at(-1)}`), json({});
    if (p === "/vercel/v9/projects/prj_1" && q.method === "DELETE") return seen.gone.push("vercel"), s.writeHead(204).end();
    if (p === "/vercel/v9/projects/prj_1") return json({ id: "prj_1", name: "app", lastAliasRequest: seen.promoted.length ? { jobStatus: "succeeded", toDeploymentId: seen.promoted.at(-1) } : null });
    if (/^\/vercel\/v10\/projects\/prj_1\/promote\//.test(p)) return seen.promoted.push((seen.online = p.split("/").at(-1)!)), json({}, 201);
    if (p.startsWith("/vercel/v13/deployments/127.0.0.1")) return seen.online ? json({ id: seen.online, readyState: "READY", createdAt: 1, meta: seen.deploys[Number(seen.online.slice(4)) - 1]?.meta }) : json({ error: { message: "not found" } }, 404);
    if (p === "/vercel/v9/projects/prj_1/domains") return json({ domains: seen.named ? [{ name: `127.0.0.1:${(server.address() as any).port}`, verified: true }] : [] });
    if (p === "/vercel/v10/projects/prj_1/env") {
      if (q.method === "GET") return json({ envs: Object.keys(seen.env).map((key) => ({ id: key, key, target: ["production"] })) });
      seen.envTargets.push(...body.map((e: any) => [e.key, e.type, e.target]));
      for (const e of body) seen.env[e.key] = e.value;
      return json({ created: [], failed: [] }, 201);
    }
    if (p.startsWith("/vercel/v9/projects/prj_1/env/") && q.method === "DELETE") return delete seen.env[p.split("/").at(-1)!], json({});
    if (p === "/vercel/storage/stores/blob") return seen.stores.push(body), json({ store: { id: `store_${seen.stores.length}` } });
    if (p.startsWith("/vercel/storage/stores/blob/") && q.method === "DELETE") return seen.gone.push(p.split("/").at(-1)!), json({ id: "x" });
    if (p === "/vercel/v2/files") {
      if (createHash("sha1").update(raw).digest("hex") !== q.headers["x-vercel-digest"]) return json({ error: { message: "bad digest" } }, 400);
      seen.uploads.set(q.headers["x-vercel-digest"] as string, raw.toString("latin1"));
      return json({ urls: [] });
    }
    if (p === "/vercel/v13/deployments") return (seen.named = true), seen.deploys.push(body), json({ id: `dpl_${seen.deploys.length}`, url: "x.vercel.app", readyState: "QUEUED" });
    if (/^\/vercel\/v13\/deployments\/dpl_/.test(p)) return failBuilds > 0 ? (failBuilds--, json({ readyState: "ERROR", errorMessage: "Build failed: module not found" })) : ((seen.online = p.split("/").at(-1)!), json({ readyState: "READY", alias: [] }));
    if (/events$/.test(p)) return json([{ created: 1, type: "stdout", text: "Installing…" }]);
    if (p === "/vercel/v6/deployments") return json({ deployments: seen.deploys.map((_, i) => ({ uid: `dpl_${i + 1}`, url: "x.vercel.app", readyState: "READY", target: "production", created: Date.now() })) });
    if (p === "/google/token") return json({ error: new URLSearchParams(raw.toString()).get("client_secret") === "right-secret" ? "invalid_grant" : "invalid_client" }, 400);
    if (p === "/discord/oauth2/token") return new URLSearchParams(raw.toString()).get("client_secret") === "right-secret" ? json({ access_token: "a" }) : json({ error: "invalid_client" }, 401);
    // The endpoint itself, with what Launchpad set for it on Vercel.
    if (p === "/api/authorize" || p === "/api/mail") {
      for (const name of ["GOOGLE_CLIENT_ID", "DISCORD_CLIENT_ID", "MAIL_USER", "MAIL_PASS", "SIGN_IN_KEY", "SIGN_IN_URL"]) if (seen.env[name]) process.env[name] = seen.env[name]; else delete process.env[name];
      const r: Response = await (p === "/api/mail" ? mail : signIn).fetch(new Request(`http://127.0.0.1${q.url}`, { method: q.method, headers: q.headers as Record<string, string>, ...(raw.length && { body: new Uint8Array(raw) }) }));
      return s.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
    }
    // The "live site"
    if (seen.site[p]) return s.writeHead(seen.site[p][0], seen.site[p][1].startsWith("<") ? seen.siteHeaders : { "content-type": "application/json" }).end(seen.site[p][1]);
    if (p === "/" || p === "/health") return s.writeHead(200, seen.siteHeaders).end("ok");
    if (p === "/api/auth/sign-in/email") return json({ message: "Invalid email or password" }, 401);
    json({ error: { message: `unhandled ${q.method} ${p}` } }, 404);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { seen, port: (server.address() as { port: number }).port, close: () => server.close(), failNextBuilds: (k: number) => (failBuilds = k) };
}
export type { ServerResponse };
