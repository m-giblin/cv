import "server-only";
import { DEFAULT_AI_MODELS, estimateAiCostUsd, parseAiProviderName } from "@/lib/ai/models";

import type { SupabaseClient } from "@supabase/supabase-js";
import { openApiKey, sealApiKey } from "@/lib/crypto/api-key-storage";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AiProviderName } from "@/lib/ai/provider";
import type { AiUsageSummary, PublicAiSettings } from "@/lib/ai/settings-shared";
import { DEFAULT_TENANT_ID } from "@/lib/tenant/types";

export type { AiUsageSummary, PublicAiSettings } from "@/lib/ai/settings-shared";
export { formatTokenCount } from "@/lib/ai/settings-shared";

export type PlatformAiSettings = {
  provider: AiProviderName;
  model: string;
  apiKey: string | null;
  updatedAt: string | null;
  source: "database" | "env";
};

const FEATURE_LABELS: Record<string, string> = {
  simulation_turn: "Sim roleplay turns",
  coaching_card: "Coaching cards",
  deal_prep: "Deal prep briefs",
  challenge: "Challenge generation",
  isc_lab: "ISC Lab",
  challenge_review: "Challenge grading",
  corpus_suggest_tags: "Content tagging",
  manager_coaching_brief: "Manager coaching briefs",
  manager_copilot: "Manager copilot",
  market_pulse: "Market Pulse (retired)",
  assistant: "Bosun questions",
  pitch_coach: "Pitch reviews",
  pitch_transcribe: "Pitch transcription",
};

function envApiKey(provider: AiProviderName): string | null {
  if (provider === "openai") return process.env.OPENAI_API_KEY ?? null;
  if (provider === "anthropic") return process.env.ANTHROPIC_API_KEY ?? null;
  return process.env.XAI_API_KEY ?? process.env.OPENAI_API_KEY ?? null;
}

function envModel(provider: AiProviderName): string {
  if (provider === "openai") return process.env.OPENAI_MODEL || DEFAULT_AI_MODELS.openai;
  if (provider === "anthropic") return process.env.ANTHROPIC_MODEL || DEFAULT_AI_MODELS.anthropic;
  return process.env.XAI_MODEL || DEFAULT_AI_MODELS.xai;
}

function envFallback(): PlatformAiSettings {
  const provider = parseAiProviderName(process.env.AI_PROVIDER);
  const apiKey = envApiKey(provider);
  const model = envModel(provider);

  return {
    provider,
    model,
    apiKey,
    updatedAt: null,
    source: "env",
  };
}

export function maskApiKey(key: string | null | undefined): string | null {
  if (!key || key.length < 8) return null;
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

export async function loadPlatformAiSettings(tenantId: string = DEFAULT_TENANT_ID): Promise<PlatformAiSettings> {
  const admin = createAdminClient();
  if (!admin) {
    return envFallback();
  }

  const { data, error } = await admin
    .from("platform_settings")
    .select("provider, model, api_key_ciphertext, updated_at")
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (error || !data) {
    return envFallback();
  }

  const provider = parseAiProviderName(data.provider);
  let dbKey: string | null = null;

  try {
    dbKey = openApiKey(data.api_key_ciphertext);
  } catch (error) {
    console.error("Could not decrypt platform AI API key:", error instanceof Error ? error.message : error);
  }

  if (dbKey) {
    return {
      provider,
      model: data.model,
      apiKey: dbKey,
      updatedAt: data.updated_at,
      source: "database",
    };
  }

  const env = envFallback();
  return {
    provider: data.model ? provider : env.provider,
    model: data.model || env.model,
    apiKey: env.apiKey,
    updatedAt: data.updated_at,
    source: env.apiKey ? "env" : "database",
  };
}

export function toPublicAiSettings(settings: PlatformAiSettings, dbHasKey: boolean): PublicAiSettings {
  return {
    provider: settings.provider,
    model: settings.model,
    hasApiKey: Boolean(settings.apiKey),
    keyPreview: maskApiKey(settings.apiKey),
    source: dbHasKey ? "database" : settings.source,
    updatedAt: settings.updatedAt,
  };
}

export async function savePlatformAiSettings(
  admin: SupabaseClient,
  userId: string,
  input: { provider: AiProviderName; model: string; apiKey?: string | null; tenantId?: string },
): Promise<void> {
  const tenantId = input.tenantId ?? DEFAULT_TENANT_ID;
  const payload: {
    provider: string;
    model: string;
    updated_at: string;
    updated_by: string;
    api_key_ciphertext?: string;
    tenant_id: string;
  } = {
    provider: input.provider,
    model: input.model.trim(),
    updated_at: new Date().toISOString(),
    updated_by: userId,
    tenant_id: tenantId,
  };

  if (typeof input.apiKey === "string" && input.apiKey.trim().length > 0) {
    payload.api_key_ciphertext = sealApiKey(input.apiKey);
  }

  const { data: existing } = await admin
    .from("platform_settings")
    .select("id")
    .eq("tenant_id", tenantId)
    .maybeSingle();

  const { error } = await admin.from("platform_settings").upsert({
    id: existing?.id ?? crypto.randomUUID(),
    ...payload,
  });

  if (error) {
    throw new Error(error.message);
  }
}

export async function loadAiUsageSummary(
  admin: SupabaseClient,
  tenantId: string = DEFAULT_TENANT_ID,
): Promise<AiUsageSummary> {
  const settings = await loadPlatformAiSettings(tenantId);
  const now = new Date();
  const start30d = new Date(now);
  start30d.setDate(start30d.getDate() - 30);
  const startToday = new Date(now.toISOString().slice(0, 10));

  const { data: rows } = await admin
    .from("ai_usage_logs")
    .select("feature, model, prompt_tokens, completion_tokens, total_tokens, created_at")
    .eq("tenant_id", tenantId)
    .gte("created_at", start30d.toISOString())
    .order("created_at", { ascending: false });

  const logs = rows ?? [];
  const todayLogs = logs.filter((row) => new Date(row.created_at) >= startToday);

  const costOf = (row: (typeof logs)[number]) =>
    estimateAiCostUsd(row.model, row.prompt_tokens ?? 0, row.completion_tokens ?? 0);
  const byFeatureMap = new Map<string, { count: number; tokens: number; cost: number }>();
  for (const row of logs) {
    const current = byFeatureMap.get(row.feature) ?? { count: 0, tokens: 0, cost: 0 };
    current.count += 1;
    current.tokens += row.total_tokens ?? 0;
    current.cost += costOf(row);
    byFeatureMap.set(row.feature, current);
  }

  const byFeature = [...byFeatureMap.entries()]
    .map(([feature, stats]) => ({
      feature,
      label: FEATURE_LABELS[feature] ?? feature,
      count: stats.count,
      tokens: stats.tokens,
      cost: stats.cost,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    requests30d: logs.length,
    requestsToday: todayLogs.length,
    tokens30d: logs.reduce((sum, row) => sum + (row.total_tokens ?? 0), 0),
    tokensToday: todayLogs.reduce((sum, row) => sum + (row.total_tokens ?? 0), 0),
    cost30d: logs.reduce((sum, row) => sum + costOf(row), 0),
    costToday: todayLogs.reduce((sum, row) => sum + costOf(row), 0),
    model: settings.model,
    provider: settings.provider,
    byFeature,
  };
}
