import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";
import { passwordProblem, type AccessMetadata } from "@/lib/auth/account-access";
import { completePasswordChange } from "@/lib/auth/account-access-server";
import { isMfaExempt } from "@/lib/auth/mfa";
import { requireAuthenticatedSession } from "@/lib/auth/require-authenticated";
import { createAdminClient } from "@/lib/supabase/admin";

const schema = z.object({ password: z.string().min(1).max(200), currentPassword: z.string().max(200).optional() });

/** Checks the current password with a throwaway client, so the person's own session is untouched. */
async function currentPasswordMatches(email: string, password: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return false;
  const probe = createSupabaseClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await probe.auth.signInWithPassword({ email, password });
  if (error) return false;
  await probe.auth.signOut({ scope: "local" });
  return true;
}

/**
 * Sets the signed-in person's password.
 * - On a temporary password: sets their own and lifts the first-sign-in block.
 * - Otherwise, while MFA isn't required for them: they confirm their current password instead of
 *   an authenticator code. (When MFA is required, the account page uses the MFA step-up instead.)
 */
export async function POST(request: Request) {
  const session = await requireAuthenticatedSession();
  if (session instanceof NextResponse) return session;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a new password." }, { status: 400 });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "Password changes aren't available right now." }, { status: 503 });

  const mustChange = (session.user.app_metadata as AccessMetadata | undefined)?.must_change_password;
  if (mustChange) {
    const result = await completePasswordChange(admin, session.user.id, parsed.data.password);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({ ok: true });
  }

  if (!(await isMfaExempt(session.supabase))) {
    return NextResponse.json({ error: "Verify MFA on your account page to change your password." }, { status: 403 });
  }
  const problem = passwordProblem(parsed.data.password);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  if (!session.user.email || !parsed.data.currentPassword || !(await currentPasswordMatches(session.user.email, parsed.data.currentPassword))) {
    return NextResponse.json({ error: "Your current password isn't right." }, { status: 400 });
  }
  const { error } = await admin.auth.admin.updateUserById(session.user.id, { password: parsed.data.password });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}
