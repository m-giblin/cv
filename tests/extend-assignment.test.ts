import { describe, expect, it } from "vitest";
import { ExtendError, planExtension, type ExtendAssignment } from "@/lib/plans/extend-assignment";

// Mirrors Matt Russell: month 1 ends Mon Nov 30, month 2 starts that day, month 3 in January.
const mth1: ExtendAssignment = {
  id: "m1",
  name: "AE Knowledge Check - mth1",
  startDate: "2026-11-04",
  targetCompletion: "2026-11-30",
  status: "not_started",
  steps: [
    { id: "done", dueDate: "2026-11-09", status: "completed" },
    { id: "late", dueDate: "2026-11-16", status: "not_started" },
    { id: "last", dueDate: "2026-11-30", status: "not_started" },
  ],
};
const mth2: ExtendAssignment = {
  id: "m2",
  name: "AE Knowledge Check - mth2",
  startDate: "2026-11-30",
  targetCompletion: "2026-12-24",
  status: "not_started",
  steps: [{ id: "m2a", dueDate: "2026-12-07", status: "not_started" }],
};
const mth3: ExtendAssignment = { ...mth2, id: "m3", name: "mth3", startDate: "2027-01-04", targetCompletion: "2027-02-02", steps: [] };

const today = "2026-11-30";

describe("planExtension", () => {
  it("moves the end date, slides open steps and pushes later programs by the same business days", () => {
    const plan = planExtension({ target: mth1, later: [mth2, mth3], newEnd: "2026-12-14", moveLater: true, today });
    expect(plan.shiftBizDays).toBe(10);
    const [first, second, third] = plan.changes;
    expect(first!.to).toEqual({ start: "2026-11-04", end: "2026-12-14" });
    // The finished step keeps its date; a step still in the past after the shift lands on today.
    expect(first!.steps).toEqual([
      { id: "late", from: "2026-11-16", to: "2026-11-30" },
      { id: "last", from: "2026-11-30", to: "2026-12-14" },
    ]);
    expect(second!.to).toEqual({ start: "2026-12-14", end: "2027-01-07" });
    expect(second!.steps).toEqual([{ id: "m2a", from: "2026-12-07", to: "2026-12-21" }]);
    expect(third!.to.start).toBe("2027-01-18");
  });

  it("leaves later programs alone when asked", () => {
    const plan = planExtension({ target: mth1, later: [mth2], newEnd: "2026-12-14", moveLater: false, today });
    expect(plan.changes.map((change) => change.assignmentId)).toEqual(["m1"]);
  });

  it("rejects an end date that isn't later", () => {
    expect(() => planExtension({ target: mth1, later: [], newEnd: "2026-11-30", moveLater: true, today })).toThrow(ExtendError);
  });

  it("never schedules a step past the new end", () => {
    const plan = planExtension({ target: mth1, later: [], newEnd: "2026-12-01", moveLater: false, today });
    expect(plan.changes[0]!.steps.every((step) => step.to <= "2026-12-01")).toBe(true);
  });
});

import { programState } from "@/lib/plans/program-history";

describe("programState", () => {
  it("labels done, current and upcoming programs", () => {
    expect(programState({ startDate: "2026-11-04", status: "not_started", done: 18, total: 18 }, today)).toBe("done");
    expect(programState({ startDate: "2026-11-04", status: "not_started", done: 4, total: 18 }, today)).toBe("current");
    expect(programState({ startDate: "2026-12-31", status: "not_started", done: 0, total: 18 }, today)).toBe("upcoming");
  });
});
