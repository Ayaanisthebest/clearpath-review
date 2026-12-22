import { asc } from "drizzle-orm";
import { db, ensureDb } from "@/db";
import * as t from "@/db/schema";
import type { AssetState, DecisionKind, EventDetail, EventType } from "@/lib/types";

/**
 * The reviewer's own numbers, all computed from recorded decisions and events. Days and
 * weeks are UTC, like every date in the app. Pace is always returned with quality.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const QUALITY_WINDOW_DAYS = 30;
const IN_QUEUE: AssetState[] = ["with_compliance", "needs_re_review"];

export type StatEvent = { assetId: string; actorId: string | null; type: EventType; detail: EventDetail; at: Date };
export type StatDecision = { assetId: string; reviewerId: string; kind: DecisionKind; at: Date };

export type Quality = {
  /** Approvals in the window. An offered fix counts once marketing accepts it. */
  approvals: number;
  /** Of those, ads reopened afterwards for any reason except an offer change. */
  reopened: number;
  /** Why, as recorded on the reopening event. */
  reopenReasons: { reason: string; count: number }[];
  /** Findings agreed with or dismissed in the window, each counted once at its latest answer. */
  findingsDecided: number;
  findingsDismissed: number;
};

export type ReviewerProgress = {
  decisionsToday: number;
  /** Since Monday. */
  decisionsThisWeek: number;
  /** Ads this reviewer decided today. A decision takes an ad out of the queue. */
  clearedToday: number;
  /** Ads in the queue at 00:00 today. */
  waitingAtStart: number;
  /** Of those, how many this reviewer has decided today. */
  clearedFromStart: number;
  quality: Quality;
};

export function startOfDay(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

const startOfWeek = (now: Date) => startOfDay(now) - ((now.getUTCDay() + 6) % 7) * DAY_MS;

const REASONS: Record<string, string> = {
  content_edited: "ad edited",
  use_changed: "use changed",
  approval_expired: "approval expired",
};

/** `events` oldest first. `reviewerId` null means every reviewer together. */
export function getQuality(events: StatEvent[], reviewerIds: Set<string>, now: Date): Quality {
  const since = now.getTime() - QUALITY_WINDOW_DAYS * DAY_MS;
  // Who made each decision: the approval event of an accepted fix is written by the submitter.
  const deciders = new Map<string, string>();
  for (const event of events) {
    const id = event.detail.decisionId;
    if (typeof id === "string" && event.actorId && (event.type === "approved" || event.type === "fix_offered")) {
      deciders.set(id, event.actorId);
    }
  }

  /** The latest approval of each ad by these reviewers, until something reopens it. */
  const standing = new Set<string>();
  const reasons = new Map<string, number>();
  const answers = new Map<string, "agreed" | "dismissed">();
  let approvals = 0;
  let reopened = 0;
  for (const event of events) {
    const at = event.at.getTime();
    if (event.type === "approved" || event.type === "fix_accepted") {
      standing.delete(event.assetId);
      const decider = deciders.get(String(event.detail.decisionId));
      if (at >= since && decider && reviewerIds.has(decider)) {
        standing.add(event.assetId);
        approvals += 1;
      }
    } else if (event.type === "reopened" && standing.delete(event.assetId)) {
      const reason = String(event.detail.reason ?? "");
      if (reason === "offer_changed") continue;
      reopened += 1;
      const label = REASONS[reason] ?? "other";
      reasons.set(label, (reasons.get(label) ?? 0) + 1);
    } else if (
      (event.type === "finding_agreed" || event.type === "finding_dismissed") &&
      at >= since &&
      event.actorId &&
      reviewerIds.has(event.actorId)
    ) {
      answers.set(String(event.detail.findingId), event.type === "finding_agreed" ? "agreed" : "dismissed");
    }
  }
  return {
    approvals,
    reopened,
    reopenReasons: [...reasons].map(([reason, count]) => ({ reason, count })),
    findingsDecided: answers.size,
    findingsDismissed: [...answers.values()].filter((answer) => answer === "dismissed").length,
  };
}

export function computeProgress(
  reviewerId: string,
  events: StatEvent[],
  decisions: StatDecision[],
  now: Date,
): ReviewerProgress {
  const today = startOfDay(now);
  const mine = decisions.filter((d) => d.reviewerId === reviewerId);
  const mineToday = new Set(mine.filter((d) => d.at.getTime() >= today).map((d) => d.assetId));

  const stateAtStart = new Map<string, AssetState>();
  for (const event of events) {
    if (event.at.getTime() < today && event.detail.to) stateAtStart.set(event.assetId, event.detail.to);
  }
  const waiting = [...stateAtStart].filter(([, state]) => IN_QUEUE.includes(state)).map(([assetId]) => assetId);

  return {
    decisionsToday: mine.filter((d) => d.at.getTime() >= today).length,
    decisionsThisWeek: mine.filter((d) => d.at.getTime() >= startOfWeek(now)).length,
    clearedToday: mineToday.size,
    waitingAtStart: waiting.length,
    clearedFromStart: waiting.filter((assetId) => mineToday.has(assetId)).length,
    quality: getQuality(events, new Set([reviewerId]), now),
  };
}

export async function getStatRows(): Promise<{ events: StatEvent[]; decisions: StatDecision[] }> {
  await ensureDb();
  const [events, decisions] = await Promise.all([
    db
      .select({
        assetId: t.events.assetId,
        actorId: t.events.actorId,
        type: t.events.type,
        detail: t.events.detail,
        at: t.events.createdAt,
      })
      .from(t.events)
      .orderBy(asc(t.events.createdAt), asc(t.events.id)),
    db
      .select({
        assetId: t.decisions.assetId,
        reviewerId: t.decisions.reviewerId,
        kind: t.decisions.kind,
        at: t.decisions.createdAt,
      })
      .from(t.decisions),
  ]);
  return { events, decisions };
}

export async function getReviewerProgress(reviewerId: string, now: Date = new Date()): Promise<ReviewerProgress> {
  const { events, decisions } = await getStatRows();
  return computeProgress(reviewerId, events, decisions, now);
}
