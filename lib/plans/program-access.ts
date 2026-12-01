import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireManagerSession } from "@/lib/auth/require-manager";
import { getAuthenticatedUser } from "@/lib/data/get-authenticated-user";
import { getTenantAdminClient } from "@/lib/data/tenant-scoped-query";
import type { Database } from "@/lib/database.types";

type Db = SupabaseClient<Database>;

export type ProgramAccess = { admin: Db; actorId: string; as: "mentor" | "manager" };

/**
 * Who may see a person's programs and move their dates: their mentor on any of those programs, or
 * a manager/admin whose own row access already reaches that person. Mentors are checked first so an
 * SE-level mentor (no manager session) still gets in.
 */
export async function requireProgramAccess(params: { personId?: string; assignmentId?: string }): Promise<ProgramAccess | NextResponse> {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = getTenantAdminClient() as Db | null;
  if (!admin) return NextResponse.json({ error: "Database is not configured." }, { status: 503 });

  let mentorQuery = admin.from("plan_assignments").select("id").eq("mentor_id", user.id).limit(1);
  if (params.assignmentId) mentorQuery = mentorQuery.eq("id", params.assignmentId);
  else if (params.personId) mentorQuery = mentorQuery.eq("user_id", params.personId);
  const { data: mentored } = await mentorQuery;
  if (mentored?.length) return { admin, actorId: user.id, as: "mentor" };

  const session = await requireManagerSession();
  if (session instanceof NextResponse) return NextResponse.json({ error: "Only their mentor or manager can do that." }, { status: 403 });
  const visible = params.assignmentId
    ? await session.supabase.from("plan_assignments").select("id").eq("id", params.assignmentId).maybeSingle()
    : await session.supabase.from("profiles").select("id").eq("id", params.personId ?? "").maybeSingle();
  if (!visible.data) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return { admin, actorId: user.id, as: "manager" };
}
