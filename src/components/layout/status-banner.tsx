import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { getBallLabel, getNextStep, getStateLabel, hasTheBall, STATE_INFO } from "@/lib/labels";
import type { AssetState, Role } from "@/lib/types";

/**
 * Shown at the top of every ad page: the state, who has the ball, and the one primary
 * action. Pass the action button as `children`; its text is getPrimaryAction(state, role).
 */
export function StatusBanner({
  state,
  role,
  detail,
  children,
}: {
  state: AssetState;
  role: Role;
  /** Replaces the standard "what happens next" sentence. */
  detail?: ReactNode;
  children?: ReactNode;
}) {
  const ball = STATE_INFO[state].ball;
  const mine = hasTheBall(state, role);
  return (
    <section
      aria-label="Status"
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-8 gap-y-4 rounded-lg border px-5 py-4",
        ball === "nobody" && "border-positive-line bg-positive-soft",
        ball !== "nobody" && (mine ? "border-accent-line bg-accent-soft" : "border-line bg-surface"),
      )}
    >
      <div className="min-w-0">
        <p className="text-lg font-semibold text-ink">{getStateLabel(state, role)}</p>
        <p className="mt-0.5 max-w-prose text-sm text-ink">{detail ?? getNextStep(state, role)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <p className="text-sm text-muted">
          Who has the ball: <span className="font-medium text-ink">{mine ? "You" : getBallLabel(state)}</span>
        </p>
        {children}
      </div>
    </section>
  );
}
