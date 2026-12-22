import { asc } from "drizzle-orm";
import { db, ensureDb } from "@/db";
import * as t from "@/db/schema";
import { getPartnerTrackRecords, getRulesWithUsage, type PartnerTrackRecord } from "@/lib/queries";
import { getQuality, getStatRows, startOfDay, type Quality, type StatDecision } from "@/lib/reviewer-stats";
import type { AssetState } from "@/lib/types";

/** Dashboard numbers (SPEC section 8), all computed from the tables and the audit events. */

const DAY_MS = 24 * 60 * 60 * 1000;
export const APPROVAL_WINDOW_DAYS = 30;
const TOP_RULES = 8;

const WITH_COMPLIANCE: AssetState[] = ["with_compliance", "needs_re_review"];
const WITH_MARKETING: AssetState[] = ["changes_requested", "fix_offered"];

export type DashboardMetrics = {
  /** Distinct ads with an approval in the last 30 days. */
  approvedLast30Days: number;
  /** First submission to first approval. Null until an ad has both. */
  medianDaysToApproval: number | null;
  /** Reviewer decisions up to the first approval, averaged over approved ads. */
  roundsPerAd: number | null;
  /** Ads ever approved: the base for the two numbers above. */
  everApproved: number;
  /** Share of decided ads whose first decision was a plain approval, 0 to 1. */
  firstPassRate: number | null;
  firstPassApprovals: number;
  adsDecided: number;
  /** Findings the submitter fixed before the ad was first sent to Compliance. */
  fixedBeforeReview: number;
  queueSize: number;
  oldestInQueue: { assetId: string; title: string; since: Date; ageMs: number } | null;
  /** Total time ads have spent in each pair of hands. */
  withComplianceMs: number;
  withMarketingMs: number;
  topRules: { id: string; name: string; timesFlagged: number; timesDismissed: number; dismissRate: number | null }[];
  partners: PartnerTrackRecord[];
  throughput: Throughput;
};

export type Throughput = {
  /** Reviewers with at least one decision in the last 30 days: the divisor for both rates. */
  reviewers: number;
  last7: PaceWindow;
  last30: PaceWindow;
  /**
   * Working days to clear today's queue at the 30-day team pace, ignoring new arrivals.
   * Null when the queue is empty or nothing was decided in the window.
   */
  daysToClear: number | null;
  /** Every reviewer together, so that pace is never shown alone. */
  quality: Quality;
};

export type PaceWindow = {
  decisions: number;
  /** Mondays to Fridays among the calendar days of the window, today included. */
  workingDays: number;
  /** decisions / (reviewers × workingDays). Null without a reviewer. */
  perReviewerPerDay: number | null;
};

export function paceWindow(decisions: Pick<StatDecision, "at">[], days: number, reviewers: number, now: Date): PaceWindow {
  const from = startOfDay(now) - (days - 1) * DAY_MS;
  let workingDays = 0;
  for (let i = 0; i < days; i++) {
    const weekday = new Date(from + i * DAY_MS).getUTCDay();
    if (weekday !== 0 && weekday !== 6) workingDays += 1;
  }
  const made = decisions.filter((d) => d.at.getTime() >= from).length;
  return { decisions: made, workingDays, perReviewerPerDay: reviewers ? made / (reviewers * workingDays) : null };
}

export function computeThroughput(
  rows: Awaited<ReturnType<typeof getStatRows>>,
  queueSize: number,
  now: Date,
): Throughput {
  const from30 = startOfDay(now) - 29 * DAY_MS;
  const reviewers = new Set(rows.decisions.filter((d) => d.at.getTime() >= from30).map((d) => d.reviewerId));
  const last30 = paceWindow(rows.decisions, 30, reviewers.size, now);
  return {
    reviewers: reviewers.size,
    last7: paceWindow(rows.decisions, 7, reviewers.size, now),
    last30,
    daysToClear: queueSize && last30.decisions ? Math.ceil((queueSize * last30.workingDays) / last30.decisions) : null,
    quality: getQuality(rows.events, new Set(rows.decisions.map((d) => d.reviewerId)), now),
  };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export async function getDashboardMetrics(now: Date = new Date()): Promise<DashboardMetrics> {
  await ensureDb();
  const [assets, events, decisions, findings, rules, partners] = await Promise.all([
    db.select({ id: t.assets.id, title: t.assets.title, state: t.assets.state }).from(t.assets),
    db
      .select({ assetId: t.events.assetId, type: t.events.type, detail: t.events.detail, at: t.events.createdAt })
      .from(t.events)
      .orderBy(asc(t.events.createdAt), asc(t.events.id)),
    db
      .select({ assetId: t.decisions.assetId, kind: t.decisions.kind, at: t.decisions.createdAt })
      .from(t.decisions)
      .orderBy(asc(t.decisions.createdAt)),
    db
      .select({ assetId: t.findings.assetId, status: t.findings.status, resolvedAt: t.findings.resolvedAt })
      .from(t.findings),
    getRulesWithUsage(),
    getPartnerTrackRecords(),
  ]);

  const firstSubmitted = new Map<string, number>();
  const firstApproved = new Map<string, number>();
  const recentlyApproved = new Set<string>();
  /** The state each ad is in while walking its events, and since when. */
  const current = new Map<string, { state: AssetState; since: number }>();
  let withComplianceMs = 0;
  let withMarketingMs = 0;
  const addTime = (state: AssetState, ms: number) => {
    if (WITH_COMPLIANCE.includes(state)) withComplianceMs += ms;
    if (WITH_MARKETING.includes(state)) withMarketingMs += ms;
  };

  for (const event of events) {
    const at = event.at.getTime();
    if (event.type === "submitted" && !firstSubmitted.has(event.assetId)) firstSubmitted.set(event.assetId, at);
    if (event.type === "approved" || event.type === "fix_accepted") {
      if (!firstApproved.has(event.assetId)) firstApproved.set(event.assetId, at);
      if (at >= now.getTime() - APPROVAL_WINDOW_DAYS * DAY_MS) recentlyApproved.add(event.assetId);
    }
    // Only state events carry `to`.
    const to = event.detail.to;
    if (!to) continue;
    const previous = current.get(event.assetId);
    if (previous) addTime(previous.state, at - previous.since);
    current.set(event.assetId, { state: to, since: at });
  }
  // Whoever has an ad now is still adding to their time.
  for (const { state, since } of current.values()) addTime(state, Math.max(0, now.getTime() - since));

  const approvalDays: number[] = [];
  const rounds: number[] = [];
  for (const [assetId, approvedAt] of firstApproved) {
    const submittedAt = firstSubmitted.get(assetId);
    if (submittedAt !== undefined) approvalDays.push((approvedAt - submittedAt) / DAY_MS);
    rounds.push(decisions.filter((d) => d.assetId === assetId && d.at.getTime() <= approvedAt).length);
  }

  const firstDecision = new Map<string, string>();
  for (const d of decisions) if (!firstDecision.has(d.assetId)) firstDecision.set(d.assetId, d.kind);
  const firstPassApprovals = [...firstDecision.values()].filter((kind) => kind === "approve").length;

  const fixedBeforeReview = findings.filter(
    (f) =>
      f.status === "fixed_by_submitter" &&
      f.resolvedAt !== null &&
      f.resolvedAt.getTime() <= (firstSubmitted.get(f.assetId) ?? Infinity),
  ).length;

  const queue = assets
    .filter((asset) => WITH_COMPLIANCE.includes(asset.state))
    .map((asset) => ({ ...asset, since: current.get(asset.id)?.since ?? now.getTime() }))
    .sort((a, b) => a.since - b.since);
  const oldest = queue[0];
  const throughput = computeThroughput(await getStatRows(), queue.length, now);

  return {
    approvedLast30Days: recentlyApproved.size,
    medianDaysToApproval: median(approvalDays),
    roundsPerAd: rounds.length ? rounds.reduce((sum, n) => sum + n, 0) / rounds.length : null,
    everApproved: firstApproved.size,
    firstPassRate: firstDecision.size ? firstPassApprovals / firstDecision.size : null,
    firstPassApprovals,
    adsDecided: firstDecision.size,
    fixedBeforeReview,
    queueSize: queue.length,
    oldestInQueue: oldest
      ? {
          assetId: oldest.id,
          title: oldest.title,
          since: new Date(oldest.since),
          ageMs: Math.max(0, now.getTime() - oldest.since),
        }
      : null,
    withComplianceMs,
    withMarketingMs,
    topRules: rules
      .filter((rule) => rule.timesFlagged > 0)
      .sort((a, b) => b.timesFlagged - a.timesFlagged || a.name.localeCompare(b.name))
      .slice(0, TOP_RULES)
      .map(({ id, name, timesFlagged, timesDismissed, dismissRate }) => ({
        id,
        name,
        timesFlagged,
        timesDismissed,
        dismissRate,
      })),
    partners,
    throughput,
  };
}
