"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ExtendProgramDialog, type ExtendTarget } from "@/components/programs/extend-program-dialog";
import { StatusPill } from "@/components/ui/status-pill";
import type { HistoryProgram, ProgramHistory } from "@/lib/plans/program-history";

const STATE_PILL: Record<HistoryProgram["state"], { tone: "success" | "neutral" | "blue"; label: string }> = {
  done: { tone: "success", label: "Done" },
  current: { tone: "blue", label: "Current" },
  upcoming: { tone: "neutral", label: "Upcoming" },
};

function shortDate(iso: string | null) {
  if (!iso) return "No end";
  return new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/**
 * Every program a person has been given (done, current, upcoming) with Extend on each unfinished
 * one, then the history of how their schedule was set and moved. Shared by the mentor's mentee
 * workbench and the manager's person view, so both see and run the same thing.
 */
export function ProgramHistoryPanel({ personId, personName }: { personId: string; personName: string }) {
  const router = useRouter();
  const [history, setHistory] = useState<ProgramHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [extending, setExtending] = useState<ExtendTarget | null>(null);

  const load = useCallback(() => {
    void fetch(`/api/plans/history/${personId}`)
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as (ProgramHistory & { error?: string }) | null;
        if (!response.ok || !body) {
          setError(body?.error ?? "Could not load their programs.");
          return;
        }
        setError(null);
        setHistory(body);
      })
      .catch(() => setError("Could not load their programs."));
  }, [personId]);

  useEffect(load, [load]);

  return (
    <section className="space-y-4">
      <div className="space-y-2">
        <h4 className="text-lg font-extrabold text-ink">All programs</h4>
        {error ? (
          <p className="text-sm text-danger">{error}</p>
        ) : !history ? (
          <p className="text-sm text-muted">Loading programs…</p>
        ) : history.programs.length === 0 ? (
          <p className="text-sm text-muted">No programs assigned yet.</p>
        ) : (
          <ul className="overflow-hidden rounded-[14px] border border-line bg-white">
            {history.programs.map((program) => {
              const pill = STATE_PILL[program.state];
              return (
                <li className="flex items-center justify-between gap-3 border-b border-divider px-4 py-3 last:border-b-0" key={program.assignmentId}>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-ink">{program.name}</span>
                      <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
                    </span>
                    <span className="text-[13px] text-ink-2">
                      {shortDate(program.startDate)} – {shortDate(program.targetCompletion)} · {program.done}/{program.total} steps
                      {program.mentorName ? ` · Mentor ${program.mentorName}` : ""}
                    </span>
                  </span>
                  {program.state !== "done" ? (
                    <button
                      className="shrink-0 rounded-full border border-line-strong px-3 py-1 text-sm font-bold text-ink hover:bg-[#FBF9F5]"
                      onClick={() =>
                        setExtending({
                          assignmentId: program.assignmentId,
                          personName,
                          programName: program.name,
                          currentEnd: program.targetCompletion,
                          startDate: program.startDate,
                        })
                      }
                      type="button"
                    >
                      Extend
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <h4 className="text-lg font-extrabold text-ink">Schedule history</h4>
        {!history ? null : history.events.length === 0 ? (
          <p className="text-sm text-muted">Nothing yet. Assignments, extensions and date changes show here.</p>
        ) : (
          <ol className="overflow-hidden rounded-[14px] border border-line bg-white">
            {history.events.map((event) => (
              <li className="flex flex-col gap-0.5 border-b border-divider px-4 py-2.5 last:border-b-0" key={event.id}>
                <span className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-bold text-ink">{event.title}</span>
                  <span className="shrink-0 text-[12px] text-muted">{shortDate(event.at)}</span>
                </span>
                {event.detail ? <span className="text-[13px] text-ink-2">{event.detail}</span> : null}
                {event.actorName ? <span className="text-[12px] text-muted">By {event.actorName}</span> : null}
              </li>
            ))}
          </ol>
        )}
      </div>

      <ExtendProgramDialog
        onClose={() => setExtending(null)}
        onSaved={() => {
          load();
          router.refresh();
        }}
        target={extending}
      />
    </section>
  );
}
