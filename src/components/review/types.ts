import type { CheckKind, FindingOrigin, FindingStatus, RuleType, Severity } from "@/lib/types";

export const DISMISS_REASONS = [
  "Not applicable to this channel",
  "Disclosure is present elsewhere",
  "Acceptable in context",
  "Other",
] as const;

export const SAVED_REPLIES = [
  "Please apply the suggested fixes",
  "Add the required disclosure",
  "Rates must match the current offer",
] as const;

/** What a finding card needs, as plain data for the browser. */
export type FindingView = {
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
  /** A short line about how it relates to the last review. */
  history: string | null;
  checkKind: CheckKind;
  /** Reviewers' notes on a code-checked rule, one line each. */
  guidance: string[];
};

export type DiffPart = { value: string; added?: boolean; removed?: boolean };

export type ReReview = {
  /** Version numbers compared. Equal when the ad came back without an edit. */
  fromVersion: number;
  toVersion: number;
  /** Why it is back in the queue. */
  why: string | null;
  diff: DiffPart[];
  /** Ids of current findings. */
  stillOpen: string[];
  added: string[];
  dismissedEarlier: string[];
  /** Findings from the last review that are gone. */
  fixed: FindingView[];
  /** From the last review, not flagged again, but the check can't confirm they are fixed. */
  unconfirmed: FindingView[];
};

export type RuleOption = { id: string; name: string; type: RuleType };
