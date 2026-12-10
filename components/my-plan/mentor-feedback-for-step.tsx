"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { TextArea } from "@/components/admin/admin-ui";
import type { StepFeedback } from "@/lib/mentoring/mentor-records-model";

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Feedback the mentee's mentor left on this step. Renders nothing until there is some. */
export function MentorFeedbackForStep({ assignmentStepId, leading = false }: { assignmentStepId?: string; leading?: boolean }) {
  const replyId = useId();
  const [feedback, setFeedback] = useState<StepFeedback[]>([]);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    if (!assignmentStepId) return [];
    const response = await fetch(`/api/mentor/step-feedback?assignmentStepId=${encodeURIComponent(assignmentStepId)}`);
    const body = (response.ok ? await response.json() : { feedback: [] }) as { feedback?: StepFeedback[] };
    return body.feedback ?? [];
  }, [assignmentStepId]);

  useEffect(() => {
    let cancelled = false;
    void load()
      .then((items) => {
        if (!cancelled) setFeedback(items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function sendReply() {
    if (!assignmentStepId) return;
    setSending(true);
    const response = await fetch("/api/mentor/step-feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assignmentStepId, body: reply.trim() }),
    }).catch(() => null);
    setSending(false);
    if (!response?.ok) {
      const body = (await response?.json().catch(() => null)) as { error?: string } | null;
      toast.error(body?.error ?? "Your reply didn't send. Try again.");
      return;
    }
    setReply("");
    toast.success("Reply sent to your mentor.");
    setFeedback(await load().catch(() => feedback));
  }

  if (feedback.length === 0) return null;
  return (
    <section className={`${leading ? "" : "mt-6 "}flex max-w-[680px] flex-col gap-3 rounded-[14px] border border-blue bg-white p-[18px]`}>
      <h2 className="text-xl font-extrabold text-ink">{leading ? "What your mentor asked" : "From your mentor"}</h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {feedback.map((item) => (
          <li className="rounded-[10px] bg-bg p-3" key={item.id}>
            <p className="text-[13px] text-muted">
              {item.authorName}, {shortDate(item.createdAt)}
            </p>
            <p className="whitespace-pre-wrap text-[15px] text-ink-2">{item.body}</p>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2">
        <label className="text-sm font-bold text-ink" htmlFor={replyId}>
          Reply
        </label>
        <TextArea
          id={replyId}
          onChange={(event) => setReply(event.target.value)}
          placeholder="Answer your mentor or ask a question"
          rows={3}
          value={reply}
        />
        <button
          className="btn-secondary self-start"
          disabled={sending || reply.trim().length < 3}
          onClick={() => void sendReply()}
          type="button"
        >
          {sending ? "Sending…" : "Send reply"}
        </button>
      </div>
    </section>
  );
}
