/** Vendors a tenant can store in Settings › AI. */
export const AI_PROVIDERS = ["xai", "openai", "anthropic"] as const;

export type AiProviderName = (typeof AI_PROVIDERS)[number];

/** Short name for sentences ("Using xAI grok-4.3"). */
export const AI_PROVIDER_LABELS: Record<AiProviderName, string> = {
  xai: "xAI",
  openai: "OpenAI",
  anthropic: "Anthropic",
};

/** Vendor dropdown, in the order Settings › AI shows them. */
export const AI_VENDOR_OPTIONS: { value: AiProviderName; label: string }[] = [
  { value: "xai", label: "xAI (Grok)" },
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
];

/** Unknown or blank values stay on xAI, which is the platform default. */
export function parseAiProviderName(value: string | null | undefined): AiProviderName {
  const name = value?.trim().toLowerCase() ?? "";
  return (AI_PROVIDERS as readonly string[]).includes(name) ? (name as AiProviderName) : "xai";
}

/**
 * Default model per provider.
 * grok-3-mini retired in 2026; grok-4.3 is the same price, so the POC keeps costs flat.
 * Claude Haiku 5.5 is the Anthropic default: cheapest current Claude, and the one Anthropic
 * aims at high-volume, latency-sensitive work (roleplay turns, coaching cards, deal prep).
 */
export const DEFAULT_AI_MODELS: Record<AiProviderName, string> = {
  xai: "grok-4.3",
  openai: "gpt-4.1-mini",
  anthropic: "claude-haiku-5-5",
};

/**
 * Model for live roleplay turns, where the person waits on every reply. grok-4.3 reasons privately
 * before answering: ~10s and ~900 output tokens a turn in Run 3, against ~1.7s and ~100 tokens for
 * the non-reasoning model at the same list price. OpenAI's defaults don't reason, so they stay.
 * Anthropic roleplay always uses Haiku, even when Settings names Sonnet or Opus for the other features.
 */
export const LIVE_TURN_MODELS: Record<AiProviderName, string | null> = {
  xai: "grok-4.20-0309-non-reasoning",
  openai: null,
  anthropic: "claude-haiku-5-5",
};

/** Models offered in Settings › AI. The first entry is the default for that vendor. */
export const AI_MODEL_OPTIONS: Record<AiProviderName, string[]> = {
  xai: ["grok-4.3", "grok-4.20-0309-non-reasoning", "grok-4.5", "grok-4.7"],
  openai: ["gpt-4.1-mini", "gpt-4o-mini", "gpt-4o"],
  anthropic: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"],
};

/** Retired model ids still saved in tenant settings or env; they run on the provider default instead. */
const RETIRED_MODELS: Record<AiProviderName, string[]> = {
  xai: ["grok-3-mini", "grok-3", "grok-2-latest", "grok-2", "grok-beta"],
  openai: [],
  anthropic: [],
};

export function resolveModelName(provider: AiProviderName, model: string | null | undefined): string {
  const name = model?.trim();
  if (!name || RETIRED_MODELS[provider].includes(name)) return DEFAULT_AI_MODELS[provider];
  return name;
}

/**
 * Estimated list price in USD per million tokens. xAI figures come from its language-models API
 * (read as cents per 100M tokens) on 2026-10-06; OpenAI from its published list prices.
 * Anthropic figures are the 2026-11-27 Claude API list prices (platform.claude.com).
 * Haiku 5.5 is $0.10 / $0.50 up to 100k prompt tokens and $0.50 / $2.50 above that; estimates use
 * the lower tier, which covers roleplay, coaching, and deal prep.
 * Used only for the estimates on the usage dashboards. Update when the provider changes pricing.
 */
export const AI_PRICES_PER_MILLION: Record<string, { input: number; output: number }> = {
  "grok-3-mini": { input: 1.25, output: 2.5 },
  "grok-4.3": { input: 1.25, output: 2.5 },
  "grok-4.20-0309-non-reasoning": { input: 1.25, output: 2.5 },
  "grok-4.5": { input: 2, output: 6 },
  "grok-4.7": { input: 2, output: 6 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
  "gpt-4o": { input: 2.5, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
};

/** Estimated USD for one call. Unknown models use the current default's price. */
export function estimateAiCostUsd(model: string | null | undefined, promptTokens: number, completionTokens: number): number {
  const price = AI_PRICES_PER_MILLION[model ?? ""] ?? AI_PRICES_PER_MILLION[DEFAULT_AI_MODELS.xai]!;
  return (promptTokens * price.input + completionTokens * price.output) / 1_000_000;
}

export function formatUsd(amount: number): string {
  if (amount === 0) return "$0.00";
  if (amount < 0.01) return "<$0.01";
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: amount < 100 ? 2 : 0 });
}
