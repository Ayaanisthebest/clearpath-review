import type { ReactNode } from "react";
import {
  MIN_TIMED_DECISIONS,
  QUALITY_WINDOW_DAYS,
  type Quality,
  type ReviewerProgress,
  type TimeToDecide,
} from "@/lib/reviewer-stats";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Approvals that came back, and how often findings were dismissed. Shown next to any pace number. */
export function qualityLines(quality: Quality): { reopened: string; dismissed: string } {
  const why = quality.reopenReasons.map(({ reason, count }) => `${count} ${reason}`).join(", ");
  return {
    reopened:
      quality.approvals === 0
        ? "No approvals yet"
        : `${quality.reopened} of ${plural(quality.approvals, "approval")} reopened${why ? ` (${why})` : ""}`,
    dismissed:
      quality.findingsDecided === 0
        ? "No findings answered yet"
        : `${Math.round((quality.findingsDismissed / quality.findingsDecided) * 100)}% of findings dismissed (${quality.findingsDismissed} of ${quality.findingsDecided})`,
  };
}

/** "Not enough data yet" until there are enough real decisions to take a median of. */
export function decideTime({ timed, medianMinutes }: TimeToDecide): { value: string; note: string } {
  if (medianMinutes === null) {
    return { value: "Not enough data yet", note: `${timed} of the ${MIN_TIMED_DECISIONS} timed decisions needed` };
  }
  const value = medianMinutes < 1 ? "Under 1" : medianMinutes.toFixed(medianMinutes < 10 ? 1 : 0);
  return { value, note: `From ${plural(timed, "decision")} in the last ${QUALITY_WINDOW_DAYS} days` };
}

function Block({ title, className = "", children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <div className={`min-w-0 border-line px-4 py-3 ${className}`}>
      <h3 className="text-sm font-medium text-muted">{title}</h3>
      {children}
    </div>
  );
}

/** The signed-in reviewer's own progress. Nothing here compares one reviewer with another. */
export function ProgressStrip({ progress }: { progress: ReviewerProgress }) {
  const { decisionsToday, decisionsThisWeek, clearedToday, waitingAtStart, clearedFromStart } = progress;
  const quality = qualityLines(progress.quality);
  const time = decideTime(progress.timeToDecide);
  return (
    <section
      aria-label="Your progress"
      className="grid grid-cols-2 rounded-lg border border-line bg-surface lg:grid-cols-4"
    >
      <Block title="Your decisions">
        <p className="mt-0.5 text-ink">
          <span className="text-2xl font-semibold tabular-nums">{decisionsToday}</span> today
          <span className="block text-sm text-muted">{decisionsThisWeek} this week</span>
        </p>
      </Block>
      <Block title="Cleared from the queue today" className="border-l">
        <p className="mt-0.5 text-ink">
          <span className="text-2xl font-semibold tabular-nums">{clearedToday}</span> {clearedToday === 1 ? "ad" : "ads"}
        </p>
        {waitingAtStart > 0 ? (
          <>
            <div
              role="progressbar"
              aria-label="Ads waiting at the start of today that you have cleared"
              aria-valuemin={0}
              aria-valuemax={waitingAtStart}
              aria-valuenow={clearedFromStart}
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-subtle"
            >
              <div className="h-full bg-accent" style={{ width: `${(clearedFromStart / waitingAtStart) * 100}%` }} />
            </div>
            <p className="mt-1 text-sm text-muted">
              {clearedFromStart} of the {waitingAtStart} waiting at the start of the day
            </p>
          </>
        ) : (
          <p className="mt-1 text-sm text-muted">Nothing was waiting at the start of the day.</p>
        )}
      </Block>
      <Block title="Median minutes from opening to decision" className="border-t lg:border-l lg:border-t-0">
        <p className="mt-0.5 text-ink">
          <span className={`font-semibold tabular-nums ${progress.timeToDecide.medianMinutes === null ? "text-sm" : "text-2xl"}`}>
            {time.value}
          </span>
        </p>
        <p className="mt-1 text-xs text-muted">{time.note}. Computed from this workspace&apos;s data.</p>
      </Block>
      <Block title={`Quality, last ${QUALITY_WINDOW_DAYS} days`} className="border-l border-t lg:border-t-0">
        <p className="mt-0.5 text-sm text-ink">{quality.reopened}</p>
        <p className="mt-1 text-sm text-ink">{quality.dismissed}</p>
        <p className="mt-1 text-xs text-muted">Reopenings after an offer change are left out. Days are UTC.</p>
      </Block>
    </section>
  );
}
