"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Modal } from "@/components/ui/modal";
import { addDaysToIsoDate } from "@/lib/plans/template-catalog";
import type { ExtendPlan } from "@/lib/plans/extend-assignment";

function shortDate(iso: string | null) {
  if (!iso) return "No end";
  return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export type ExtendTarget = {
  assignmentId: string;
  personName: string;
  programName: string;
  currentEnd: string | null;
  startDate: string;
};

/** Popup workbench: pick a new end date, see what moves (this program and any later ones), then save. */
export function ExtendProgramDialog({
  target,
  onClose,
  onSaved,
}: {
  target: ExtendTarget | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const titleId = useId();
  const [newEnd, setNewEnd] = useState("");
  const [moveLater, setMoveLater] = useState(true);
  const [plan, setPlan] = useState<ExtendPlan | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    setNewEnd(addDaysToIsoDate(target.currentEnd ?? target.startDate, 14));
    setMoveLater(true);
    setPlan(null);
    setProblem(null);
  }, [target]);

  useEffect(() => {
    if (!target || !newEnd) return;
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      void fetch(`/api/plans/assignments/${target.assignmentId}/extend`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newEnd, moveLater, preview: true }),
      })
        .then(async (response) => {
          const body = (await response.json().catch(() => null)) as { plan?: ExtendPlan; error?: string } | null;
          if (cancelled) return;
          setPlan(response.ok ? (body?.plan ?? null) : null);
          setProblem(response.ok ? null : (body?.error ?? "Could not work out the new dates."));
        })
        .catch(() => !cancelled && setProblem("Could not work out the new dates."))
        .finally(() => !cancelled && setLoading(false));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [target, newEnd, moveLater]);

  async function save() {
    if (!target) return;
    setSaving(true);
    const response = await fetch(`/api/plans/assignments/${target.assignmentId}/extend`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newEnd, moveLater }),
    }).catch(() => null);
    setSaving(false);
    if (!response?.ok) {
      const body = (await response?.json().catch(() => null)) as { error?: string } | null;
      toast.error(body?.error ?? "Could not extend this program.");
      return;
    }
    toast.success(`${target.programName} extended for ${target.personName}. They and their mentor have been told.`);
    onSaved();
    onClose();
  }

  const laterCount = plan ? plan.changes.length - 1 : 0;

  return (
    <Modal height={600} labelledBy={titleId} onClose={onClose} open={target !== null} width={640}>
      <div className="flex flex-col gap-1.5 border-b border-line bg-white px-6 pt-4 pb-3.5">
        <p className="label-caps label-caps--blue">Extend program</p>
        <h2 className="truncate text-2xl leading-tight font-extrabold tracking-[-0.015em] text-ink" id={titleId}>
          {target?.programName}
        </h2>
        <p className="text-sm text-ink-2">
          {target?.personName} · ends {shortDate(target?.currentEnd ?? null)}. Their open steps slide out by the same number of
          working days. Finished steps keep their dates.
        </p>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
          New end date
          <input
            className="w-[220px] rounded-[10px] border border-line-strong bg-white px-3 py-2 text-[15px] font-normal text-ink"
            min={target?.currentEnd ?? undefined}
            onChange={(event) => setNewEnd(event.target.value)}
            type="date"
            value={newEnd}
          />
        </label>
        <label className="flex cursor-pointer items-center gap-3 text-sm text-ink">
          <Checkbox checked={moveLater} onChange={(event) => setMoveLater(event.target.checked)} />
          Also push back their later programs by the same amount
        </label>

        <section className="flex flex-col gap-2">
          <h3 className="label-caps">What moves</h3>
          {problem ? (
            <p className="text-sm text-danger">{problem}</p>
          ) : !plan ? (
            <p className="text-sm text-muted">{loading ? "Working out the new dates…" : "Pick a date."}</p>
          ) : (
            <ul className="flex flex-col rounded-[14px] border border-line bg-white">
              {plan.changes.map((change) => (
                <li className="flex flex-col gap-0.5 border-t border-divider px-4 py-3 first:border-t-0" key={change.assignmentId}>
                  <span className="text-sm font-bold text-ink">{change.name}</span>
                  <span className="text-[13px] text-ink-2">
                    {shortDate(change.from.start)} – {shortDate(change.from.end)} → {shortDate(change.to.start)} – {shortDate(change.to.end)}
                  </span>
                  <span className="text-[12px] text-muted">
                    {change.steps.length} open {change.steps.length === 1 ? "step" : "steps"} re-dated
                  </span>
                </li>
              ))}
            </ul>
          )}
          {plan && moveLater && laterCount === 0 ? <p className="text-[13px] text-muted">No later programs to move.</p> : null}
        </section>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-line bg-white px-6 py-3">
        <button className="btn-secondary" onClick={onClose} type="button">
          Cancel
        </button>
        <button
          className="btn-primary inline-flex items-center gap-1.5"
          disabled={!plan || loading || saving}
          onClick={() => void save()}
          type="button"
        >
          {saving ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
          Extend{laterCount > 0 ? ` and move ${laterCount} later` : ""}
        </button>
      </div>
    </Modal>
  );
}
