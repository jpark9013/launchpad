import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** An MCP server that wants a sign-in in the browser, with tokens that run out and a refresh token that works once. */
export async function fakePlugin(tools: object[]) {
  const seen = { registered: [] as Record<string, unknown>[], refreshed: 0, called: [] as string[] };
  let now = { access: "", refresh: "", challenge: "" };
  const give = (n: number) => ({ access_token: (now.access = `plugin-access-token-${n}`), refresh_token: (now.refresh = `plugin-refresh-token-${n}`), token_type: "Bearer", expires_in: 3600 });
  const server = createServer(async (q, s) => {
    let sent = "";
    for await (const c of q) sent += c;
    const url = new URL(q.url!, base);
    const json = (status: number, body: object, headers = {}) => void s.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp") return json(200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ["read"] });
    if (url.pathname === "/.well-known/oauth-authorization-server") return json(200, { issuer: base, authorization_endpoint: `${base}/agree`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] });
    if (url.pathname === "/register") {
      const client = JSON.parse(sent);
      seen.registered.push(client);
      return json(201, { ...client, client_id: "client-1" });
    }
    if (url.pathname === "/token") {
      const p = new URLSearchParams(sent);
      if (p.get("grant_type") === "refresh_token") return p.get("refresh_token") === now.refresh ? json(200, give(++seen.refreshed + 1)) : json(400, { error: "invalid_grant" });
      const fits = p.get("code") === "yes" && createHash("sha256").update(p.get("code_verifier") ?? "").digest("base64url") === now.challenge;
      return fits ? json(200, give(1)) : json(400, { error: "invalid_grant" });
    }
    if (q.headers.authorization !== `Bearer ${now.access}` || !now.access) return json(401, { error: "invalid_token" }, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
    if (q.method !== "POST") return void s.writeHead(405).end();
    const m = JSON.parse(sent);
    if (m.id === undefined) return void s.writeHead(202).end();
    if (m.method === "tools/call") seen.called.push(m.params.name);
    json(200, { jsonrpc: "2.0", id: m.id, result: m.method === "initialize" ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } : m.method === "tools/list" ? { tools } : { content: [{ type: "text", text: `Did ${m.params?.name} with ${now.access}` }] } });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `${base}/mcp`, seen,
    /** What the browser does once the person has agreed, or refused. */
    agree: (page: string, answer = "code=yes", state?: string) => {
      const p = new URL(page).searchParams;
      now.challenge = p.get("code_challenge")!;
      return fetch(`${p.get("redirect_uri")!.replace("localhost", "127.0.0.1")}?${answer}&state=${state ?? p.get("state")}`);
    },
    /** The token stops working. With `all`, so does the one that gets a new one. */
    expire: (all = false) => void (now = { ...now, access: "", refresh: all ? "" : now.refresh }),
    close: () => void (server.closeAllConnections(), server.close()),
  };
}
