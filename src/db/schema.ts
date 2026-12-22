import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import {
  ASSET_STATES,
  CHANNELS,
  CHECK_KINDS,
  CHECK_STATUSES,
  DECISION_KINDS,
  EVENT_TYPES,
  FINDING_ORIGINS,
  FINDING_STATUSES,
  FIX_STATUSES,
  PARTNER_STATUSES,
  PRODUCTS,
  ROLES,
  RULE_SOURCE_SCOPES,
  RULE_TYPES,
  SEVERITIES,
  SOURCES,
  type Channel,
  type EventDetail,
  type OfferTerms,
  type Product,
} from "../lib/types";

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => timestamptz("created_at").notNull().defaultNow();

export const partners = pgTable("partners", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  status: text("status", { enum: PARTNER_STATUSES }).notNull().default("active"),
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  role: text("role", { enum: ROLES }).notNull(),
  partnerId: text("partner_id").references(() => partners.id),
});

export const offers = pgTable("offers", {
  id: text("id").primaryKey(),
  product: text("product", { enum: PRODUCTS }).notNull(),
  name: text("name").notNull(),
  summary: text("summary").notNull(),
  terms: jsonb("terms").$type<OfferTerms>().notNull(),
  version: integer("version").notNull().default(1),
  updatedAt: timestamptz("updated_at").notNull().defaultNow(),
});

export const assets = pgTable(
  "assets",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    product: text("product", { enum: PRODUCTS }).notNull(),
    channel: text("channel", { enum: CHANNELS }).notNull(),
    audience: text("audience").notNull(),
    placement: text("placement").notNull(),
    source: text("source", { enum: SOURCES }).notNull(),
    partnerId: text("partner_id").references(() => partners.id),
    submitterId: text("submitter_id")
      .notNull()
      .references(() => users.id),
    offerId: text("offer_id").references(() => offers.id),
    launchDate: date("launch_date", { mode: "string" }).notNull(),
    state: text("state", { enum: ASSET_STATES }).notNull().default("draft"),
    risk: text("risk", { enum: SEVERITIES }).notNull().default("low"),
    // Version pointers have no foreign key because assets and versions refer to each other.
    currentVersionId: text("current_version_id").notNull(),
    lastReviewedVersionId: text("last_reviewed_version_id"),
    approvedVersionId: text("approved_version_id"),
    approvalCode: text("approval_code"),
    approvalExpiresAt: timestamptz("approval_expires_at"),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("assets_state_idx").on(t.state),
    index("assets_submitter_idx").on(t.submitterId),
    index("assets_offer_idx").on(t.offerId),
  ],
);

export const assetVersions = pgTable(
  "asset_versions",
  {
    id: text("id").primaryKey(),
    assetId: text("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    contentText: text("content_text").notNull(),
    fileMime: text("file_mime"),
    fileData: text("file_data"),
    contentHash: text("content_hash").notNull(),
    offerVersion: integer("offer_version"),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    note: text("note"),
  },
  (t) => [
    uniqueIndex("asset_versions_number_idx").on(t.assetId, t.number),
    index("asset_versions_hash_idx").on(t.contentHash),
  ],
);

export const rules = pgTable("rules", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  requirement: text("requirement").notNull(),
  type: text("type", { enum: RULE_TYPES }).notNull(),
  products: text("products").array().$type<Product[]>().notNull(),
  channels: text("channels").array().$type<Channel[]>().notNull(),
  appliesToSource: text("applies_to_source", { enum: RULE_SOURCE_SCOPES }).notNull().default("all"),
  severity: text("severity", { enum: SEVERITIES }).notNull(),
  checkKind: text("check_kind", { enum: CHECK_KINDS }).notNull(),
  sourceCitation: text("source_citation").notNull(),
  sourceUrl: text("source_url"),
  statusNote: text("status_note"),
  badExample: text("bad_example").notNull(),
  goodExample: text("good_example").notNull(),
  active: boolean("active").notNull().default(true),
  createdBy: text("created_by").references(() => users.id),
  createdFromFindingId: text("created_from_finding_id"),
  createdAt: createdAt(),
});

export const ruleGuidance = pgTable(
  "rule_guidance",
  {
    id: text("id").primaryKey(),
    ruleId: text("rule_id")
      .notNull()
      .references(() => rules.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdFromFindingId: text("created_from_finding_id"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("rule_guidance_rule_idx").on(t.ruleId)],
);

export const checkRuns = pgTable(
  "check_runs",
  {
    id: text("id").primaryKey(),
    versionId: text("version_id")
      .notNull()
      .references(() => assetVersions.id, { onDelete: "cascade" }),
    status: text("status", { enum: CHECK_STATUSES }).notNull(),
    statusReason: text("status_reason"),
    model: text("model"),
    ruleIdsChecked: text("rule_ids_checked").array().notNull(),
    passedRuleIds: text("passed_rule_ids").array().notNull(),
    injectionSuspected: boolean("injection_suspected").notNull().default(false),
    durationMs: integer("duration_ms").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("check_runs_version_idx").on(t.versionId)],
);

export const findings = pgTable(
  "findings",
  {
    id: text("id").primaryKey(),
    assetId: text("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    versionId: text("version_id")
      .notNull()
      .references(() => assetVersions.id, { onDelete: "cascade" }),
    checkRunId: text("check_run_id").references(() => checkRuns.id, { onDelete: "set null" }),
    ruleId: text("rule_id")
      .notNull()
      .references(() => rules.id),
    origin: text("origin", { enum: FINDING_ORIGINS }).notNull(),
    quote: text("quote").notNull().default(""),
    missingElement: text("missing_element"),
    reason: text("reason").notNull(),
    suggestedFix: text("suggested_fix"),
    severity: text("severity", { enum: SEVERITIES }).notNull(),
    status: text("status", { enum: FINDING_STATUSES }).notNull().default("open"),
    dismissReason: text("dismiss_reason"),
    carriedFromFindingId: text("carried_from_finding_id"),
    resolvedBy: text("resolved_by").references(() => users.id),
    createdAt: createdAt(),
    resolvedAt: timestamptz("resolved_at"),
  },
  (t) => [
    index("findings_version_idx").on(t.versionId),
    index("findings_asset_idx").on(t.assetId),
    index("findings_rule_idx").on(t.ruleId),
  ],
);

export const decisions = pgTable(
  "decisions",
  {
    id: text("id").primaryKey(),
    assetId: text("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    versionId: text("version_id")
      .notNull()
      .references(() => assetVersions.id, { onDelete: "cascade" }),
    reviewerId: text("reviewer_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind", { enum: DECISION_KINDS }).notNull(),
    note: text("note"),
    fixText: text("fix_text"),
    fixStatus: text("fix_status", { enum: FIX_STATUSES }),
    createdAt: createdAt(),
  },
  (t) => [index("decisions_asset_idx").on(t.assetId)],
);

export const events = pgTable(
  "events",
  {
    id: text("id").primaryKey(),
    assetId: text("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    versionId: text("version_id"),
    actorId: text("actor_id").references(() => users.id),
    type: text("type", { enum: EVENT_TYPES }).notNull(),
    summary: text("summary").notNull(),
    detail: jsonb("detail").$type<EventDetail>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("events_asset_idx").on(t.assetId, t.createdAt)],
);

export const usageCounters = pgTable("usage_counters", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
});
