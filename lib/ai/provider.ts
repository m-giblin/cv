import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createXai } from "@ai-sdk/xai";
import type { LanguageModel, ToolSet, TranscriptionModel } from "ai";
import {
  DEFAULT_AI_MODELS,
  LIVE_TURN_MODELS,
  parseAiProviderName,
  resolveModelName,
  type AiProviderName,
} from "@/lib/ai/models";
import { SAILPOINT_DOC_DOMAINS } from "@/lib/help/sailpoint-docs";
import { loadPlatformAiSettings } from "@/lib/ai/settings";

export type { AiProviderName };

/** A model plus a web search tool locked to SailPoint's public docs (Bosun's live sources). */
export type DocsSearch = { model: LanguageModel; tools: ToolSet };

function buildFromCredentials(
  provider: AiProviderName,
  modelName: string,
  apiKey: string,
): {
  provider: AiProviderName;
  model: LanguageModel;
  modelName: string;
  liveTurn: { model: LanguageModel; modelName: string };
  docsSearch: DocsSearch;
  /** Absent for Anthropic, which has no speech-to-text model. */
  transcription?: TranscriptionModel;
} {
  // Saved settings may still name a retired model; run it on the current default.
  modelName = resolveModelName(provider, modelName);
  const liveTurnName = LIVE_TURN_MODELS[provider] ?? modelName;
  if (provider === "openai") {
    const client = createOpenAI({ apiKey });
    const docsSearch = {
      model: client.responses(modelName),
      tools: { web_search: client.tools.webSearch({ filters: { allowedDomains: [...SAILPOINT_DOC_DOMAINS] } }) },
    };
    return {
      provider,
      model: client(modelName),
      modelName,
      liveTurn: { model: client(liveTurnName), modelName: liveTurnName },
      docsSearch,
      transcription: client.transcription("gpt-4o-mini-transcribe"),
    };
  }

  if (provider === "anthropic") {
    const client = createAnthropic({ apiKey });
    // The provider-executed search tool is valid at runtime. Its input schema doesn't satisfy
    // ToolSet's index signature, so the assignment is explicit.
    const docsSearch: DocsSearch = {
      model: client(modelName),
      tools: {
        web_search: client.tools.webSearch_20250305({
          maxUses: 5,
          allowedDomains: [...SAILPOINT_DOC_DOMAINS],
        }),
      } as ToolSet,
    };
    return {
      provider,
      model: client(modelName),
      modelName,
      liveTurn: { model: client(liveTurnName), modelName: liveTurnName },
      docsSearch,
    };
  }

  const client = createXai({ apiKey });
  const docsSearch = {
    model: client.responses(modelName),
    tools: { web_search: client.tools.webSearch({ allowedDomains: [...SAILPOINT_DOC_DOMAINS] }) },
  };
  return {
    provider,
    model: client(modelName),
    modelName,
    liveTurn: { model: client(liveTurnName), modelName: liveTurnName },
    docsSearch,
    transcription: client.transcription(),
  };
}

function envModel(provider: AiProviderName): string {
  if (provider === "openai") return process.env.OPENAI_MODEL || DEFAULT_AI_MODELS.openai;
  if (provider === "anthropic") return process.env.ANTHROPIC_MODEL || DEFAULT_AI_MODELS.anthropic;
  return process.env.XAI_MODEL || DEFAULT_AI_MODELS.xai;
}

/** @deprecated use resolveAiProvider */
export function getConfiguredProvider(): {
  provider: AiProviderName;
  model: LanguageModel | null;
  modelName: string;
} {
  const configuredProvider = parseAiProviderName(process.env.AI_PROVIDER);

  if (configuredProvider === "anthropic" && process.env.ANTHROPIC_API_KEY) {
    return buildFromCredentials("anthropic", envModel("anthropic"), process.env.ANTHROPIC_API_KEY);
  }

  if (configuredProvider === "openai" && process.env.OPENAI_API_KEY) {
    return buildFromCredentials("openai", envModel("openai"), process.env.OPENAI_API_KEY);
  }

  if (process.env.XAI_API_KEY) {
    return buildFromCredentials("xai", envModel("xai"), process.env.XAI_API_KEY);
  }

  return {
    provider: configuredProvider,
    model: null,
    modelName: "demo-structured-output",
  };
}

export async function resolveAiProvider(tenantId?: string): Promise<{
  provider: AiProviderName;
  model: LanguageModel | null;
  modelName: string;
  /** Faster model for roleplay replies the person waits on; same provider and key. */
  liveTurn?: { model: LanguageModel; modelName: string };
  docsSearch?: DocsSearch;
  /** Speech-to-text for spoken pitches. Anthropic has none. */
  transcription?: TranscriptionModel;
}> {
  const settings = await loadPlatformAiSettings(tenantId);

  if (settings.apiKey) {
    return buildFromCredentials(settings.provider, settings.model, settings.apiKey);
  }

  return {
    provider: settings.provider,
    model: null,
    modelName: settings.model,
  };
}
