import type { Effort, Provider } from "./types.ts";

export interface Model {
  id: string;
  label: string;
  provider: Provider;
  /** USD per million tokens. */
  price: { in: number; cached: number; out: number; longOver?: number; longIn?: number; longOut?: number };
  context: number;
  maxOutput: number;
  /** Output tokens per second. My rough estimates; they matter mostly for the Fastest setting. */
  speed: number;
  /**
   * Coding ability by effort, on the scale of the Artificial Analysis Intelligence Index v5.1.
   * Published there (Dec 21, 2026): Opus 5.6 high 61.2 / max 64.8, Fable 5.2 max 61.6,
   * GPT-6.3 Astra max 61.5, Sonnet 5.6 max 59.1, Gemini 4 Neon max 59.1.
   * Every other number is my interpolation. They are starting points: real results on
   * your repos move them (see `learned` in router.ts).
   */
  ability: Partial<Record<Effort, number>>;
}

const openai = (provider: "openai" | "chatgpt"): Model[] => {
  const via = provider === "chatgpt" ? " (ChatGPT plan)" : "";
  return [
    { id: "gpt-6.3-astra", label: `GPT-6.3 Astra${via}`, provider, price: { in: 8, cached: 0.4, out: 40, longOver: 272_000, longIn: 16, longOut: 60 }, context: 1_000_000, maxOutput: 128_000, speed: 60, ability: { low: 54, medium: 57, high: 59.5, max: 61.5 } },
    { id: "gpt-6.2-sol", label: `GPT-6.2 Sol${via}`, provider, price: { in: 2, cached: 0.1, out: 10, longOver: 272_000, longIn: 4, longOut: 15 }, context: 500_000, maxOutput: 128_000, speed: 110, ability: { low: 47, medium: 51, high: 54 } },
    { id: "gpt-6-luna", label: `GPT-6 Luna${via}`, provider, price: { in: 0.1, cached: 0.01, out: 0.5, longOver: 272_000, longIn: 0.2, longOut: 0.75 }, context: 272_000, maxOutput: 64_000, speed: 190, ability: { medium: 38, high: 41 } },
  ];
};

const claude = (provider: "claude" | "claudeplan"): Model[] => {
  const via = provider === "claudeplan" ? " (Claude plan)" : "";
  return [
    { id: "claude-opus-5-6", label: `Claude Opus 5.6${via}`, provider, price: { in: 4, cached: 0.2, out: 20 }, context: 1_000_000, maxOutput: 128_000, speed: 70, ability: { low: 55, medium: 58.5, high: 61.2, max: 64.8 } },
    { id: "claude-sonnet-5-6", label: `Claude Sonnet 5.6${via}`, provider, price: { in: 2, cached: 0.1, out: 10 }, context: 1_000_000, maxOutput: 128_000, speed: 95, ability: { low: 49, medium: 53, high: 56 } },
    { id: "claude-haiku-5-5", label: `Claude Haiku 5.5${via}`, provider, price: { in: 0.1, cached: 0.01, out: 0.5, longOver: 100_000, longIn: 0.5, longOut: 2.5 }, context: 1_000_000, maxOutput: 128_000, speed: 190, ability: { medium: 42, high: 45 } },
  ];
};
const gemini = (provider: "gemini" | "googleplan"): Model[] => {
  const via = provider === "googleplan" ? " (Google plan)" : "";
  return [
    { id: "gemini-4-carbon", label: `Gemini 4 Carbon${via}`, provider, price: { in: 4, cached: 0.2, out: 20 }, context: 1_000_000, maxOutput: 64_000, speed: 70, ability: { medium: 57, high: 60 } },
    { id: "gemini-4-neon", label: `Gemini 4 Neon${via}`, provider, price: { in: 3, cached: 0.15, out: 15 }, context: 1_000_000, maxOutput: 64_000, speed: 120, ability: { low: 50, medium: 55, high: 58 } },
    { id: "gemini-helium", label: `Gemini Helium${via}`, provider, price: { in: 1.5, cached: 0.075, out: 7.5 }, context: 1_000_000, maxOutput: 64_000, speed: 180, ability: { medium: 47, high: 50 } },
  ];
};

export const MODELS: Model[] = [
  ...claude("claude"),
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", provider: "claude", price: { in: 8, cached: 0.2, out: 40 }, context: 1_000_000, maxOutput: 128_000, speed: 45, ability: { high: 60.5 } },
  ...claude("claudeplan"),
  ...openai("openai"),
  ...openai("chatgpt"),
  ...gemini("gemini"),
  ...gemini("googleplan"),
];

const missing = new Map<Provider, string[]>();
/** A plan may not include every model. */
export const setMissing = (p: Provider, ids: string[]) => void missing.set(p, ids);
/** The models these accounts can use. */
export const modelsFor = (providers: Provider[]) => MODELS.filter((m) => providers.includes(m.provider) && !missing.get(m.provider)?.includes(m.id));

export const findModel = (provider: Provider, id: string) => {
  const m = MODELS.find((m) => m.provider === provider && m.id === id);
  if (!m) throw new Error(`Unknown model ${provider}/${id}`);
  return m;
};

/** `input` counts every prompt token, `cached` the part of it read from cache. */
export function priceOf(m: Model, t: { input: number; cached: number; output: number }) {
  const long = m.price.longOver !== undefined && t.input > m.price.longOver;
  const inRate = long ? m.price.longIn! : m.price.in;
  const outRate = long ? m.price.longOut! : m.price.out;
  const cachedRate = m.price.cached * (inRate / m.price.in);
  return ((t.input - t.cached) * inRate + t.cached * cachedRate + t.output * outRate) / 1e6;
}

/** Small models for planning and sizing a request, cheapest first. */
export const TRIAGE: { provider: Provider; id: string }[] = [
  { provider: "claude", id: "claude-haiku-5-5" },
  { provider: "openai", id: "gpt-6-luna" },
  { provider: "gemini", id: "gemini-helium" },
  { provider: "chatgpt", id: "gpt-6-luna" },
  { provider: "claudeplan", id: "claude-haiku-5-5" },
  { provider: "googleplan", id: "gemini-helium" },
];
