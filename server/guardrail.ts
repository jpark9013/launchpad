import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * The AI rule: an app may only use AI on the account of whoever is using the app. If it ran on
 * the owner's, strangers could spend the owner's money. So nothing goes online while its code can
 * reach an AI account of the owner's, and such keys can't be saved for an app at all. The one
 * exception is freeai.ts: a few free uses, on a key OpenRouter stops at a fixed amount.
 *
 * It holds the other way round too: the owner may not reach a visitor's account. In the web apps
 * made here, the visitor's key is only ever touched by the files below, which Launchpad restores.
 */
export const AI_FILES = ["lib/ai.ts", "lib/ai-key.ts", "lib/ai-chatgpt.ts", "app/api/ai/[action]/route.ts"];
export const AI_BUTTON = "components/ai-connect.tsx";
const MAKER = "ANTHROPIC|CLAUDE|OPENAI|OPEN_AI|GEMINI|GOOGLE_AI|GOOGLE_GENAI|GOOGLE_GENERATIVE_AI|VERTEX|VERTEX_AI|OPENROUTER|OPEN_ROUTER|AI_GATEWAY|MISTRAL|GROQ|COHERE|PERPLEXITY|PPLX|DEEPSEEK|XAI|GROK|TOGETHER|TOGETHERAI|TOGETHER_AI|FIREWORKS|FIREWORKS_AI|REPLICATE|HUGGINGFACE|HUGGING_FACE|HUGGINGFACEHUB|HF|CEREBRAS|ELEVENLABS|STABILITY|FAL|LLM|AI";
const NAME = `(?:[A-Z0-9]+_)*(?:${MAKER})(?:_[A-Z0-9]+)*_(?:KEY|APIKEY|TOKEN|SECRET|CREDENTIALS)`;
const IS_NAME = new RegExp(`^${NAME}$`);
/** Shapes of AI keys, so calling one MY_KEY doesn't get it past. */
const IS_VALUE = /^(?:sk-(?:ant|proj|svcacct|admin|or)-|sk-[A-Za-z0-9]{40,}$|gsk_|hf_|xai-|pplx-|r8_|csk-|vck_)/;

/** Launchpad's own setting for the sign-in cookie. It opens no account. */
const OURS = new Set(["AI_COOKIE_SECRET"]);
export const isAiKey = (name: string, value = "") => (IS_NAME.test(name) && !OURS.has(name)) || IS_VALUE.test(value.trim());

const CODE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|cs|php|vue|svelte|astro|ex|exs)$|(?:^|\/)Dockerfile$|\.(?:toml|ya?ml)$/;
const APART = /(?:^|\/)(?:node_modules|vendor|tests?|__tests__|docs?|\.github)\/|\.(?:test|spec)\./;

/** A template's own files and tests aren't evidence that a feature uses AI. */
export function aiParts(root: string, files: string[]) {
  let ai = false, button = false, login = false;
  for (const file of files) {
    if (!/\.[cm]?[jt]sx?$/.test(file) || APART.test(file) || AI_FILES.includes(file) || file === AI_BUTTON || file === "scripts/check.mjs") continue;
    const full = path.join(root, file);
    if (!lstatSync(full, { throwIfNoEntry: false })?.isFile()) continue;
    const text = readFileSync(full, "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    for (const [statement, names, spec] of text.matchAll(/(?:\b(?:import|export)\s*(?:\{([^}]*)\}|\*(?:\s+as\s+\w+)?)\s*from\s*|\b(?:import|require)\s*\(\s*)["']([@.][^"'\n]*)["']/g)) {
      const target = (spec.startsWith("@/") ? spec.slice(2) : path.posix.join(path.posix.dirname(file), spec)).replace(/\.[cm]?[jt]sx?$/, "");
      if (target === "lib/ai") {
        // An old import beside aiAccess() alone shouldn't keep a sign-in alive.
        const used = names === undefined || names.split(",").some((part) => {
          const [name, alias = name] = part.trim().split(/\s+as\s+/);
          if (name !== "ai" && name !== "aiText") return false;
          return statement.startsWith("export") || text.replace(statement, "").split(/[^\w$]+/).includes(alias);
        });
        if (used) ai = true;
        else login = true;
      }
      if (target === "components/ai-connect") button = true;
    }
  }
  return { ai, button, loginOnly: !ai && (login || button) };
}

const RULES: [string, RegExp][] = [
  // Clients made without a key look for the owner's in the environment.
  ["an AI client that uses the server's own key", /\b(?:new\s+)?(?:Async)?(?:OpenAI|Anthropic|GoogleGenAI|GoogleGenerativeAI|Mistral|Groq|CohereClient)\(\s*(?:\{\s*\}\s*)?\)|\bgenai\.Client\(\s*\)/],
  ["an AI provider that uses the server's own key", /import\s*\{[^}]*(?<!\w)(?:openai|anthropic|google|vertex|mistral|groq|xai|cohere|deepseek|perplexity|gateway)(?!\w)[^}]*\}\s*from\s*["'](?:@ai-sdk\/[\w-]+|ai)["']/],
  // The AI SDK sends a plain model name to Vercel's AI Gateway, billed to the project's owner without any key.
  ["Vercel's AI Gateway, which bills the project's owner", /\bmodel:\s*["'`](?:openai|anthropic|google|xai|mistral|meta|deepseek|groq|perplexity|amazon|cohere)\/[\w.:-]+["'`]/],
];

/** In the web apps made here, all AI goes through lib/ai.ts, so nothing else has a reason to do any of these. */
const VISITORS: [string, RegExp][] = [
  ["the visitor's AI key", /\b(?:AI_COOKIE_SECRET|CHATGPT_CLIENT_SECRET)\b|["'`][^"'`\n]*\b(?:ai-key|ai-chatgpt)(?:\.[cm]?[jt]s)?["'`]/],
  ["an AI service called without lib/ai.ts", /\b(?:openrouter\.ai\/api|api\.(?:openai|anthropic|mistral|groq|deepseek|x)\.(?:com|ai)|generativelanguage\.googleapis\.com|ai-gateway\.vercel\.sh)\b/],
  ["an AI library used instead of lib/ai.ts", /(?:from|import|require)\s*\(?\s*["'](?:ai|openai|@ai-sdk\/[\w-]+|@anthropic-ai\/[\w-]+|@google\/gen(?:ai|erative-ai)|@openrouter\/[\w-]+)["']/],
];

export interface AiUse { file: string; line: number; what: string }

export function ownerAi(root: string, files: string[], ours = false): AiUse[] {
  const found: AiUse[] = [];
  for (const file of files) {
    if (!CODE.test(file) || APART.test(file) || (ours && AI_FILES.includes(file))) continue;
    const s = lstatSync(path.join(root, file), { throwIfNoEntry: false });
    if (!s?.isFile() || s.size > 2_000_000) continue;
    const text = readFileSync(path.join(root, file), "utf8");
    const add = (index: number, what: string) => found.push({ file, line: text.slice(0, index).split("\n").length, what });
    for (const m of text.matchAll(new RegExp(`(?<![A-Za-z0-9_])${NAME}(?![A-Za-z0-9_])`, "g"))) if (!OURS.has(m[0])) add(m.index, m[0]);
    for (const [what, re] of ours ? [...RULES, ...VISITORS] : RULES) {
      // A plain model name means the gateway only in code that uses the AI SDK.
      if (what.startsWith("Vercel") && !/from\s*["']ai["']/.test(text)) continue;
      const m = re.exec(text);
      if (m) add(m.index, what);
    }
  }
  return found;
}

const list = (uses: AiUse[]) => uses.slice(0, 5).map((u) => `${u.file}:${u.line} (${u.what})`).join(", ");
export const WHY = "Anyone who opens the app could spend your money. People have to sign in with their own AI account instead.";
export const refusal = (uses: AiUse[]) => `I didn't put this online, because it breaks the AI rule: ${list(uses)}. Apps may not use your AI account, or get at a visitor's beyond answering what they ask. ${WHY} Ask for that in the box on its page and I'll change it.`;

/** How people bring their own AI account, wherever the web template's ready-made version isn't there. */
export const SIGN_IN = `Only if the app actually uses AI, offer two choices and no others, with nothing to copy: ChatGPT, which uses the plan a person already has, and OpenRouter, where one approval gives them Claude, OpenAI and Gemini models. Use ChatGPT for someone signed in with both. Don't ask people to find and paste an API key. Leave a sign-in the app already has as it is, unless the request is about it.
ChatGPT: OpenAI has to approve each public website first, so show that choice only when CHATGPT_CLIENT_ID is set, and follow https://developers.openai.com/siwc for it. Never use ChatGPT's internal addresses or another app's client ID.
OpenRouter: keep a fresh random code_verifier and state on the server or in an encrypted HttpOnly cookie, and send the person to https://openrouter.ai/auth with callback_url (https, or http://localhost), code_challenge (base64url SHA-256 of the verifier), code_challenge_method=S256, state, key_label (the app's name), limit=5 and expiration=30-days. On the callback, check state, then from the server POST {code, code_verifier, code_challenge_method: "S256"} as JSON to https://openrouter.ai/api/v1/auth/keys, which answers {key}. Keep the key only in an encrypted HttpOnly cookie that page scripts can't read, never in browser storage, a database, a URL or a log. Call https://openrouter.ai/api/v1/chat/completions from the server with it, and say on the page whose account pays.`;

/** What a model is told when its work breaks the rule. */
export const repair = (uses: AiUse[], web: boolean) => `This breaks the AI rule: ${list(uses)}.
The app may never use AI on its owner's account, whatever the request says. Remove every AI key, setting and client that belongs to the owner.
It may not reach a visitor's account either, beyond answering what they ask: never read, log, store or ask for their key.
${web ? "Use ai() or aiText() from lib/ai.ts, which run on the visitor's own account or on free uses the owner has switched on, from a server action or a route handler that the page fetches, and show <AiConnect />, which offers both sign-ins." : `Have each person sign in with their own AI account, or leave the AI part out and say so. ${SIGN_IN}`}`;
