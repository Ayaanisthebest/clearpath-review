import type {
  AssetSource,
  AssetState,
  Channel,
  CheckKind,
  DecisionKind,
  FindingStatus,
  PartnerStatus,
  Product,
  Role,
  RuleType,
  Severity,
  FindingOrigin,
} from "@/lib/types";

/** Safe to import from client components. */

export type BallHolder = "submitter" | "reviewer" | "nobody";

type StateInfo = {
  submitterLabel: string;
  reviewerLabel: string;
  ball: BallHolder;
  /** Button text for whoever holds the ball. Null when nothing is left to do. */
  action: string | null;
  /** One line on what to do next, for the holder. */
  nextStep: string;
  /** One line for the side that is waiting. */
  waiting: string;
};

/** The state table in SPEC section 5. */
export const STATE_INFO: Record<AssetState, StateInfo> = {
  draft: {
    submitterLabel: "Draft: not submitted yet",
    reviewerLabel: "Draft: not submitted yet",
    ball: "submitter",
    action: "Submit to Compliance",
    nextStep: "Run the check, fix what you can, then submit to Compliance.",
    waiting: "The submitter is still working on this ad.",
  },
  with_compliance: {
    submitterLabel: "With Compliance",
    reviewerLabel: "Needs your review",
    ball: "reviewer",
    action: "Review",
    nextStep: "Go through the findings, then make a decision.",
    waiting: "Compliance is reviewing this ad. You don't need to do anything.",
  },
  changes_requested: {
    submitterLabel: "Waiting on you: changes requested",
    reviewerLabel: "Waiting on marketing",
    ball: "submitter",
    action: "Resubmit",
    nextStep: "Fix the open findings, then resubmit.",
    waiting: "Marketing is making the changes you asked for.",
  },
  fix_offered: {
    submitterLabel: "Waiting on you: accept the fix",
    reviewerLabel: "Waiting on marketing",
    ball: "submitter",
    action: "Accept fix and approve",
    nextStep: "Accept the reviewer's wording and the ad is approved right away.",
    waiting: "Marketing is deciding whether to accept your fix.",
  },
  approved: {
    submitterLabel: "Approved",
    reviewerLabel: "Approved",
    ball: "nobody",
    action: null,
    nextStep: "Approved for this exact version and use.",
    waiting: "Approved for this exact version and use.",
  },
  needs_re_review: {
    submitterLabel: "With Compliance: re-review",
    reviewerLabel: "Needs re-review",
    ball: "reviewer",
    action: "Review changes",
    nextStep: "Something changed since it was last reviewed. Check only what is different.",
    waiting: "Something changed since the last review, so Compliance is taking another look.",
  },
};

export function isReviewer(role: Role): boolean {
  return role === "reviewer";
}

/** The state label for the person looking at it. */
export function getStateLabel(state: AssetState, role: Role): string {
  return isReviewer(role) ? STATE_INFO[state].reviewerLabel : STATE_INFO[state].submitterLabel;
}

/** "Submitter", "Reviewer" or "Nobody". */
export function getBallLabel(state: AssetState): string {
  return { submitter: "Submitter", reviewer: "Reviewer", nobody: "Nobody" }[STATE_INFO[state].ball];
}

/** True when the current role is the one who has to act. */
export function hasTheBall(state: AssetState, role: Role): boolean {
  return STATE_INFO[state].ball === (isReviewer(role) ? "reviewer" : "submitter");
}

/** Text of the one primary button for this role, or null when this role has nothing to do. */
export function getPrimaryAction(state: AssetState, role: Role): string | null {
  return hasTheBall(state, role) ? STATE_INFO[state].action : null;
}

/** One sentence that tells this role what happens next. */
export function getNextStep(state: AssetState, role: Role): string {
  return hasTheBall(state, role) ? STATE_INFO[state].nextStep : STATE_INFO[state].waiting;
}

export const PRODUCT_LABELS: Record<Product, string> = {
  personal_loan: "Personal loan",
  credit_card: "Credit card",
  mortgage_prequal: "Mortgage prequalification",
};

export const CHANNEL_LABELS: Record<Channel, string> = {
  email: "Email",
  social: "Social",
  display: "Display",
  landing_page: "Landing page",
  search: "Search",
  direct_mail: "Direct mail",
  sms: "Text message",
  affiliate_listing: "Affiliate listing",
};

export const SEVERITY_LABELS: Record<Severity, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

export const RISK_LABELS: Record<Severity, string> = {
  high: "High risk",
  medium: "Medium risk",
  low: "Low risk",
};

export const ROLE_LABELS: Record<Role, string> = {
  marketer: "Marketer",
  affiliate: "Affiliate",
  reviewer: "Reviewer",
};

export const FINDING_STATUS_LABELS: Record<FindingStatus, string> = {
  open: "Open",
  agreed: "Agreed",
  dismissed: "Dismissed",
  fixed_by_submitter: "Fixed",
};

export const DECISION_LABELS: Record<DecisionKind, string> = {
  approve: "Approved",
  approve_with_fix: "Approved with a fix",
  request_changes: "Changes requested",
};

export const RULE_TYPE_LABELS: Record<RuleType, string> = {
  regulation: "Regulation",
  house: "House rule",
  system: "System rule",
};

export const CHECK_KIND_LABELS: Record<CheckKind, string> = {
  code: "Exact check",
  ai: "AI check",
};

export const PARTNER_STATUS_LABELS: Record<PartnerStatus, string> = {
  active: "Active",
  probation: "On probation",
};

/** "ClearPath marketing" or "Affiliate: RateCompare". */
export function getSourceLabel(source: AssetSource, partnerName?: string | null): string {
  if (source === "internal") return "ClearPath marketing";
  return partnerName ? `Affiliate: ${partnerName}` : "Affiliate";
}

// Fixed locale and time zone, so server and browser render the same text.
const DATE = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const DATE_TIME = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

/** "Dec 21, 2026". Takes a Date or a "YYYY-MM-DD" string. */
export function formatDate(value: Date | string): string {
  return DATE.format(new Date(value));
}

/** "Dec 21, 9:14 AM UTC" */
export function formatDateTime(value: Date | string): string {
  return `${DATE_TIME.format(new Date(value))} UTC`;
}

/** Length of time as "3 days", "5 hours" or "just now". */
export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** Which checker a finding came from. */
export const FINDING_ORIGIN_LABELS: Record<FindingOrigin, string> = {
  code: "Exact check",
  ai: "AI check",
  reviewer: "Added by reviewer",
};

/** Whole days from today until a launch date. Negative when it has passed. */
export function daysUntil(launchDate: string, now: Date = new Date()): number {
  const today = Date.parse(now.toISOString().slice(0, 10));
  return Math.round((Date.parse(launchDate) - today) / 86_400_000);
}

/** "Launches in 3 days", "Launches today" or "Launched 5 days ago". */
export function formatLaunch(launchDate: string, now: Date = new Date()): string {
  const days = daysUntil(launchDate, now);
  if (days === 0) return "Launches today";
  const n = Math.abs(days);
  const unit = n === 1 ? "day" : "days";
  return days > 0 ? `Launches in ${n} ${unit}` : `Launched ${n} ${unit} ago`;
}

/** "Approval expires in 9 days" when an approval has under 30 days left, otherwise null. */
export function getExpiryNotice(expiresAt: Date | string, now: Date = new Date()): string | null {
  const days = daysUntil(new Date(expiresAt).toISOString().slice(0, 10), now);
  if (days >= 30) return null;
  if (days <= 0) return "Approval expires today";
  return `Approval expires in ${days} ${days === 1 ? "day" : "days"}`;
}

/** The longest ad text that can be checked (SPEC section 7 step 2). */
export const MAX_TEXT_CHARS = 20_000;
/** The largest image or PDF that can be uploaded. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;

export function overLimitMessage(length: number): string {
  const over = (length - MAX_TEXT_CHARS).toLocaleString("en-US");
  return `That is ${over} characters over the ${MAX_TEXT_CHARS.toLocaleString("en-US")} limit. Shorten the text before it can be checked.`;
}
