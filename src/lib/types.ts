/**
 * Shared types and enum values. Safe to import from client components:
 * nothing here pulls in the database (the schema import below is type-only).
 */
import type {
  assets,
  assetVersions,
  checkRuns,
  decisions,
  events,
  findings,
  offers,
  partners,
  ruleGuidance,
  rules,
  users,
} from "@/db/schema";

export const ROLES = ["marketer", "affiliate", "reviewer"] as const;
export type Role = (typeof ROLES)[number];

export const PRODUCTS = ["personal_loan", "credit_card", "mortgage_prequal"] as const;
export type Product = (typeof PRODUCTS)[number];

export const CHANNELS = [
  "email",
  "social",
  "display",
  "landing_page",
  "search",
  "direct_mail",
  "sms",
  "affiliate_listing",
] as const;
export type Channel = (typeof CHANNELS)[number];

export const SOURCES = ["internal", "affiliate"] as const;
export type AssetSource = (typeof SOURCES)[number];

export const ASSET_STATES = [
  "draft",
  "with_compliance",
  "changes_requested",
  "fix_offered",
  "approved",
  "needs_re_review",
] as const;
export type AssetState = (typeof ASSET_STATES)[number];

export const SEVERITIES = ["high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];
export type Risk = Severity;

export const PARTNER_STATUSES = ["active", "probation"] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

export const RULE_TYPES = ["regulation", "house", "system"] as const;
export type RuleType = (typeof RULE_TYPES)[number];

export const RULE_SOURCE_SCOPES = ["all", "affiliate"] as const;
export type RuleSourceScope = (typeof RULE_SOURCE_SCOPES)[number];

export const CHECK_KINDS = ["code", "ai"] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];

export const CHECK_STATUSES = ["ok", "ai_unavailable", "could_not_assess"] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export const FINDING_ORIGINS = ["code", "ai", "reviewer"] as const;
export type FindingOrigin = (typeof FINDING_ORIGINS)[number];

export const FINDING_STATUSES = ["open", "fixed_by_submitter", "agreed", "dismissed"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export const DECISION_KINDS = ["approve", "approve_with_fix", "request_changes"] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

export const FIX_STATUSES = ["offered", "accepted", "declined", "withdrawn"] as const;
export type FixStatus = (typeof FIX_STATUSES)[number];

/**
 * Event types. The ones in STATE_EVENT_TYPES change an asset's state and always carry
 * `detail.from` and `detail.to`, which is what time-in-state metrics are computed from.
 */
export const STATE_EVENT_TYPES = [
  "created",
  "submitted",
  "resubmitted",
  "approved",
  "fix_offered",
  "changes_requested",
  "fix_accepted",
  "fix_declined",
  "reopened",
] as const;
export const EVENT_TYPES = [
  ...STATE_EVENT_TYPES,
  "version_created",
  "use_changed",
  "check_completed",
  "finding_agreed",
  "finding_dismissed",
  "finding_added",
  "finding_fixed",
  "finding_left",
  "rule_added",
  "guidance_added",
  "offer_changed",
  "offer_rechecked",
  "details_changed",
  "review_opened",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export type OfferTerms = {
  apr_min?: number;
  apr_max?: number;
  intro_apr?: number;
  intro_months?: number;
  go_to_apr_min?: number;
  go_to_apr_max?: number;
  annual_fee?: number;
  origination_fee_min?: number;
  origination_fee_max?: number;
  term_months_min?: number;
  term_months?: number;
};

export type EventDetail = Record<string, unknown> & { from?: AssetState | null; to?: AssetState };

// Table rows
export type User = typeof users.$inferSelect;
export type Partner = typeof partners.$inferSelect;
export type Offer = typeof offers.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type NewAsset = typeof assets.$inferInsert;
export type AssetVersion = typeof assetVersions.$inferSelect;
/** A version without the base64 file, for lists and histories. */
export type AssetVersionSummary = Omit<AssetVersion, "fileData">;
export type Rule = typeof rules.$inferSelect;
export type NewRule = typeof rules.$inferInsert;
export type RuleGuidance = typeof ruleGuidance.$inferSelect;
export type CheckRun = typeof checkRuns.$inferSelect;
export type Finding = typeof findings.$inferSelect;
export type NewFinding = typeof findings.$inferInsert;
export type Decision = typeof decisions.$inferSelect;
export type AuditEvent = typeof events.$inferSelect;

// Check pipeline (SPEC section 7)

/** One finding as the model returns it, before verification. */
export type AiFinding = {
  rule_id: string;
  quote: string;
  missing_element: string | null;
  reason: string;
  suggested_fix: string | null;
  /** What a fix would need that the model was not given. */
  missing_fact: string | null;
};

/** The model's structured output. */
export type CheckResult = {
  assessable: boolean;
  not_assessable_reason: string | null;
  extracted_text: string;
  findings: AiFinding[];
  injection_suspected: boolean;
  injection_quote: string | null;
};

/** A finding from a code rule or a verified AI finding, before it is saved. */
export type CandidateFinding = {
  ruleId: string;
  origin: FindingOrigin;
  quote: string;
  missingElement: string | null;
  reason: string;
  suggestedFix: string | null;
  severity: Severity;
};

/** The use an ad is checked and approved for. */
export type AssetUse = {
  product: Product;
  channel: Channel;
  audience: string;
  placement: string;
};

/** What an approval is bound to (SPEC section 5). Stored in the approval event's detail. */
export type ApprovalRecord = AssetUse & {
  approvalCode: string;
  versionId: string;
  versionNumber: number;
  contentHash: string;
  reviewerId: string;
  reviewerName: string;
  approvedAt: string;
  expiresAt: string;
};
