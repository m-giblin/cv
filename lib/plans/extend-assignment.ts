import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { bizToDate, businessDaysBetween } from "@/lib/plans/business-days";

type Db = SupabaseClient<Database>;

const DONE = new Set(["completed", "reviewed"]);

export type ExtendStep = { id: string; dueDate: string | null; status: string };
export type ExtendAssignment = {
  id: string;
  name: string;
  startDate: string;
  targetCompletion: string | null;
  status: string;
  steps: ExtendStep[];
};

export type ExtendChange = {
  assignmentId: string;
  name: string;
  from: { start: string; end: string | null };
  to: { start: string; end: string };
  steps: { id: string; from: string | null; to: string }[];
};

export type ExtendPlan = { shiftBizDays: number; changes: ExtendChange[] };

export class ExtendError extends Error {}

/** Business-day shift, so a Monday start stays a weekday. */
function shift(date: string, days: number) {
  return bizToDate(date, days);
}

/**
 * Extending a program moves its end date to newEnd. Its unfinished steps slide out by the same
 * number of business days (never earlier than today), and, when moveLater is on, every later
 * unfinished program for the same person slides out by that amount too, keeping the gaps between
 * them. Finished steps keep their dates.
 */
export function planExtension(params: {
  target: ExtendAssignment;
  later: ExtendAssignment[];
  newEnd: string;
  moveLater: boolean;
  today: string;
}): ExtendPlan {
  const { target, newEnd, today } = params;
  const oldEnd = target.targetCompletion ?? target.startDate;
  if (target.status === "completed") throw new ExtendError("This program is already finished.");
  if (newEnd <= oldEnd) throw new ExtendError("Pick an end date after the current one.");
  if (newEnd < today) throw new ExtendError("Pick today or a future date.");

  const shiftBizDays = Math.max(1, businessDaysBetween(oldEnd, newEnd));

  const moveSteps = (steps: ExtendStep[]) =>
    steps
      .filter((step) => !DONE.has(step.status) && step.dueDate)
      .map((step) => {
        const moved = shift(step.dueDate!, shiftBizDays);
        return { id: step.id, from: step.dueDate, to: moved < today ? today : moved };
      })
      .filter((step) => step.to !== step.from);

  const changes: ExtendChange[] = [
    {
      assignmentId: target.id,
      name: target.name,
      from: { start: target.startDate, end: target.targetCompletion },
      to: { start: target.startDate, end: newEnd },
      // A step can't fall due after the program ends.
      steps: moveSteps(target.steps).map((step) => (step.to > newEnd ? { ...step, to: newEnd } : step)),
    },
  ];

  if (params.moveLater) {
    for (const later of params.later) {
      if (later.id === target.id || later.status === "completed") continue;
      const end = later.targetCompletion ?? later.startDate;
      changes.push({
        assignmentId: later.id,
        name: later.name,
        from: { start: later.startDate, end: later.targetCompletion },
        to: { start: shift(later.startDate, shiftBizDays), end: shift(end, shiftBizDays) },
        steps: moveSteps(later.steps),
      });
    }
  }

  return { shiftBizDays, changes };
}

/** Loads the program and the person's later programs in the same workspace. */
export async function loadExtension(admin: Db, assignmentId: string) {
  const { data: target } = await admin
    .from("plan_assignments")
    .select("id, user_id, plan_id, mentor_id, start_date, target_completion, status, tenant_id")
    .eq("id", assignmentId)
    .maybeSingle();
  if (!target) throw new ExtendError("Program not found.");

  let laterQuery = admin
    .from("plan_assignments")
    .select("id, plan_id, start_date, target_completion, status")
    .eq("user_id", target.user_id)
    .neq("id", target.id)
    .gt("start_date", target.start_date)
    .order("start_date");
  if (target.tenant_id) laterQuery = laterQuery.eq("tenant_id", target.tenant_id);
  const { data: laterRows } = await laterQuery;

  const rows = [target, ...(laterRows ?? [])];
  const ids = rows.map((row) => row.id);
  const [{ data: steps }, { data: plans }] = await Promise.all([
    admin.from("plan_assignment_steps").select("id, assignment_id, due_date, status").in("assignment_id", ids),
    admin.from("onboarding_plans").select("id, name").in("id", rows.map((row) => row.plan_id)),
  ]);
  const nameOf = new Map((plans ?? []).map((plan) => [plan.id, plan.name]));

  const toAssignment = (row: (typeof rows)[number]): ExtendAssignment => ({
    id: row.id,
    name: nameOf.get(row.plan_id) ?? "Program",
    startDate: row.start_date,
    targetCompletion: row.target_completion,
    status: row.status,
    steps: (steps ?? [])
      .filter((step) => step.assignment_id === row.id)
      .map((step) => ({ id: step.id, dueDate: step.due_date, status: step.status })),
  });

  const { data: person } = await admin.from("profiles").select("manager_id").eq("id", target.user_id).maybeSingle();

  return {
    userId: target.user_id,
    mentorId: target.mentor_id,
    managerId: person?.manager_id ?? null,
    tenantId: target.tenant_id,
    target: toAssignment(target),
    later: (laterRows ?? []).map(toAssignment),
  };
}

/** Writes the planned dates. Steps first, so a failure never leaves a program ending before its steps. */
export async function applyExtension(admin: Db, plan: ExtendPlan) {
  for (const change of plan.changes) {
    for (const step of change.steps) {
      const { error } = await admin.from("plan_assignment_steps").update({ due_date: step.to }).eq("id", step.id);
      if (error) throw new Error(error.message);
    }
    const { error } = await admin
      .from("plan_assignments")
      .update({ start_date: change.to.start, target_completion: change.to.end })
      .eq("id", change.assignmentId);
    if (error) throw new Error(error.message);
  }
}
