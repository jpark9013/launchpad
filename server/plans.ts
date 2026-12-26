import type { PlanProvider, Provider } from "./types.ts";

/** Accounts people already pay for by the month. Using one costs nothing per request, but it has limits. */
export const PLANS: Record<PlanProvider, string> = { chatgpt: "ChatGPT plan", claudeplan: "Claude plan", googleplan: "Google AI plan" };
export const onPlan = (p: Provider): p is PlanProvider => p in PLANS;
