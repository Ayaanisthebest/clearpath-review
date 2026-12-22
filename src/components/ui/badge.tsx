import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { getStateLabel, RISK_LABELS, SEVERITY_LABELS, STATE_INFO, hasTheBall } from "@/lib/labels";
import type { AssetState, Risk, Role, Severity } from "@/lib/types";

export type BadgeTone = "neutral" | "accent" | "high" | "medium" | "low" | "positive";

const TONES: Record<BadgeTone, string> = {
  neutral: "border-line bg-subtle text-muted",
  accent: "border-accent-line bg-accent-soft text-accent",
  high: "border-high-line bg-high-soft text-high",
  medium: "border-medium-line bg-medium-soft text-medium",
  low: "border-low-line bg-low-soft text-low",
  positive: "border-positive-line bg-positive-soft text-positive",
};

export function Badge({
  tone = "neutral",
  className,
  children,
}: {
  tone?: BadgeTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  return <Badge tone={severity}>{SEVERITY_LABELS[severity]}</Badge>;
}

export function RiskBadge({ risk }: { risk: Risk }) {
  return <Badge tone={risk}>{RISK_LABELS[risk]}</Badge>;
}

/** Accent when the viewer has to act, green when approved, grey while someone else has it. */
export function getStateTone(state: AssetState, role: Role): BadgeTone {
  if (STATE_INFO[state].ball === "nobody") return "positive";
  return hasTheBall(state, role) ? "accent" : "neutral";
}

export function StateBadge({ state, role }: { state: AssetState; role: Role }) {
  return <Badge tone={getStateTone(state, role)}>{getStateLabel(state, role)}</Badge>;
}

export function AffiliateBadge({ partnerName }: { partnerName: string }) {
  return <Badge>Affiliate: {partnerName}</Badge>;
}
