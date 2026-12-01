import type { User } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Database } from "@/lib/database.types";
import { AUTH_ROUTES } from "@/lib/auth/routes";

export type MfaStatus =
  | { state: "no_session" }
  | { state: "aal2" }
  | { state: "needs_enrollment" }
  | { state: "needs_verification" };

export async function getMfaStatus(
  supabase: SupabaseClient<Database>,
  existingUser?: User | null,
): Promise<MfaStatus> {
  const user =
    existingUser ??
    (
      await supabase.auth.getUser()
    ).data.user;

  if (!user) {
    return { state: "no_session" };
  }

  const { data: aal, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

  if (aal?.currentLevel === "aal2") {
    return { state: "aal2" };
  }

  // MFA is off platform-wide (public.mfa_required()), or this is a named test account in
  // mfa_exemptions. Either way they go straight in.
  if (await isMfaExemptCached(supabase, user.id)) {
    return { state: "aal2" };
  }

  if (error || !aal) {
    return { state: "needs_enrollment" };
  }

  if (aal.nextLevel === "aal2") {
    return { state: "needs_verification" };
  }

  return { state: "needs_enrollment" };
}

// Exemptions change rarely; checking once a minute per person keeps a database call off every request.
const EXEMPT_TTL_MS = 60_000;
const exemptCache = new Map<string, { value: boolean; at: number }>();

async function isMfaExemptCached(supabase: SupabaseClient<Database>, userId: string): Promise<boolean> {
  const hit = exemptCache.get(userId);
  if (hit && Date.now() - hit.at < EXEMPT_TTL_MS) return hit.value;
  const value = await isMfaExempt(supabase);
  exemptCache.set(userId, { value, at: Date.now() });
  return value;
}

/**
 * Whether the signed-in person can skip MFA: MFA is off platform-wide, or they have a current
 * exemption. Any error counts as not exempt.
 */
export async function isMfaExempt(supabase: SupabaseClient<Database>): Promise<boolean> {
  const { data, error } = await (supabase as unknown as SupabaseClient).rpc("is_mfa_exempt");
  return !error && data === true;
}

export function mfaRedirectPath(status: MfaStatus): string | null {
  switch (status.state) {
    case "no_session":
      return AUTH_ROUTES.login;
    case "needs_enrollment":
      return AUTH_ROUTES.mfaEnroll;
    case "needs_verification":
      return AUTH_ROUTES.mfaVerify;
    case "aal2":
      return null;
  }
}
