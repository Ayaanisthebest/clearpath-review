import type { FindingOrigin, FindingStatus, RuleType, Severity } from "@/lib/types";

/** What a finding card shows. Plain data, so it can be passed to client components. */
export type FindingCardData = {
  id: string;
  ruleName: string;
  ruleType: RuleType;
  citation: string;
  sourceUrl: string | null;
  statusNote: string | null;
  severity: Severity;
  status: FindingStatus;
  origin: FindingOrigin;
  quote: string;
  missingElement: string | null;
  reason: string;
  suggestedFix: string | null;
  dismissReason: string | null;
  leftForReviewer: boolean;
  /** Reviewers' notes on a code-checked rule, one line each. */
  guidance: string[];
};
