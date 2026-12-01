import { NextResponse } from "next/server";
import { z } from "zod";
import { createNotification } from "@/lib/notifications/create-notification";
import { ExtendError, applyExtension, loadExtension, planExtension } from "@/lib/plans/extend-assignment";
import { requireProgramAccess } from "@/lib/plans/program-access";
import { PROGRAM_EXTENDED_EVENT } from "@/lib/plans/program-history";
import { revalidatePlanSurfaces } from "@/lib/plans/revalidate-plan-surfaces";

const bodySchema = z.object({
  newEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  moveLater: z.boolean().default(true),
  /** true returns what would move without saving, for the confirm step. */
  preview: z.boolean().default(false),
});

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function shortDate(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** The program's mentor or a manager who can see it extends it (see requireProgramAccess). */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id: assignmentId } = await context.params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Pick a valid end date." }, { status: 400 });

  const access = await requireProgramAccess({ assignmentId });
  if (access instanceof NextResponse) return access;
  const { admin, actorId } = access;

  try {
    const loaded = await loadExtension(admin, assignmentId);
    const plan = planExtension({
      target: loaded.target,
      later: loaded.later,
      newEnd: parsed.data.newEnd,
      moveLater: parsed.data.moveLater,
      today: todayIso(),
    });
    if (parsed.data.preview) return NextResponse.json({ plan });

    await applyExtension(admin, plan);

    const { data: actor } = await admin.from("profiles").select("full_name").eq("id", actorId).maybeSingle();
    const actorName = actor?.full_name ?? "Someone";
    const summary = plan.changes
      .map((change) => `${change.name}: ${shortDate(change.to.start)} to ${shortDate(change.to.end)}`)
      .join(". ");
    const body = `Your schedule moved. ${summary}.`;
    await admin.from("activity_logs").insert({
      user_id: loaded.userId,
      actor_id: actorId,
      event_type: PROGRAM_EXTENDED_EVENT,
      title: `${loaded.target.name} extended to ${shortDate(parsed.data.newEnd)}`,
      metadata: { assignmentId, newEnd: parsed.data.newEnd, summary },
      tenant_id: loaded.tenantId,
    });

    const title = `${loaded.target.name} extended`;
    const told = new Set([actorId]);
    const tell = async (userId: string | null, actionUrl: string, text = body) => {
      if (!userId || told.has(userId)) return;
      told.add(userId);
      await createNotification(admin, { userId, title, body: text, actionUrl });
    };
    await tell(loaded.userId, "/my-plan");
    await tell(loaded.mentorId, "/mentoring", `${actorName} moved the dates. ${summary}.`);
    // A mentor's change reaches the manager too, so the manager always knows the plan moved.
    await tell(loaded.managerId, "/manager", `${actorName} moved the dates. ${summary}.`);

    revalidatePlanSurfaces();
    return NextResponse.json({ plan });
  } catch (error) {
    if (error instanceof ExtendError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not extend." }, { status: 500 });
  }
}
