import { NextResponse } from "next/server";
import { requireProgramAccess } from "@/lib/plans/program-access";
import { loadProgramHistory } from "@/lib/plans/program-history";

/** A person's programs and schedule history, for their mentor or manager. */
export async function GET(_request: Request, context: { params: Promise<{ personId: string }> }) {
  const { personId } = await context.params;
  const access = await requireProgramAccess({ personId });
  if (access instanceof NextResponse) return access;
  const history = await loadProgramHistory(access.admin, personId, new Date().toISOString().slice(0, 10));
  return NextResponse.json(history);
}
