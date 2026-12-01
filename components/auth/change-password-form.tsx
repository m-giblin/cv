"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { MfaReauthGate } from "@/components/auth/mfa-reauth-gate";
import { PasswordInput, PasswordMatchHint } from "@/components/ui/password-input";
import { isMfaExempt } from "@/lib/auth/mfa";
import { createClient } from "@/lib/supabase/client";

/**
 * `required`: they signed in with a temporary password and must choose their own before using the
 * app. They've just signed in, so there's no extra check.
 * Otherwise, while MFA is off (public.mfa_required()) they confirm their current password; when MFA
 * is on they verify an authenticator code first.
 */
export function ChangePasswordForm({ required = false }: { required?: boolean }) {
 const passwordId = useId();
 const confirmId = useId();
 const currentId = useId();
 // null while checking whether MFA applies to them.
 const [mfaOff, setMfaOff] = useState<boolean | null>(required ? true : null);
 const [mfaVerified, setMfaVerified] = useState(required);
 const [currentPassword, setCurrentPassword] = useState("");
 const [password, setPassword] = useState("");
 const [confirmPassword, setConfirmPassword] = useState("");
 const [isSubmitting, setIsSubmitting] = useState(false);

 useEffect(() => {
 if (required) return;
 const supabase = createClient();
 if (!supabase) {
 setMfaOff(false);
 return;
 }
 void isMfaExempt(supabase).then(setMfaOff);
 }, [required]);

 async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
 event.preventDefault();

 if (password.length < 8) {
 toast.error("Password must be at least 8 characters.");
 return;
 }

 if (password !== confirmPassword) {
 toast.error("Passwords do not match.");
 return;
 }

 setIsSubmitting(true);
 const supabase = createClient();

 if (!supabase) {
 toast.error("Supabase is not configured.");
 setIsSubmitting(false);
 return;
 }

 if (required || mfaOff) {
 // The server sets the password (checking the current one, or lifting the temporary-password block).
 const response = await fetch("/api/account/password", {
 method: "POST",
 headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
 body: JSON.stringify(required ? { password } : { password, currentPassword }),
 });
 const body = (await response.json().catch(() => null)) as { error?: string } | null;
 if (!response.ok) {
 toast.error(body?.error ?? "Couldn't set your password.");
 setIsSubmitting(false);
 return;
 }
 if (!required) {
 toast.success("Password updated.");
 setCurrentPassword("");
 setPassword("");
 setConfirmPassword("");
 setIsSubmitting(false);
 return;
 }
 await supabase.auth.refreshSession();
 toast.success("Password set. You're all set up.");
 window.location.assign("/dashboard");
 return;
 }

 const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
 if (aal?.currentLevel !== "aal2") {
 toast.error("Verify MFA again before updating your password.");
 setMfaVerified(false);
 setIsSubmitting(false);
 return;
 }

 const { error } = await supabase.auth.updateUser({ password });

 if (error) {
 toast.error(error.message);
 setIsSubmitting(false);
 return;
 }

 toast.success("Password updated.");
 setPassword("");
 setConfirmPassword("");
 setMfaVerified(false);
 setIsSubmitting(false);
 }

 if (mfaOff === null) {
 return <p className="text-sm text-muted">Loading…</p>;
 }

 if (!mfaOff && !mfaVerified) {
 return (
 <div className="space-y-4">
 <div>
 <p className="label-caps label-caps--blue">Step 1 of 2</p>
 <h2 className="mt-1 text-lg leading-[1.3] font-extrabold text-ink">Verify MFA</h2>
 </div>
 <MfaReauthGate onVerified={() => setMfaVerified(true)} purpose="changing your password" />
 </div>
 );
 }

 return (
 <form className="space-y-5" onSubmit={handleSubmit}>
 <div>
 {required || mfaOff ? null : <p className="label-caps label-caps--blue">Step 2 of 2</p>}
 <h2 className="mt-1 text-lg leading-[1.3] font-extrabold text-ink">{required ? "Choose your own password" : "New password"}</h2>
 <p className="mt-1 text-sm text-muted">
 {required ? "You signed in with a temporary password. Pick one only you know. " : null}
 At least 8 characters. Use a passphrase you don&apos;t use anywhere else.
 </p>
 </div>

 {required ? null : mfaOff ? (
 <div>
 <label className="mb-1.5 block text-sm font-semibold text-ink" htmlFor={currentId}>
 Current password
 </label>
 <PasswordInput
 autoComplete="current-password"
 id={currentId}
 onChange={(event) => setCurrentPassword(event.target.value)}
 required
 value={currentPassword}
 />
 </div>
 ) : (
 <p className="rounded-[10px] border border-success/30 bg-success-soft px-3.5 py-2.5 text-sm text-success" role="status">
 Identity verified. Enter your new password.
 </p>
 )}

 <div>
 <label className="mb-1.5 block text-sm font-semibold text-ink" htmlFor={passwordId}>
 New password
 </label>
 <PasswordInput
 autoComplete="new-password"
 id={passwordId}
 minLength={8}
 onChange={(event) => setPassword(event.target.value)}
 required
 value={password}
 />
 </div>

 <div>
 <label className="mb-1.5 block text-sm font-semibold text-ink" htmlFor={confirmId}>
 Confirm new password
 </label>
 <PasswordInput
 autoComplete="new-password"
 id={confirmId}
 minLength={8}
 onChange={(event) => setConfirmPassword(event.target.value)}
 required
 value={confirmPassword}
 />
<PasswordMatchHint confirm={confirmPassword} password={password} />
 </div>

 <button className="btn-primary inline-flex items-center gap-2" disabled={isSubmitting} type="submit">
 {isSubmitting ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
 {required ? "Set my password" : "Update password"}
 </button>
 </form>
 );
}
