import { and, asc, count, desc, eq, getTableColumns, inArray, isNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, ensureDb } from "@/db";
import * as t from "@/db/schema";
import { readAiRecord, type AiRecord } from "@/lib/check/ai-state";
import { formatDate, hasTheBall } from "@/lib/labels";
import type {
  ApprovalRecord,
  Asset,
  AssetState,
  AssetVersion,
  AssetVersionSummary,
  AuditEvent,
  CheckRun,
  Decision,
  Finding,
  Offer,
  Partner,
  Product,
  Rule,
  RuleGuidance,
  Severity,
  User,
} from "@/lib/types";

/** Read helpers for pages. They all open the database themselves. */

// Users and partners

export async function getUser(userId: string): Promise<User | null> {
  await ensureDb();
  const [user] = await db.select().from(t.users).where(eq(t.users.id, userId));
  return user ?? null;
}

/** Users in the order of the ids given. */
export async function getUsersByIds(ids: string[]): Promise<User[]> {
  await ensureDb();
  const rows = await db.select().from(t.users).where(inArray(t.users.id, ids));
  return ids.flatMap((id) => rows.find((u) => u.id === id) ?? []);
}

export type PartnerTrackRecord = {
  partner: Partner;
  /** Ads the partner has submitted, drafts excluded. */
  adsSent: number;
  /** Ads with at least one decision. */
  adsDecided: number;
  /** Of those, how many were approved as sent at the first decision. */
  firstPassApprovals: number;
  /** firstPassApprovals / adsDecided, from 0 to 1. Null until something is decided. */
  firstPassRate: number | null;
};

/** Every partner with ads sent and first-pass rate, by name. */
export async function getPartnerTrackRecords(): Promise<PartnerTrackRecord[]> {
  await ensureDb();
  const [partners, sent, decided] = await Promise.all([
    db.select().from(t.partners).orderBy(asc(t.partners.name)),
    db
      .select({ id: t.assets.id, partnerId: t.assets.partnerId })
      .from(t.assets)
      .where(ne(t.assets.state, "draft")),
    db
      .select({ assetId: t.decisions.assetId, kind: t.decisions.kind })
      .from(t.decisions)
      .orderBy(asc(t.decisions.createdAt)),
  ]);
  const firstDecision = new Map<string, Decision["kind"]>();
  for (const row of decided) {
    if (!firstDecision.has(row.assetId)) firstDecision.set(row.assetId, row.kind);
  }
  return partners.map((partner) => {
    const ads = sent.filter((a) => a.partnerId === partner.id);
    const kinds = ads.flatMap((a) => firstDecision.get(a.id) ?? []);
    const firstPassApprovals = kinds.filter((kind) => kind === "approve").length;
    return {
      partner,
      adsSent: ads.length,
      adsDecided: kinds.length,
      firstPassApprovals,
      firstPassRate: kinds.length === 0 ? null : firstPassApprovals / kinds.length,
    };
  });
}

export async function getPartnerTrackRecord(partnerId: string): Promise<PartnerTrackRecord | null> {
  return (await getPartnerTrackRecords()).find((r) => r.partner.id === partnerId) ?? null;
}

// Findings and checks

export type FindingWithRule = Finding & {
  rule: Rule;
  /**
   * Reviewers' notes to show on the card, one line each. Only for code-checked rules (an
   * AI-checked rule's notes go to the model), and only notes saved before the finding was
   * raised. They never change what is flagged.
   */
  guidance: string[];
};

const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** Findings on one version with their rules, most severe first. */
export async function getFindingsForVersion(versionId: string): Promise<FindingWithRule[]> {
  await ensureDb();
  const [rows, notes] = await Promise.all([
    db
      .select({ finding: t.findings, rule: t.rules })
      .from(t.findings)
      .innerJoin(t.rules, eq(t.findings.ruleId, t.rules.id))
      .where(eq(t.findings.versionId, versionId))
      .orderBy(asc(t.findings.createdAt), asc(t.findings.id)),
    db
      .select({ guidance: t.ruleGuidance, addedBy: t.users.name })
      .from(t.ruleGuidance)
      .innerJoin(t.users, eq(t.ruleGuidance.createdBy, t.users.id))
      .where(eq(t.ruleGuidance.active, true))
      .orderBy(asc(t.ruleGuidance.createdAt)),
  ]);
  const guidanceFor = (finding: Finding, rule: Rule) =>
    rule.checkKind !== "code"
      ? []
      : notes
          .filter(({ guidance }) => guidance.ruleId === rule.id && guidance.createdAt <= finding.createdAt)
          .map(
            ({ guidance, addedBy }) =>
              `Reviewer guidance: ${guidance.text} (added by ${addedBy}, ${formatDate(guidance.createdAt)})`,
          );
  return rows
    .map((row) => ({ ...row.finding, rule: row.rule, guidance: guidanceFor(row.finding, row.rule) }))
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

export async function getLatestCheckRun(versionId: string): Promise<CheckRun | null> {
  await ensureDb();
  const [run] = await db
    .select()
    .from(t.checkRuns)
    .where(eq(t.checkRuns.versionId, versionId))
    .orderBy(desc(t.checkRuns.createdAt))
    .limit(1);
  return run ?? null;
}

// One asset

/** One version, including its file. */
export async function getVersion(versionId: string): Promise<AssetVersion | null> {
  await ensureDb();
  const [version] = await db.select().from(t.assetVersions).where(eq(t.assetVersions.id, versionId));
  return version ?? null;
}

export type VersionWithAuthor = AssetVersionSummary & { authorName: string };

/** All versions of an ad, newest first, without file data. */
export async function getVersionsForAsset(assetId: string): Promise<VersionWithAuthor[]> {
  await ensureDb();
  const { fileData: _omitted, ...columns } = getTableColumns(t.assetVersions);
  void _omitted;
  return db
    .select({ ...columns, authorName: t.users.name })
    .from(t.assetVersions)
    .innerJoin(t.users, eq(t.assetVersions.authorId, t.users.id))
    .where(eq(t.assetVersions.assetId, assetId))
    .orderBy(desc(t.assetVersions.number));
}

export type EventWithActor = AuditEvent & { actorName: string | null };

/** The history of an ad, newest first. `actorName` is null for the system. */
export async function getEventsForAsset(assetId: string): Promise<EventWithActor[]> {
  await ensureDb();
  const rows = await db
    .select({ event: t.events, actorName: t.users.name })
    .from(t.events)
    .leftJoin(t.users, eq(t.events.actorId, t.users.id))
    // Opening a review is kept for timing only. It is not part of the ad's history.
    .where(and(eq(t.events.assetId, assetId), ne(t.events.type, "review_opened")))
    .orderBy(desc(t.events.createdAt), desc(t.events.id));
  return rows.map((row) => ({ ...row.event, actorName: row.actorName }));
}

export type DecisionWithReviewer = Decision & { reviewerName: string };

/** All decisions on an ad, newest first. */
export async function getDecisionsForAsset(assetId: string): Promise<DecisionWithReviewer[]> {
  await ensureDb();
  return db
    .select({ ...getTableColumns(t.decisions), reviewerName: t.users.name })
    .from(t.decisions)
    .innerJoin(t.users, eq(t.decisions.reviewerId, t.users.id))
    .where(eq(t.decisions.assetId, assetId))
    .orderBy(desc(t.decisions.createdAt));
}

/** What the current approval covers. Null unless the ad is approved right now. */
export async function getApprovalRecord(assetId: string): Promise<ApprovalRecord | null> {
  await ensureDb();
  const [asset] = await db.select().from(t.assets).where(eq(t.assets.id, assetId));
  if (asset?.state !== "approved") return null;
  const [event] = await db
    .select()
    .from(t.events)
    .where(and(eq(t.events.assetId, assetId), inArray(t.events.type, ["approved", "fix_accepted"])))
    .orderBy(desc(t.events.createdAt))
    .limit(1);
  return (event?.detail.approval as ApprovalRecord | undefined) ?? null;
}

export type AssetDetail = {
  asset: Asset;
  submitter: User;
  partner: Partner | null;
  offer: Offer | null;
  currentVersion: AssetVersion;
  /** The version the reviewer last decided on. Compare with currentVersion for a re-review. */
  lastReviewedVersion: AssetVersion | null;
  /** Findings on the current version. */
  findings: FindingWithRule[];
  /** Null if the current version was never checked, as with an accepted fix. */
  latestCheckRun: CheckRun | null;
  /** What happened with the AI on that run. */
  latestAi: AiRecord | null;
  /** Newest first. The first entry holds the note or fix the submitter has to act on. */
  decisions: DecisionWithReviewer[];
  /** Set only while the ad is approved. */
  approval: ApprovalRecord | null;
};

/** Everything an ad page or review page needs. Null if the ad does not exist. Check canAccessAsset yourself. */
export async function getAssetDetail(assetId: string): Promise<AssetDetail | null> {
  await ensureDb();
  const [row] = await db
    .select({ asset: t.assets, submitter: t.users, partner: t.partners, offer: t.offers })
    .from(t.assets)
    .innerJoin(t.users, eq(t.assets.submitterId, t.users.id))
    .leftJoin(t.partners, eq(t.assets.partnerId, t.partners.id))
    .leftJoin(t.offers, eq(t.assets.offerId, t.offers.id))
    .where(eq(t.assets.id, assetId));
  if (!row) return null;
  const { currentVersionId, lastReviewedVersionId } = row.asset;
  const [currentVersion, lastReviewedVersion, findings, latestCheckRun, decisions, approval] = await Promise.all([
    getVersion(currentVersionId),
    lastReviewedVersionId ? getVersion(lastReviewedVersionId) : null,
    getFindingsForVersion(currentVersionId),
    getLatestCheckRun(currentVersionId),
    getDecisionsForAsset(assetId),
    getApprovalRecord(assetId),
  ]);
  if (!currentVersion) return null;
  const latestAi = latestCheckRun ? await readAiRecord(latestCheckRun) : null;
  return { ...row, currentVersion, lastReviewedVersion, findings, latestCheckRun, latestAi, decisions, approval };
}

// Lists of assets

export type AssetListItem = {
  asset: Asset;
  submitterName: string;
  partner: Partner | null;
  /** Findings on the current version that nobody has decided on. */
  openFindings: number;
  /** Open plus agreed findings: what the submitter still has to fix. */
  unresolvedFindings: number;
  /** True when the AI check ran successfully on the current version. */
  aiChecked: boolean;
  /** When the ad entered its current state. */
  stateSince: Date;
};

async function getAssetList(): Promise<AssetListItem[]> {
  await ensureDb();
  const [rows, counts, stateEvents, runs] = await Promise.all([
    db
      .select({ asset: t.assets, submitterName: t.users.name, partner: t.partners })
      .from(t.assets)
      .innerJoin(t.users, eq(t.assets.submitterId, t.users.id))
      .leftJoin(t.partners, eq(t.assets.partnerId, t.partners.id)),
    db
      .select({ versionId: t.findings.versionId, status: t.findings.status, n: count() })
      .from(t.findings)
      .where(inArray(t.findings.status, ["open", "agreed"]))
      .groupBy(t.findings.versionId, t.findings.status),
    db
      .select({ assetId: t.events.assetId, detail: t.events.detail, createdAt: t.events.createdAt })
      .from(t.events)
      .orderBy(asc(t.events.createdAt)),
    db
      .select({ versionId: t.checkRuns.versionId, status: t.checkRuns.status })
      .from(t.checkRuns)
      .orderBy(asc(t.checkRuns.createdAt)),
  ]);

  // The latest run per version wins.
  const checkStatus = new Map(runs.map((run) => [run.versionId, run.status]));
  const stateSince = new Map<string, Date>();
  for (const event of stateEvents) {
    if (event.detail.to) stateSince.set(event.assetId, event.createdAt);
  }
  return rows.map((row) => {
    const own = counts.filter((c) => c.versionId === row.asset.currentVersionId);
    return {
      ...row,
      openFindings: own.find((c) => c.status === "open")?.n ?? 0,
      unresolvedFindings: own.reduce((sum, c) => sum + c.n, 0),
      aiChecked: checkStatus.get(row.asset.currentVersionId) === "ok",
      stateSince: stateSince.get(row.asset.id) ?? row.asset.createdAt,
    };
  });
}

/** The ads a marketer or affiliate may see. "Waiting on you" first, then latest update. */
export async function getAssetsForSubmitter(user: User): Promise<AssetListItem[]> {
  const mine = (await getAssetList()).filter(({ asset }) =>
    user.role === "affiliate" ? asset.partnerId === user.partnerId : asset.submitterId === user.id,
  );
  const waitsOnUser = (item: AssetListItem) =>
    item.asset.state !== "draft" && hasTheBall(item.asset.state, user.role) ? 0 : 1;
  return mine.sort(
    (a, b) => waitsOnUser(a) - waitsOnUser(b) || b.asset.updatedAt.getTime() - a.asset.updatedAt.getTime(),
  );
}

export const QUEUE_LANES = ["needs_review", "re_reviews", "fast_track", "waiting_on_marketing"] as const;
export type QueueLane = (typeof QUEUE_LANES)[number];
export type QueueLanes = Record<QueueLane, AssetListItem[]>;

export function getQueueLane(
  asset: Pick<Asset, "state" | "risk" | "lastReviewedVersionId">,
  /** A version only the code rules have read is never fast-tracked. */
  aiChecked = true,
): QueueLane | null {
  switch (asset.state) {
    case "with_compliance":
    case "needs_re_review":
      if (asset.lastReviewedVersionId) return "re_reviews";
      return asset.risk === "low" && aiChecked ? "fast_track" : "needs_review";
    case "changes_requested":
    case "fix_offered":
      return "waiting_on_marketing";
    default:
      return null;
  }
}

/** The four queue lanes, each sorted by risk (high first) and then by launch date. */
export async function getQueueLanes(): Promise<QueueLanes> {
  const lanes: QueueLanes = { needs_review: [], re_reviews: [], fast_track: [], waiting_on_marketing: [] };
  for (const item of await getAssetList()) {
    const lane = getQueueLane(item.asset, item.aiChecked);
    if (lane) lanes[lane].push(item);
  }
  for (const items of Object.values(lanes)) {
    items.sort(
      (a, b) =>
        SEVERITY_ORDER[a.asset.risk] - SEVERITY_ORDER[b.asset.risk] ||
        a.asset.launchDate.localeCompare(b.asset.launchDate),
    );
  }
  return lanes;
}

/** The ad to review next, in lane order, or null when the queue is clear. */
export async function getNextInQueue(excludeAssetId?: string): Promise<AssetListItem | null> {
  const lanes = await getQueueLanes();
  return (
    [...lanes.needs_review, ...lanes.re_reviews, ...lanes.fast_track].find(
      (item) => item.asset.id !== excludeAssetId,
    ) ?? null
  );
}

// Rules

export type GuidanceEntry = RuleGuidance & {
  createdByName: string;
  /** The ad the guidance came from. */
  fromAsset: { id: string; title: string } | null;
};

export type RuleWithUsage = Rule & {
  createdByName: string | null;
  fromAsset: { id: string; title: string } | null;
  /** Newest first, including entries that are switched off. */
  guidance: GuidanceEntry[];
  timesFlagged: number;
  timesDismissed: number;
  /** timesDismissed / timesFlagged, from 0 to 1. Null if never flagged. */
  dismissRate: number | null;
};

/** Every rule with its guidance and how often it was flagged and dismissed. */
export async function getRulesWithUsage(): Promise<RuleWithUsage[]> {
  await ensureDb();
  const author = alias(t.users, "author");
  const [rules, guidance, usage, origins] = await Promise.all([
    db
      .select({ rule: t.rules, createdByName: author.name })
      .from(t.rules)
      .leftJoin(author, eq(t.rules.createdBy, author.id))
      .orderBy(asc(t.rules.name)),
    db
      .select({ guidance: t.ruleGuidance, createdByName: author.name })
      .from(t.ruleGuidance)
      .innerJoin(author, eq(t.ruleGuidance.createdBy, author.id))
      .orderBy(desc(t.ruleGuidance.createdAt)),
    db
      .select({
        ruleId: t.findings.ruleId,
        status: t.findings.status,
        n: count(),
      })
      .from(t.findings)
      // The same problem carried into a later version counts once.
      .where(isNull(t.findings.carriedFromFindingId))
      .groupBy(t.findings.ruleId, t.findings.status),
    db
      .select({ findingId: t.findings.id, id: t.assets.id, title: t.assets.title })
      .from(t.findings)
      .innerJoin(t.assets, eq(t.findings.assetId, t.assets.id)),
  ]);
  const origin = (findingId: string | null) => {
    const match = findingId ? origins.find((o) => o.findingId === findingId) : undefined;
    return match ? { id: match.id, title: match.title } : null;
  };
  return rules.map(({ rule, createdByName }) => {
    const own = usage.filter((u) => u.ruleId === rule.id);
    const timesFlagged = own.reduce((sum, u) => sum + u.n, 0);
    const timesDismissed = own.find((u) => u.status === "dismissed")?.n ?? 0;
    return {
      ...rule,
      createdByName,
      fromAsset: origin(rule.createdFromFindingId),
      guidance: guidance
        .filter((g) => g.guidance.ruleId === rule.id)
        .map((g) => ({
          ...g.guidance,
          createdByName: g.createdByName,
          fromAsset: origin(g.guidance.createdFromFindingId),
        })),
      timesFlagged,
      timesDismissed,
      dismissRate: timesFlagged === 0 ? null : timesDismissed / timesFlagged,
    };
  });
}

// Offers

/** All offers, or the offers for one product. */
export async function getOffers(product?: Product): Promise<Offer[]> {
  await ensureDb();
  return db
    .select()
    .from(t.offers)
    .where(product ? eq(t.offers.product, product) : undefined)
    .orderBy(asc(t.offers.id));
}

export async function getOffer(offerId: string): Promise<Offer | null> {
  await ensureDb();
  const [offer] = await db.select().from(t.offers).where(eq(t.offers.id, offerId));
  return offer ?? null;
}

/** Approved ads linked to an offer: the ones that need re-review when it changes. */
export async function getApprovedAssetsForOffer(offerId: string): Promise<Asset[]> {
  return getAssetsForOfferInState(offerId, "approved");
}

/** Ads whose offered fix has to be withdrawn when an offer changes. */
export async function getFixOfferedAssetsForOffer(offerId: string): Promise<Asset[]> {
  return getAssetsForOfferInState(offerId, "fix_offered");
}

/** Linked ads not yet decided or approved. An offer change re-checks them where they are. */
export async function getAssetsInProgressForOffer(offerId: string): Promise<Asset[]> {
  return getAssetsForOfferInState(offerId, "draft", "with_compliance", "needs_re_review", "changes_requested");
}

async function getAssetsForOfferInState(offerId: string, ...states: AssetState[]): Promise<Asset[]> {
  await ensureDb();
  return db
    .select()
    .from(t.assets)
    .where(and(eq(t.assets.offerId, offerId), inArray(t.assets.state, states)))
    .orderBy(asc(t.assets.title));
}
