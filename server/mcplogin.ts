import type { OAuthClientProvider, OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { AuthorizationServerMetadata, OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { type Callback, callback } from "./callback.ts";
import { WEB } from "./config.ts";
import { openWith } from "./platform.ts";
import type { McpLogin } from "./types.ts";
import { vault } from "./vault.ts";

/**
 * Signing in to an MCP server on its own page, as its protocol describes: Launchpad registers under
 * its own name, the browser comes back to this computer, and the tokens stay in the vault, one by
 * one, so each is recognised and blacked out wherever text leaves the server.
 */
const KEPT = ["access token", "refresh token", "client secret"] as const;
const slot = (name: string, what: (typeof KEPT)[number]) => `${name} ${what}`;
const keep = (name: string, what: (typeof KEPT)[number], value?: string) => (value ? vault.set("mcp", slot(name, what), value) : vault.delete("mcp", slot(name, what)));
export const forgetLogin = (name: string) => KEPT.forEach((k) => keep(name, k));

const keepTokens = (name: string, t: OAuthTokens) => {
  keep(name, "access token", t.access_token);
  keep(name, "refresh token", t.refresh_token);
  return t.expires_in ? Date.now() + t.expires_in * 1000 : null;
};
const quick: typeof fetch = (url, init) => fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) });

/* ---------- Signing in ---------- */

const asking = new Map<string, Callback & { page: string }>();
/** Sign-ins under way, and those that went wrong since. */
export const logins = () => Object.fromEntries([...asking].map(([name, a]) => [name, { page: a.page, error: a.error ?? null }]));
export const stopLogin = (name: string) => (asking.get(name)?.stop(), void asking.delete(name));

/** Opens the server's page. Once the person has agreed there, `found` gets what to remember. Null means that it wants no sign-in after all. */
export async function startLogin(name: string, url: string, found: (login: McpLogin) => Promise<void>): Promise<string | null> {
  if (WEB) throw new Error("Signing in to a plugin only works when Launchpad runs on your own computer, because the page comes back to it.");
  stopLogin(name);
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([import("@modelcontextprotocol/sdk/client/index.js"), import("@modelcontextprotocol/sdk/client/streamableHttp.js")]);
  let client: OAuthClientInformationMixed | undefined;
  let tokens: OAuthTokens | undefined;
  let at: OAuthDiscoveryState | undefined;
  let verifier = "";
  let page: URL | undefined;
  const back = await callback({
    from: name,
    take: async (answer) => {
      const code = answer.get("code");
      if (!code) throw new Error(answer.get("error") === "access_denied" ? `${name} wasn't allowed. Nothing was connected.` : `${name} didn't finish the sign-in: ${(answer.get("error_description") ?? answer.get("error") ?? "no reason given").slice(0, 200)}`);
      await transport.finishAuth(code);
      if (!tokens || !client || !at) throw new Error(`${name} didn't give Launchpad a sign-in. Try again.`);
      const { client_secret, ...rest } = client as OAuthClientInformationMixed & { client_secret?: string };
      const before = KEPT.map((k) => vault.get("mcp", slot(name, k)) ?? undefined);
      keep(name, "client secret", client_secret);
      const expires = keepTokens(name, tokens);
      try {
        await found({ issuer: String(at.authorizationServerUrl), about: at.authorizationServerMetadata, client: rest, resource: page?.searchParams.get("resource") ?? undefined, expires });
      } catch (e) {
        KEPT.forEach((k, i) => keep(name, k, before[i])); // an earlier sign-in goes on as it was
        throw e;
      }
      if (asking.get(name) === entry) asking.delete(name);
    },
    done: `${name} is connected.`,
  });
  const provider: OAuthClientProvider = {
    redirectUrl: back.url,
    clientMetadata: { client_name: "Launchpad", redirect_uris: [back.url], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
    state: () => back.state,
    clientInformation: () => client,
    saveClientInformation: (c) => void (client = c),
    tokens: () => tokens,
    saveTokens: (t) => void (tokens = t),
    redirectToAuthorization: (to) => void (page = to),
    saveCodeVerifier: (v) => void (verifier = v),
    codeVerifier: () => verifier,
    discoveryState: () => at,
    saveDiscoveryState: (s) => void (at = s),
  };
  const transport = new StreamableHTTPClientTransport(new URL(url), { authProvider: provider, fetch: quick });
  const asker = new Client({ name: "launchpad", version: "1.0.0" });
  try {
    await asker.connect(transport, { timeout: 30_000 });
  } catch (e) {
    if (!page) {
      back.stop();
      throw new Error(`${name} didn't offer a sign-in that Launchpad can use: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  if (!page) {
    back.stop();
    await asker.close().catch(() => {});
    return null;
  }
  // The address is the server's own word, and it's about to be opened on this computer.
  if (page.protocol !== "https:" && page.hostname !== "localhost" && page.hostname !== "127.0.0.1") {
    back.stop();
    throw new Error(`${name} asked to open an address that isn't a web page, so Launchpad didn't.`);
  }
  const entry = Object.assign(back, { page: page.href });
  asking.set(name, entry);
  if (!process.env.LAUNCHPAD_NO_BROWSER) openWith(page.href);
  return page.href;
}

/* ---------- Using it ---------- */

/** One at a time for each server: many hand out a new refresh token each time and refuse the old one. */
const renewing = new Map<string, Promise<string>>();
async function renew(name: string, login: McpLogin, save: (l: McpLogin) => void): Promise<string> {
  const refreshToken = vault.get("mcp", slot(name, "refresh token"));
  const over = () => (save({ ...login, over: true }), new Error(`${name} has signed Launchpad out. Sign in again in Settings, under Marketplace.`));
  if (!refreshToken) throw over();
  const { refreshAuthorization } = await import("@modelcontextprotocol/sdk/client/auth.js");
  const { OAuthError, ServerError, TemporarilyUnavailableError, TooManyRequestsError } = await import("@modelcontextprotocol/sdk/server/auth/errors.js");
  try {
    const t = await refreshAuthorization(login.issuer, {
      metadata: login.about as AuthorizationServerMetadata | undefined, refreshToken, resource: login.resource, fetchFn: quick,
      clientInformation: { ...login.client, client_secret: vault.get("mcp", slot(name, "client secret")) ?? undefined } as OAuthClientInformationMixed,
    });
    save({ ...login, expires: keepTokens(name, t), over: undefined });
    return t.access_token;
  } catch (e) {
    // Being offline, or an error at their end, is no reason to ask the person for anything.
    if (e instanceof OAuthError && !(e instanceof ServerError || e instanceof TemporarilyUnavailableError || e instanceof TooManyRequestsError)) throw over();
    throw e;
  }
}

/** Adds the sign-in to each request, renewing it when it's about to run out or has been refused. */
export function signedFetch(name: string, login: () => McpLogin, save: (l: McpLogin) => void): typeof fetch {
  const token = async (refused?: string) => {
    const now = vault.get("mcp", slot(name, "access token"));
    const { expires } = login();
    if (now && now !== refused && (!expires || expires > Date.now() + 60_000)) return now;
    const going = renewing.get(name) ?? renew(name, login(), save).finally(() => renewing.delete(name));
    renewing.set(name, going);
    return going;
  };
  const send = (url: Parameters<typeof fetch>[0], init: RequestInit | undefined, t: string) => {
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${t}`);
    return fetch(url, { ...init, headers });
  };
  return async (url, init) => {
    const t = await token();
    const r = await send(url, init, t);
    if (r.status !== 401) return r;
    await r.body?.cancel();
    return send(url, init, await token(t));
  };
}
