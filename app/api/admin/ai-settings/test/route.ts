import { NextResponse } from "next/server";
import { generateObject } from "ai";
import { z } from "zod";
import { AI_PROVIDERS, AI_PROVIDER_LABELS } from "@/lib/ai/models";
import { buildFromCredentials } from "@/lib/ai/provider";
import { loadPlatformAiSettings } from "@/lib/ai/settings";
import { requireAdminSession } from "@/lib/auth/require-admin";

const testSchema = z.object({
  provider: z.enum(AI_PROVIDERS),
  model: z.string().min(2).max(120),
  /** A key typed but not saved yet; without one, the saved key is tested. */
  apiKey: z.string().optional().nullable(),
});

/** Structured output is what the pitch review and most features use, so that's what the test exercises. */
const pingSchema = z.object({ ok: z.boolean() });

/**
 * Makes one tiny real call with the vendor, model and key on the form, so "Connected" means the key works,
 * not just that one is saved. Returns the vendor's own error when it fails.
 */
export async function POST(request: Request) {
  const session = await requireAdminSession();
  if (session instanceof NextResponse) return session;

  const parsed = testSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Pick a vendor and model first." }, { status: 400 });
  const { provider, model } = parsed.data;

  let apiKey = parsed.data.apiKey?.trim() || null;
  if (!apiKey) {
    const saved = await loadPlatformAiSettings(session.tenantId ?? undefined);
    if (!saved.apiKey) {
      return NextResponse.json({ ok: false, error: "No key saved. Paste a key to test it." });
    }
    if (saved.provider !== provider) {
      return NextResponse.json({
        ok: false,
        error: `The saved key is for ${AI_PROVIDER_LABELS[saved.provider]}. Paste a ${AI_PROVIDER_LABELS[provider]} key to test it.`,
      });
    }
    apiKey = saved.apiKey;
  }

  const built = buildFromCredentials(provider, model, apiKey);
  const started = Date.now();
  try {
    await generateObject({
      model: built.model,
      schema: pingSchema,
      prompt: 'Connection test. Reply with {"ok": true}.',
      maxOutputTokens: 40,
    });
  } catch (error) {
    return NextResponse.json({ ok: false, error: vendorError(error, apiKey) });
  }

  const transcription = built.transcription
    ? `${AI_PROVIDER_LABELS[provider]} transcribes spoken pitches.`
    : process.env.XAI_API_KEY
      ? "Spoken pitches are transcribed with the platform's xAI key."
      : process.env.OPENAI_API_KEY
        ? "Spoken pitches are transcribed with the platform's OpenAI key."
        : "No speech-to-text is available, so pitches must be typed.";

  return NextResponse.json({ ok: true, latencyMs: Date.now() - started, model, transcription });
}

/** The vendor's message, trimmed, with the key scrubbed in case it is echoed back. */
function vendorError(error: unknown, apiKey: string): string {
  const detail = error as { statusCode?: number; responseBody?: string; message?: string };
  let message = detail.message ?? "The call failed.";
  if (detail.responseBody) {
    try {
      const body = JSON.parse(detail.responseBody) as { error?: { message?: string } | string };
      message = typeof body.error === "string" ? body.error : (body.error?.message ?? message);
    } catch {
      message = detail.responseBody;
    }
  }
  message = message.split(apiKey).join("[key]").slice(0, 300);
  return detail.statusCode ? `${detail.statusCode}: ${message}` : message;
}
