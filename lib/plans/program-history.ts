import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

type Db = SupabaseClient<Database>;

const DONE = new Set(["completed", "reviewed"]);

export const PROGRAM_EXTENDED_EVENT = "program_extended";

/** Events that change or explain someone's program schedule, shown as their history. */
const HISTORY_EVENTS = [
  "plan_assigned",
  PROGRAM_EXTENDED_EVENT,
  "mentor_due_date_set",
  "mentor_due_date_decision",
  "mentor_checkin",
  "stage_tested_out",
  "manager_milestone_rescheduled",
];

export type HistoryProgram = {
  assignmentId: string;
  name: string;
  startDate: string;
  targetCompletion: string | null;
  status: string;
  done: number;
  total: number;
  mentorName: string | null;
  state: "done" | "current" | "upcoming";
};

export type HistoryEvent = { id: string; at: string; title: string; detail: string | null; actorName: string | null };

export type ProgramHistory = { programs: HistoryProgram[]; events: HistoryEvent[] };

export function programState(program: { startDate: string; status: string; done: number; total: number }, today: string): HistoryProgram["state"] {
  if (program.status === "completed" || (program.total > 0 && program.done === program.total)) return "done";
  return program.startDate > today ? "upcoming" : "current";
}

/** Every program the person has been given (oldest first) and the schedule history around them. */
export async function loadProgramHistory(admin: Db, personId: string, today: string): Promise<ProgramHistory> {
  const { data: rows } = await admin
    .from("plan_assignments")
    .select("id, plan_id, mentor_id, start_date, target_completion, status")
    .eq("user_id", personId)
    .order("start_date");
  const assignments = rows ?? [];
  const ids = assignments.map((row) => row.id);

  const [{ data: steps }, { data: plans }, { data: logs }] = await Promise.all([
    ids.length
      ? admin.from("plan_assignment_steps").select("assignment_id, status").in("assignment_id", ids)
      : Promise.resolve({ data: [] as { assignment_id: string; status: string }[] }),
    assignments.length
      ? admin.from("onboarding_plans").select("id, name").in("id", assignments.map((row) => row.plan_id))
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    admin
      .from("activity_logs")
      .select("id, actor_id, event_type, title, metadata, created_at")
      .eq("user_id", personId)
      .in("event_type", HISTORY_EVENTS)
      .order("created_at", { ascending: false })
      .limit(60),
  ]);

  const peopleIds = [
    ...new Set([...assignments.map((row) => row.mentor_id), ...(logs ?? []).map((row) => row.actor_id)].filter((id): id is string => Boolean(id))),
  ];
  const { data: people } = peopleIds.length
    ? await admin.from("profiles").select("id, full_name").in("id", peopleIds)
    : { data: [] as { id: string; full_name: string }[] };
  const nameOf = new Map((people ?? []).map((row) => [row.id, row.full_name]));
  const planName = new Map((plans ?? []).map((row) => [row.id, row.name]));
  const assignmentPlan = new Map(assignments.map((row) => [row.id, planName.get(row.plan_id) ?? "Program"]));

  const programs = assignments.map((row): HistoryProgram => {
    const own = (steps ?? []).filter((step) => step.assignment_id === row.id);
    const base = {
      startDate: row.start_date,
      status: row.status,
      done: own.filter((step) => DONE.has(step.status)).length,
      total: own.length,
    };
    return {
      ...base,
      assignmentId: row.id,
      name: planName.get(row.plan_id) ?? "Program",
      targetCompletion: row.target_completion,
      mentorName: row.mentor_id ? (nameOf.get(row.mentor_id) ?? null) : null,
      state: programState(base, today),
    };
  });

  const events = (logs ?? []).map((row): HistoryEvent => {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const assignmentId = (meta.assignmentId ?? meta.assignment_id) as string | undefined;
    const program = assignmentId ? assignmentPlan.get(assignmentId) : (meta.plan_name as string | undefined);
    const detail = typeof meta.summary === "string" ? meta.summary : null;
    const title = row.event_type === "plan_assigned" && program ? `${program} assigned` : row.title;
    return { id: row.id, at: row.created_at, title, detail, actorName: row.actor_id ? (nameOf.get(row.actor_id) ?? null) : null };
  });

  return { programs, events };
}
