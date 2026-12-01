"use client";

import { differenceInCalendarDays, format } from "date-fns";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AssignWorkWizard } from "@/components/manager/assign-work-wizard";
import { AssignedWorkList } from "@/components/manager/assigned-work-list";
import { HiringBriefEditor } from "@/components/manager/hiring-brief-editor";
import { ManagerCoachingNotes } from "@/components/manager/manager-coaching-notes";
import { ManagerPlanAssignPanel } from "@/components/manager/manager-plan-assign-panel";
import { ManagerReassignMentor } from "@/components/manager/manager-reassign-mentor";
import { ScheduleOneOnOne } from "@/components/manager/schedule-one-on-one";
import type { UpcomingOneOnOne } from "@/lib/manager/one-on-ones";
import { MentorNotesForManager } from "@/components/manager/mentor-notes-for-manager";
import { PersonRecordWorkbench } from "@/components/record/person-record-workbench";
import { ProgramHistoryPanel } from "@/components/programs/program-history-panel";
import { SimTrendChart } from "@/components/manager/sim-trend-chart";
import { Drawer } from "@/components/ui/drawer";
import { ScoreBar } from "@/components/ui/bars";
import { Stamp, type StampState } from "@/components/ui/stamp";
import { StatusPill, type StatusTone } from "@/components/ui/status-pill";
import { Tag } from "@/components/ui/tag";
import { currentQuarter } from "@/lib/development/plan-utils";
import type { AssignedWorkItem } from "@/lib/manager/assigned-work";
import { stepKindLabel } from "@/lib/programs/step-kinds";
import type { CertSummary, CohortBenchmark, QuarterlyAlert, SimTrend } from "@/lib/manager/growth-insights";
import { managerSectionHref } from "@/lib/manager/manager-routes";
import type { SeCoachingSummary } from "@/lib/manager/se-coaching-summary";
import { READINESS_TARGET, buildGates, rampWeekFor, type TeamMember } from "@/lib/manager/team-status";
import { TeamStatusTag } from "@/components/manager/team-member-bits";
import type {
  ActivityLog,
  Challenge,
  ChallengeSubmission,
  CoachingCard,
  DevelopmentPlan,
  PlanStep,
  Profile,
  SimulationAssignment,
  UserPlan,
} from "@/lib/types";
import { initials } from "@/lib/utils";
import { isPastDue, parseDateOnly } from "@/lib/utils/date-only";

export type SeManagerSnapshot = {
  profile: Profile;
  plan?: UserPlan;
  developmentPlan?: DevelopmentPlan | null;
  mentor?: Profile;
  submissions: ChallengeSubmission[];
  coachingCards: CoachingCard[];
  simulations: SimulationAssignment[];
  activity: ActivityLog[];
  openReviewCount: number;
  coaching: SeCoachingSummary;
  simTrend: SimTrend;
  cohortBenchmark: CohortBenchmark | null;
  quarterlyAlert: QuarterlyAlert | null;
  certSummary: CertSummary;
  managerNotes: string;
  mentorNotes?: { mentorName: string; notes: string; updatedAt: string } | null;
  /** Approved certification types; lets the workbench rebuild the coaching summary client-side. */
  approvedCerts?: string[];
};

function sentence(value: string) {
  const text = value.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function shortDate(iso: string) {
  return format(parseDateOnly(iso), "EEE, MMM d");
}

/** "Today", "1 day", "4 days". */
function ageLabel(iso: string, now: number) {
  const days = Math.max(0, differenceInCalendarDays(now, new Date(iso)));
  if (days === 0) return "Today";
  return `${days} ${days === 1 ? "day" : "days"}`;
}

function scoreTone(score: number) {
  if (score < 60) return "text-danger";
  if (score < 70) return "text-warning";
  return "text-blue";
}

function stepStatus(step: PlanStep) {
  if (step.status === "reviewed" || step.status === "completed") return <StatusPill tone="success">Validated</StatusPill>;
  if (step.status === "under_review") return <StatusPill tone="warning">Mentor endorsed</StatusPill>;
  if (step.status === "submitted") return <StatusPill tone="warning">Needs your sign-off</StatusPill>;
  if (step.status === "in_progress") return <StatusPill tone="blue">In progress</StatusPill>;
  return <StatusPill tone="neutral">Not started</StatusPill>;
}

type StatKey = "open" | "done" | "week" | "overdue";

/** "1 day", "12 days": counted on calendar dates, the same way everywhere on this panel. */
function daysLate(dueDate: string, now: number) {
  const days = differenceInCalendarDays(now, parseDateOnly(dueDate));
  return `${days} day${days === 1 ? "" : "s"}`;
}

const STAT_TITLES: Record<StatKey, string> = {
  open: "Open work",
  done: "Done",
  week: "Due this week",
  overdue: "Overdue",
};

function StepRow({ step, number, late, now }: { step: PlanStep; number?: number; late: boolean; now: number }) {
  return (
    <li className={`flex items-start gap-3 border-b border-divider px-4 py-3 last:border-b-0 ${late ? "bg-danger-soft" : ""}`}>
      {number ? <span className="num w-6 shrink-0 pt-px text-[13px] font-bold text-muted">{number}</span> : null}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="block text-sm font-bold text-ink">{step.title}</span>
        <span className="text-[13px] text-muted">
          {step.isSegmentGate ? "Stage gate, you sign off" : stepKindLabel(step.type)}
          {step.isSegmentGate ? ", unlocks the next stage" : ""}
          {step.dueDate ? (
            <span className={late ? "font-bold text-danger" : ""}>
              {" "}
              · {late ? `${daysLate(step.dueDate, now)} overdue, was due ${shortDate(step.dueDate)}` : `due ${shortDate(step.dueDate)}`}
            </span>
          ) : null}
        </span>
      </span>
      <span className="shrink-0">{stepStatus(step)}</span>
    </li>
  );
}

function certStatus(status: string) {
  if (status === "approved") return <StatusPill tone="success">Cleared</StatusPill>;
  if (status === "submitted") return <StatusPill tone="warning">Ready for review</StatusPill>;
  if (status === "in_progress") return <StatusPill tone="blue">In progress</StatusPill>;
  return <StatusPill tone="neutral">Not yet</StatusPill>;
}

const STEP_DONE = new Set(["reviewed", "completed"]);

const GATE_CAPTION: Record<StampState, string> = {
  earned: "cleared",
  ready: "ready for review",
  partial: "in progress",
  none: "not yet",
};

const HEALTH_TONE: Record<SeCoachingSummary["health"], StatusTone> = {
  on_track: "success",
  waiting_on_se: "blue",
  coach_now: "warning",
  stalled: "warning",
  at_risk: "danger",
};

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  // The first section sits right under the column label, so it needs no divider above it.
  return (
    <section className="flex flex-col gap-3 border-t border-divider pt-5 first-of-type:border-t-0 first-of-type:pt-0">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="label-caps">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function LineList({ children }: { children: ReactNode }) {
  return <ul className="overflow-hidden rounded-[14px] border border-line bg-white shadow-[var(--shadow-card)]">{children}</ul>;
}

function LineRow({ children }: { children: ReactNode }) {
  return <li className="flex items-start justify-between gap-3 border-b border-divider px-4 py-3 last:border-b-0">{children}</li>;
}

/** Small muted kind label above a row title ("Challenge", "Sim card"). */
function Kind({ children }: { children: ReactNode }) {
  return <span className="block text-[13px] text-muted">{children}</span>;
}

type LabInteraction = { id: string; personName: string; query: string; createdAt: string };
type EngagementRow = { seName: string; accountName: string; eventType: string; resourceLabel: string; createdAt: string };

/** ISC Lab and buyer engagement, filtered to this SE (moved here from the old Command Center). */
function FieldActivity({ fullName }: { fullName: string }) {
  const [lab, setLab] = useState<LabInteraction[] | null>(null);
  const [engagement, setEngagement] = useState<EngagementRow[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/manager/isc-lab-stats")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { interactions?: LabInteraction[] } | null) => {
        if (!cancelled) setLab((body?.interactions ?? []).filter((row) => row.personName === fullName));
      })
      .catch(() => !cancelled && setLab([]));
    void fetch("/api/engagement/team?days=14")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { rows?: EngagementRow[] } | null) => {
        if (!cancelled) setEngagement((body?.rows ?? []).filter((row) => row.seName === fullName));
      })
      .catch(() => !cancelled && setEngagement([]));
    return () => {
      cancelled = true;
    };
  }, [fullName]);

  if (lab === null || engagement === null) {
    return <p className="text-sm text-muted">Loading field activity</p>;
  }
  if (lab.length === 0 && engagement.length === 0) {
    return <p className="text-sm text-muted">No ISC Lab sessions or buyer engagement recorded recently.</p>;
  }
  return (
    <LineList>
      {lab.slice(0, 3).map((row) => (
        <LineRow key={`lab-${row.id}`}>
          <span className="min-w-0">
            <Kind>ISC Lab</Kind>
            <span className="block truncate text-sm text-ink">{row.query}</span>
          </span>
          <span className="shrink-0 text-[13px] text-muted">{shortDate(row.createdAt)}</span>
        </LineRow>
      ))}
      {engagement.slice(0, 3).map((row, index) => (
        <LineRow key={`eng-${index}-${row.createdAt}`}>
          <span className="min-w-0">
            <Kind>{sentence(row.eventType)}</Kind>
            <span className="block truncate text-sm text-ink">
              {row.accountName}, {row.resourceLabel}
            </span>
          </span>
          <span className="shrink-0 text-[13px] text-muted">{shortDate(row.createdAt)}</span>
        </LineRow>
      ))}
    </LineList>
  );
}

/** Where to open the profile: at the plan form ("Assign a plan") or straight into Schedule 1:1. */
export type ProfileFocus = "plan" | "one_on_one";

/** SE detail as a workbench (focus trap, Esc, focus return). */
export function ManagerSeDetailPanel({
  snapshot,
  challenges,
  plans,
  mentors,
  member,
  focus,
  openWorkId = null,
  onClose,
}: {
  snapshot: SeManagerSnapshot;
  /** The same row the Today and Team lists show, so the status here matches theirs. */
  member?: TeamMember;
  challenges: Challenge[];
  profiles: Profile[];
  plans: UserPlan[];
  mentors: Profile[];
  /** Full manager org — enables Assign to all SEs. */
  teamAssignees?: Profile[];
  /** Must be stable (useCallback): the drawer re-runs its focus trap when it changes. */
  onClose: () => void;
  focus?: ProfileFocus;
  /** An assignment to open on arrival, from a notification link (?work=). */
  openWorkId?: string | null;
}) {
  const {
    profile,
    plan,
    developmentPlan,
    submissions,
    coachingCards,
    activity,
    openReviewCount,
    coaching,
    simTrend,
    cohortBenchmark,
    quarterlyAlert,
    certSummary,
    managerNotes,
    mentorNotes,
    mentor,
  } = snapshot;

  const [now] = useState(() => Date.now());
  const [schedulingOneOnOne, setSchedulingOneOnOne] = useState(focus === "one_on_one");
  // "Assign a plan" opens the plan form in its own workbench, so nothing has to be scrolled to.
  const [assigningPlan, setAssigningPlan] = useState(focus === "plan");
  const [viewingRecord, setViewingRecord] = useState(false);
  const closeRecord = useCallback(() => setViewingRecord(false), []);
  const steps = [...(plan?.steps ?? [])].sort((a, b) => a.order - b.order);
  const gates = buildGates(certSummary);
  const isOverdue = (step: PlanStep) =>
    Boolean(step.dueDate) &&
    isPastDue(step.dueDate!, now) &&
    !["reviewed", "completed", "submitted", "under_review"].includes(step.status);
  const doneSteps = steps.filter((step) => STEP_DONE.has(step.status));
  const remainingSteps = steps.filter((step) => !STEP_DONE.has(step.status));
  const overdueSteps = steps.filter(isOverdue);
  const nextStep = remainingSteps[0];
  const pendingSubmissions = submissions.filter((item) => item.status === "submitted");
  const pendingCards = coachingCards.filter((card) => card.managerReviewStatus === "pending" && !card.isPractice);
  const awaitingSteps = steps.filter((step) => step.status === "submitted" || step.status === "under_review");
  const sentBackCards = coachingCards.filter((card) => card.managerReviewStatus === "needs_revision");
  const sentBackSubmissions = submissions.filter((item) => item.status === "in_progress" && item.managerFeedback);
  const rampWeek = rampWeekFor(plan, now);
  const subline = rampWeek !== null ? `${profile.level} new hire, week ${rampWeek}` : profile.level;

  const router = useRouter();
  const [assigning, setAssigning] = useState(false);
  const [work, setWork] = useState<AssignedWorkItem[] | null>(null);
  const reloadWork = useCallback(() => {
    void fetch(`/api/manager/assigned-work?userId=${profile.id}`)
      .then((response) => (response.ok ? response.json() : { items: [] }))
      .then((body: { items?: AssignedWorkItem[] }) => setWork(body.items ?? []))
      .catch(() => setWork([]));
  }, [profile.id]);
  useEffect(() => {
    reloadWork();
  }, [reloadWork]);
  const [oneOnOnes, setOneOnOnes] = useState<UpcomingOneOnOne[]>([]);
  const reloadOneOnOnes = useCallback(() => {
    void fetch(`/api/manager/one-on-ones?userId=${profile.id}`)
      .then((response) => (response.ok ? response.json() : { upcoming: [] }))
      .then((body: { upcoming?: UpcomingOneOnOne[] }) => setOneOnOnes(body.upcoming ?? []))
      .catch(() => setOneOnOnes([]));
  }, [profile.id]);
  useEffect(() => {
    reloadOneOnOnes();
  }, [reloadOneOnOnes]);
  const nextOneOnOne = oneOnOnes[0];

  const weekAhead = format(new Date(now + 7 * 86_400_000), "yyyy-MM-dd");
  const open = (work ?? []).filter((item) => item.state !== "done");
  const overdue = open.filter((item) => item.state === "overdue").length;
  const attention: string[] = [];
  if (overdueSteps.length) {
    const oldest = [...overdueSteps].sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))[0]!;
    attention.push(
      `${overdueSteps.length} of ${steps.length} onboarding steps overdue, the oldest by ${daysLate(oldest.dueDate!, now)}.`,
    );
  }
  if (coaching.lastActiveDays !== null && coaching.lastActiveDays >= 14) {
    attention.push(`No activity in the platform for ${coaching.lastActiveDays} days.`);
  }
  if (overdue) attention.push(`${overdue} assigned item${overdue === 1 ? " is" : "s are"} past due.`);
  // The counters cover everything on their plate: onboarding steps plus work assigned on top of them.
  const isDueThisWeek = (dueDate: string | null | undefined) => Boolean(dueDate) && dueDate! <= weekAhead;
  // Each counter opens the steps and work behind it, so a manager can see what "4 overdue" is.
  const statItems: Record<StatKey, { steps: PlanStep[]; work: AssignedWorkItem[] }> = {
    open: { steps: remainingSteps, work: open },
    done: { steps: doneSteps, work: (work ?? []).filter((item) => item.state === "done") },
    week: {
      steps: remainingSteps.filter((step) => !isOverdue(step) && isDueThisWeek(step.dueDate)),
      work: open.filter((item) => item.state !== "overdue" && isDueThisWeek(item.dueDate)),
    },
    overdue: { steps: overdueSteps, work: open.filter((item) => item.state === "overdue") },
  };
  const overdueTotal = statItems.overdue.steps.length + statItems.overdue.work.length;
  const stats: Array<{ key: StatKey; label: string; tone: string }> = [
    { key: "open", label: "Open", tone: "text-blue" },
    { key: "done", label: "Done", tone: "text-success" },
    { key: "week", label: "Due this week", tone: "text-blue" },
    { key: "overdue", label: "Overdue", tone: overdueTotal ? "text-danger" : "text-blue" },
  ];
  const [statView, setStatView] = useState<StatKey | null>(null);
  const closeStatView = useCallback(() => setStatView(null), []);

  return (
    <Drawer
      footer={
        <>
          <button
            className="btn-primary"
            onClick={() => setSchedulingOneOnOne(true)}
            type="button"
          >
            Schedule 1:1
          </button>
          <button
            className="btn-secondary"
            onClick={() => {
              void navigator.clipboard
                .writeText(coaching.talkingPoints.join("\n"))
                .then(() => toast.success("Talking points copied"))
                .catch(() => toast.error("Couldn't copy to the clipboard"));
            }}
            type="button"
          >
            Copy talking points
          </button>
        </>
      }
      mainLabel="Overview"
      onClose={onClose}
      open
      side={
        <>
          <Section title="Mentor and notes">
            <HiringBriefEditor mentorName={mentor?.fullName ?? null} seName={profile.fullName} seUserId={profile.id} />
            {plan ? (
              <ManagerReassignMentor
                assignmentId={plan.id}
                currentMentorId={plan.mentorId}
                mentors={mentors.filter((candidate) => candidate.id !== profile.id)}
                seName={profile.fullName}
              />
            ) : null}
            {mentorNotes ? (
              <MentorNotesForManager
                mentorName={mentorNotes.mentorName}
                notes={mentorNotes.notes}
                updatedAt={mentorNotes.updatedAt}
              />
            ) : null}
            <ManagerCoachingNotes initialNotes={managerNotes} seUserId={profile.id} />
          </Section>

          <Section title="Programs and history">
            <ProgramHistoryPanel personId={profile.id} personName={profile.fullName} />
          </Section>

          <Section title="Certification gates">
            <LineList>
              {gates.map((gate) => {
                const status = certSummary.items.find((item) => item.type === gate.id)?.status ?? "not_started";
                return (
                  <LineRow key={gate.id}>
                    <span className="flex min-w-0 items-center gap-3">
                      <Stamp label={`${gate.label}: ${GATE_CAPTION[gate.state]}`} size={24} state={gate.state} />
                      <span className="text-sm font-bold text-ink">{gate.label}</span>
                    </span>
                    {certStatus(status)}
                  </LineRow>
                );
              })}
            </LineList>
            <p className="text-sm">
              {certSummary.nextGateLabel ? (
                <>
                  Next gate: <span className="font-bold text-ink">{certSummary.nextGateLabel}</span>.
                </>
              ) : (
                "Every gate for this level is cleared."
              )}
            </p>
            {member?.newStarter ? (
              <p className="text-sm text-muted">Readiness for the next level is scored after their first 30 days.</p>
            ) : coaching.careerReadiness !== null ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm">
                  <span className={`num font-bold ${scoreTone(coaching.careerReadiness)}`}>{coaching.careerReadiness}%</span>{" "}
                  ready for the next level.
                </p>
                <ScoreBar target={READINESS_TARGET} value={coaching.careerReadiness} />
              </div>
            ) : null}
          </Section>

          <Section title="Simulation trend">
            <SimTrendChart trend={simTrend} />
            {cohortBenchmark ? (
              <div className="flex flex-col gap-1 text-sm">
                <p>{cohortBenchmark.simComparisonLabel}</p>
                <p>{cohortBenchmark.onboardingComparisonLabel}</p>
              </div>
            ) : null}
            {coaching.topGaps.length > 0 ? (
              <div className="flex flex-col gap-2">
                <span className="text-[13px] text-muted">Biggest gaps</span>
                <div className="flex flex-wrap gap-1.5">
                  {coaching.topGaps.map((gap) => (
                    <Tag key={gap} tone="warning">
                      {gap}
                    </Tag>
                  ))}
                </div>
              </div>
            ) : null}
          </Section>

          <Section
            action={
              <Link className="link text-sm" href={`/development?profile=${profile.id}`}>
                Open plan
              </Link>
            }
            title="Development goals"
          >
            {quarterlyAlert && quarterlyAlert.pendingGoals > 0 ? (
              <p className="flex flex-col gap-1 text-sm">
                <StatusPill tone={quarterlyAlert.overdue ? "danger" : "warning"}>
                  {quarterlyAlert.overdue ? "Overdue" : "Due soon"}
                </StatusPill>
                <span>{quarterlyAlert.label}</span>
              </p>
            ) : null}
            {developmentPlan && developmentPlan.goals.length > 0 ? (
              <LineList>
                {developmentPlan.goals.map((goal) => {
                  const quarter = currentQuarter();
                  const review = goal.quarterlyReviews.find(
                    (item) => item.quarter === quarter && item.year === developmentPlan.year,
                  );
                  const onTrack = goal.overallStatus === "on_track" || goal.overallStatus === "achieved";
                  return (
                    <LineRow key={goal.id}>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-ink">{goal.title}</span>
                        {review ? (
                          <span className="block text-[13px] text-muted">
                            {quarter} review {review.status.replaceAll("_", " ")}
                            {review.dueDate ? `, due ${shortDate(review.dueDate)}` : ""}
                          </span>
                        ) : null}
                      </span>
                      <StatusPill tone={onTrack ? "success" : "warning"}>{sentence(goal.overallStatus)}</StatusPill>
                    </LineRow>
                  );
                })}
              </LineList>
            ) : (
              <p className="text-sm">No development plan yet.</p>
            )}
          </Section>


          <Section title="Field activity">
            <FieldActivity fullName={profile.fullName} />
          </Section>

          <Section title="Recent activity">
            {activity.length > 0 ? (
              <LineList>
                {activity.slice(0, 10).map((item) => (
                  <LineRow key={item.id}>
                    <span className="text-sm text-ink">{item.title}</span>
                    <span className="shrink-0 text-[13px] text-muted">{shortDate(item.createdAt)}</span>
                  </LineRow>
                ))}
              </LineList>
            ) : (
              <p className="text-sm">No activity recorded yet.</p>
            )}
          </Section>
        </>
      }
      sideLabel="Profile"
      title={
        <span className="flex items-center gap-3.5">
          <span
            aria-hidden
            className="grid h-[44px] w-[44px] shrink-0 place-items-center rounded-full bg-blue-soft text-[15px] font-bold text-blue"
          >
            {initials(profile.fullName)}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="text-[28px] leading-[1.1] font-extrabold tracking-[-0.02em] text-ink">{profile.fullName}</span>
            <span className="text-sm font-normal tracking-normal text-muted">{subline}</span>
          </span>
          <button className="btn-secondary shrink-0 self-center" onClick={() => setViewingRecord(true)} type="button">
            Record
          </button>
        </span>
      }
    >
      <>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {member ? (
            <TeamStatusTag status={member.status} />
          ) : (
            <StatusPill tone={HEALTH_TONE[coaching.health]}>{coaching.healthLabel}</StatusPill>
          )}
          {member?.reason ? <span className="text-[13px] text-ink-2">{member.reason}</span> : null}
          <span className="text-[13px] text-muted">{coaching.lastActiveLabel}</span>
          {nextOneOnOne ? (
            <span className="text-[13px] font-semibold text-blue">
              Next 1:1 {nextOneOnOne.label} · {nextOneOnOne.minutes} min{nextOneOnOne.mentorInvited ? " · mentor invited" : ""}
            </span>
          ) : null}
          <a className="link min-w-0 truncate text-[13px]" href={`mailto:${profile.email}`}>
            {profile.email}
          </a>
        </div>

        {attention.length ? (
          <div className="flex flex-col gap-3 rounded-[14px] border border-danger bg-danger-soft px-4 py-3" role="alert">
            <p className="font-bold text-danger">Needs your attention</p>
            <ul className="flex flex-col gap-1 text-sm text-ink">
              {attention.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {overdueTotal ? (
                <button className="link text-sm font-bold" onClick={() => setStatView("overdue")} type="button">
                  See the {overdueTotal} overdue
                </button>
              ) : null}
              <p className="text-[13px] text-muted">Schedule a 1:1 below, or move the dates if the plan no longer fits.</p>
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-4 overflow-hidden rounded-[14px] border border-line bg-white">
          {stats.map((stat) => {
            const count = statItems[stat.key].steps.length + statItems[stat.key].work.length;
            return (
              <button
                aria-label={`${stat.label}: ${work ? count : "loading"}. Show them`}
                className="flex flex-col gap-1.5 border-r border-divider px-3 py-3 text-left last:border-r-0 hover:bg-blue-soft disabled:hover:bg-white"
                disabled={!work}
                key={stat.key}
                onClick={() => setStatView(stat.key)}
                type="button"
              >
                <span className="label-caps whitespace-nowrap">{stat.label}</span>
                <span className={`num text-[24px] leading-none font-extrabold tracking-[-0.03em] ${stat.tone}`}>
                  {work ? count : "…"}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line bg-white px-4 py-3 shadow-[var(--shadow-card)]">
          <p className="min-w-0 flex-1 text-sm text-ink">
            <span className="font-bold">Suggested next: </span>
            {coaching.talkingPoints[0] ?? coaching.storyLine}
          </p>
          {!plan && member?.action?.kind === "assign_plan" ? (
            <button
              className="btn-primary"
              onClick={() => setAssigningPlan(true)}
              type="button"
            >
              Assign a plan
            </button>
          ) : !assigning ? (
            <button className="btn-primary" onClick={() => setAssigning(true)} type="button">
              Assign work
            </button>
          ) : null}
        </div>

        {assigningPlan && !plan ? (
          <Drawer
            eyebrow={`Onboarding plan · ${profile.fullName}`}
            onClose={() => setAssigningPlan(false)}
            open
            size="form"
            title="Assign a plan"
          >
            <ManagerPlanAssignPanel
              assignees={[profile]}
              compact
              defaultUserId={profile.id}
              mentors={mentors}
              onAssigned={() => setAssigningPlan(false)}
              plans={plans}
            />
          </Drawer>
        ) : null}

        {schedulingOneOnOne ? (
          <ScheduleOneOnOne
            mentor={mentor}
            onClose={() => setSchedulingOneOnOne(false)}
            onScheduled={reloadOneOnOnes}
            profile={profile}
            talkingPoints={coaching.talkingPoints}
          />
        ) : null}

        {viewingRecord ? (
          <PersonRecordWorkbench onClose={closeRecord} personName={profile.fullName} userId={profile.id} />
        ) : null}

        {assigning ? (
          <AssignWorkWizard
            defaultPersonId={profile.id}
            onAssigned={() => {
              setAssigning(false);
              reloadWork();
              router.refresh();
            }}
            onCancel={() => setAssigning(false)}
          />
        ) : null}

        {statView ? (
          <Drawer
            eyebrow={profile.fullName}
            onClose={closeStatView}
            open
            size="form"
            title={STAT_TITLES[statView]}
          >
            {statItems[statView].steps.length === 0 && statItems[statView].work.length === 0 ? (
              <p className="text-sm">Nothing here.</p>
            ) : null}
            {statItems[statView].steps.length ? (
              <Section title={plan ? `Onboarding steps · ${plan.name}` : "Onboarding steps"}>
                <ol className="overflow-hidden rounded-[14px] border border-line bg-white shadow-[var(--shadow-card)]">
                  {statItems[statView].steps.map((step) => (
                    <StepRow key={step.id} late={isOverdue(step)} now={now} number={steps.indexOf(step) + 1} step={step} />
                  ))}
                </ol>
              </Section>
            ) : null}
            {statItems[statView].work.length ? (
              <Section title="Assigned work">
                <AssignedWorkList items={statItems[statView].work} onChanged={reloadWork} />
              </Section>
            ) : null}
          </Drawer>
        ) : null}

          <div className="scroll-mt-4" id="profile-onboarding-steps" />
          <Section title="Onboarding steps">
            {plan ? (
              <>
                <p className="text-sm">
                  <span className="font-bold text-ink">{plan.name}</span>
                  {plan.startDate ? (
                    <span className="text-muted">
                      {" "}
                      · {shortDate(plan.startDate)} to {plan.targetCompletion ? shortDate(plan.targetCompletion) : "no target date"}
                    </span>
                  ) : null}
                  {mentor ? (
                    <>
                      . Mentored by <span className="font-bold text-ink">{mentor.fullName}</span>.
                    </>
                  ) : null}
                </p>
                <p className="text-sm text-ink">
                  <span className="font-bold">
                    {doneSteps.length} of {steps.length} done
                  </span>
                  {overdueSteps.length ? <span className="font-bold text-danger"> · {overdueSteps.length} overdue</span> : null}
                  {nextStep ? <span className="text-muted"> · next: {nextStep.title}</span> : null}
                </p>
                {remainingSteps.length ? (
                  <ol className="overflow-hidden rounded-[14px] border border-line bg-white shadow-[var(--shadow-card)]">
                    {remainingSteps.map((step) => (
                      <StepRow key={step.id} late={isOverdue(step)} now={now} number={steps.indexOf(step) + 1} step={step} />
                    ))}
                  </ol>
                ) : (
                  <p className="text-sm">Every onboarding step is done.</p>
                )}
                {doneSteps.length ? (
                  <details className="text-sm">
                    <summary className="link cursor-pointer">Show {doneSteps.length} finished</summary>
                    <ul className="mt-2 flex flex-col gap-1 pl-1">
                      {doneSteps.map((step) => (
                        <li className="text-muted" key={step.id}>
                          ✓ {step.title}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </>
            ) : (
              <>
                <p className="text-sm">No onboarding plan assigned yet.</p>
                <button className="btn-primary self-start" onClick={() => setAssigningPlan(true)} type="button">
                  Assign a plan
                </button>
              </>
            )}
          </Section>

        <Section title="Assigned work">
          <p className="text-[13px] text-muted">Work you assigned on top of the onboarding plan.</p>
          <AssignedWorkList initialOpenId={openWorkId} items={work} onChanged={reloadWork} />
        </Section>

        {openReviewCount > 0 ? (
          <Section
            action={
              <Link className="link text-sm" href={managerSectionHref("inbox")}>
                Open inbox
              </Link>
            }
            title={`Waiting on you (${openReviewCount})`}
          >
            <LineList>
              {pendingSubmissions.map((submission) => (
                <LineRow key={submission.id}>
                  <span className="min-w-0">
                    <Kind>Challenge</Kind>
                    <span className="block font-bold text-ink">
                      {challenges.find((c) => c.id === submission.challengeId)?.title ?? "Challenge submission"}
                    </span>
                  </span>
                  {submission.submittedAt ? (
                    <span className="shrink-0 text-[13px] text-muted">{ageLabel(submission.submittedAt, now)}</span>
                  ) : null}
                </LineRow>
              ))}
              {pendingCards.map((card) => (
                <LineRow key={card.id}>
                  <span className="min-w-0">
                    <Kind>Sim card</Kind>
                    <span className="block font-bold text-ink">
                      {card.simulationContext?.persona ?? "Simulation coaching card"}
                    </span>
                  </span>
                  <span className={`num text-xl font-extrabold tracking-[-0.03em] ${scoreTone(card.score)}`}>
                    {card.score}
                  </span>
                </LineRow>
              ))}
              {awaitingSteps.map((step) => (
                <LineRow key={step.id}>
                  <span className="min-w-0">
                    <Kind>{step.isSegmentGate ? "Gate step" : "Plan step"}</Kind>
                    <span className="block font-bold text-ink">{step.title}</span>
                  </span>
                  {stepStatus(step)}
                </LineRow>
              ))}
              {certSummary.items
                .filter((cert) => cert.status === "submitted")
                .map((cert) => (
                  <LineRow key={cert.type}>
                    <span className="min-w-0">
                      <Kind>Certification gate</Kind>
                      <span className="block font-bold text-ink">{cert.label}</span>
                    </span>
                    {certStatus(cert.status)}
                  </LineRow>
                ))}
            </LineList>
          </Section>
        ) : null}

        {sentBackCards.length > 0 || sentBackSubmissions.length > 0 ? (
          <Section title="Sent back for changes">
            <LineList>
              {sentBackCards.map((card) => (
                <LineRow key={card.id}>
                  <span className="min-w-0">
                    <Kind>
                      Sim card, scored <span className={`num font-bold ${scoreTone(card.score)}`}>{card.score}</span>
                    </Kind>
                    <span className="block font-bold text-ink">{card.simulationContext?.persona ?? "Simulation"}</span>
                    {card.managerComments ? (
                      <span className="mt-1 line-clamp-3 block text-sm">{card.managerComments}</span>
                    ) : null}
                  </span>
                </LineRow>
              ))}
              {sentBackSubmissions.map((submission) => (
                <LineRow key={submission.id}>
                  <span className="min-w-0">
                    <Kind>Challenge</Kind>
                    <span className="block font-bold text-ink">
                      {challenges.find((c) => c.id === submission.challengeId)?.title ?? "Challenge"}
                    </span>
                    {submission.managerFeedback ? (
                      <span className="mt-1 line-clamp-3 block text-sm">{submission.managerFeedback}</span>
                    ) : null}
                  </span>
                </LineRow>
              ))}
            </LineList>
          </Section>
        ) : null}
      </>
    </Drawer>
  );
}
