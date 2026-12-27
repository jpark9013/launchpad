import type { Repo } from "./types.ts";

interface Practice {
  id: string;
  title: string;
  /** Matches the request text or the app's template. */
  match: RegExp;
  template?: Repo["template"];
  guidance: string;
}

/** Local cache of topic-specific best practices, attached only when a request calls for them. */
const PRACTICES: Practice[] = [
  {
    id: "game-3d",
    title: "3D games and simulations",
    match: /\b(3d|three\.?js|webgl|fps|shooter|first[- ]person|third[- ]person|flight|racing|physics\s+sim|rapier)\b/i,
    guidance: `- Use \`three\` (with \`@types/three\`) and \`@dimforge/rapier3d-compat\` for physics; load them in a client component inside an effect after \`await RAPIER.init()\`.
- Step physics at a fixed timestep (use the common library's \`game-loop\` piece) and interpolate rendering between steps.
- Target 60 fps on a phone: share geometries and materials, use \`InstancedMesh\` for repeated objects, cap device pixel ratio, and lower detail when frames slow down.
- Ground every object with collision shapes that match its visuals, clamp camera/entity bounds, and avoid clipping or floating geometry.
- Dispose geometries, materials, textures, renderer, listeners, loop and physics world on unmount; pause in hidden tabs.`,
  },
  {
    id: "game-2d",
    title: "2D and isometric games",
    match: /\b(2d|2\.5d|isometric|phaser|platformer|arcade|roguelike|tower defense|tilemap|sprite|side[- ]scroll)\b/i,
    guidance: `- Use \`phaser\` for real-time 2D/isometric games (plain React is enough for board, card or word games); load it client-side inside an effect and call \`game.destroy(true)\` on unmount.
- Keep physics/collisions on a fixed step, sort isometric entities by depth, and pool frequently spawned projectiles/particles instead of allocating every frame.
- Support both touch/pointer and keyboard controls with readable mobile sizing, audio unlocked on first user gesture, and pause when the tab is hidden.`,
  },
  {
    id: "auth-security",
    title: "Accounts, auth and security",
    match: /\b(auth|login|log in|sign[- ]?in|sign[- ]?up|password|account|session|oauth|google|permission|role|admin|invite|secret|token|security|csrf|xss|sql)\b/i,
    template: "fullstack",
    guidance: `- Verify authentication and authorization on every server route and server action before reading or changing data; never trust client-sent user IDs or roles.
- Use established auth/crypto libraries (\`better-auth\`, \`crypto.timingSafeEqual\`, parameterized ORM queries) instead of hand-rolling password hashing, sessions, tokens or SQL strings.
- Keep secrets server-only (never \`NEXT_PUBLIC_\`, logs, URLs or error responses), rate-limit auth endpoints, validate all inputs server-side, and check \`npm audit --omit=dev\` after adding packages.`,
  },
  {
    id: "realtime",
    title: "Real-time and networking",
    match: /\b(multiplayer|real[- ]?time|websocket|sse|stream|sync|presence|chat|live update|polling)\b/i,
    guidance: `- Validate every incoming message server-side and keep authoritative state on the server.
- Set timeouts on outbound calls, reconnect with exponential backoff and jitter, and close sockets/streams/timers on unmount or disconnect.
- Bound message queues, buffers and caches so slow clients cannot exhaust memory; avoid needless polling when idle or in hidden tabs.`,
  },
  {
    id: "service",
    title: "Always-on services, bots and scrapers",
    match: /\b(bot|scraper|crawler|cron|schedule|worker|daemon|webhook|queue|monitor|always[- ]on)\b/i,
    template: "service",
    guidance: `- Expect network errors, rate limits and restarts at any time: set request timeouts, honor backoff/Retry-After, and persist progress so jobs resume cleanly and avoid duplicates.
- Handle SIGTERM/SIGINT gracefully, close resources and bound in-memory state so memory stays flat over days.
- Never fabricate data when an upstream source fails; log the safe reason and retry or surface the error.`,
  },
  {
    id: "data-ui",
    title: "Data, dashboards, charts and forms",
    match: /\b(dashboard|chart|graph|table|analytics|form|filter|search|crud|list|kanban|calendar|spreadsheet)\b/i,
    guidance: `- Design for 390px mobile first with 44px touch targets, 16px+ inputs, no horizontal page overflow, and accessible labels on controls.
- Provide clear empty, loading and error states with specific next steps; validate inputs on both client and server and paginate or virtualize large lists.
- Use an established charting or form/validation library when the feature warrants it rather than building complex widgets from scratch.`,
  },
  {
    id: "ai-feature",
    title: "AI features",
    match: /\b(ai|llm|gpt|claude|gemini|chatbot|summari[sz]e|generate text|prompt|openrouter|embedding)\b/i,
    guidance: `- Only add AI sign-in when a feature actually calls an AI model; visitors must use their own account via \`@/lib/ai\` and \`<AiConnect />\`.
- Never log, store or expose visitor API keys, never run AI in the background on a visitor's account, and handle \`AiError\` with a clear message.
- Bound input/output size and handle slow or failed responses cleanly.`,
  },
];

/** Returns concise local best-practices guides matching this request, ready to embed in a prompt. */
export function practicesFor(request: string, repo?: Pick<Repo, "template" | "self">): string {
  if (repo?.self) return "";
  const hits = PRACTICES.filter((p) => p.match.test(request) || (repo?.template && p.template === repo.template));
  if (!hits.length) return "";
  return hits.map((p) => `### ${p.title}\n${p.guidance}`).join("\n\n");
}
