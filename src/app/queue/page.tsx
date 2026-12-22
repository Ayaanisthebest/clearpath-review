import { Fragment } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { DoneNotice } from "@/components/review/done-notice";
import { ProgressStrip } from "@/components/review/progress-strip";
import { QueueRow } from "@/components/review/queue-row";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs } from "@/components/ui/tabs";
import { ensureDb } from "@/db";
import { getLatestCheckRun, getQueueLanes, QUEUE_LANES, type AssetListItem, type QueueLane } from "@/lib/queries";
import { getOfferChanges, getReviewerProgress, type OfferChange } from "@/lib/reviewer-stats";
import { getCurrentUser } from "@/lib/session";
import { expireApprovals } from "@/lib/workflow";

export const metadata = { title: "Review queue" };

const LANES: Record<QueueLane, { label: string; intro: string; empty: string }> = {
  needs_review: {
    label: "Needs review",
    intro: "First-time reviews with high or medium risk.",
    empty: "No new ads need a full review. Check the other lanes.",
  },
  re_reviews: {
    label: "Re-reviews",
    intro: "Ads you have seen before. Only what changed needs your attention.",
    empty: "Nothing has come back. Ads appear here when marketing resubmits or an offer changes.",
  },
  fast_track: {
    label: "Fast-track",
    intro: "Low-risk first-time reviews. Open one, or approve it here.",
    empty: "No low-risk ads are waiting. Check the other lanes.",
  },
  waiting_on_marketing: {
    label: "Waiting on marketing",
    intro: "Read-only. Marketing has the ball.",
    empty: "Ads you send back appear here until marketing answers.",
  },
};

export default async function QueuePage({ searchParams }: { searchParams: Promise<{ done?: string; lane?: string }> }) {
  const { done, lane: requested } = await searchParams;
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return <RoleNotice needs="reviewer" redirectTo="/queue" />;
  await expireApprovals();
  const lanes = await getQueueLanes();
  const progress = await getReviewerProgress(user.id);
  const offerChanges = await getOfferChanges();
  const now = new Date();

  // Lane order is the review order, the same as getNextInQueue.
  const first = QUEUE_LANES.find((lane) => lane !== "waiting_on_marketing" && lanes[lane].length > 0);
  const startId = first ? lanes[first][0].asset.id : null;
  const toReview = lanes.needs_review.length + lanes.re_reviews.length + lanes.fast_track.length;

  // Inline approval needs a completed check and nothing left to decide on.
  const clean = new Set<string>();
  for (const item of lanes.fast_track) {
    if (item.unresolvedFindings > 0) continue;
    if ((await getLatestCheckRun(item.asset.currentVersionId))?.status === "ok") clean.add(item.asset.id);
  }

  const defaultTab = QUEUE_LANES.find((lane) => lane === requested) ?? first ?? "needs_review";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Review queue"
        description={
          toReview === 0
            ? "Nothing needs your review."
            : `${toReview} ${toReview === 1 ? "ad needs" : "ads need"} your review. Highest risk and nearest launch first.`
        }
      />
      <DoneNotice assetId={done} />
      <ProgressStrip progress={progress} />
      {toReview === 0 ? (
        <EmptyState title="Queue cleared">
          New submissions and re-reviews will appear here. To create one, switch to a marketer at the top and check an ad.
        </EmptyState>
      ) : null}
      <Tabs
        // Remount when the queue empties a lane, so the open tab follows the work.
        key={defaultTab}
        label="Queue lanes"
        defaultTab={defaultTab}
        items={QUEUE_LANES.map((lane) => ({
          id: lane,
          label: LANES[lane].label,
          count: lanes[lane].length,
          content:
            lanes[lane].length === 0 ? (
              <EmptyState
                title={lane === "waiting_on_marketing" ? "Nothing waiting on marketing" : `${LANES[lane].label}: queue cleared`}
              >
                {LANES[lane].empty}
              </EmptyState>
            ) : (
              <>
                <p className="mb-3 text-sm text-muted">{LANES[lane].intro}</p>
                <div className="space-y-3">
                  {groupByOfferChange(lane, lanes[lane], offerChanges.byAsset).map(({ change, items }) => {
                    const rows = (
                      <ul className="space-y-3">
                        {items.map((item) => (
                          <QueueRow
                            key={item.asset.id}
                            item={item}
                            lane={lane}
                            now={now}
                            start={item.asset.id === startId}
                            canApprove={clean.has(item.asset.id)}
                          />
                        ))}
                      </ul>
                    );
                    if (!change) return <Fragment key={items[0].asset.id}>{rows}</Fragment>;
                    return (
                      <section key={change.key} className="space-y-3 rounded-lg border border-line-strong bg-subtle p-3">
                        <div>
                          <h2 className="font-semibold text-ink">
                            {change.changes.join(", ")}: {items.length} {items.length === 1 ? "ad" : "ads"}
                          </h2>
                          <p className="text-sm text-muted">
                            {offerChanges.offerNames.get(change.offerId) ?? "Linked offer"} changed. Check this change in each
                            ad; each gets its own decision.
                          </p>
                        </div>
                        {rows}
                      </section>
                    );
                  })}
                </div>
              </>
            ),
        }))}
      />
    </div>
  );
}

/** Keeps the lane's order, pulling ads reopened by one offer change up beside the first of them. */
function groupByOfferChange(lane: QueueLane, items: AssetListItem[], changes: Map<string, OfferChange>) {
  const groups: { change: OfferChange | null; items: AssetListItem[] }[] = [];
  for (const item of items) {
    const change = lane === "re_reviews" ? (changes.get(item.asset.id) ?? null) : null;
    const last = groups.at(-1);
    const group = change ? groups.find((g) => g.change?.key === change.key) : last && !last.change ? last : undefined;
    if (group) group.items.push(item);
    else groups.push({ change, items: [item] });
  }
  return groups;
}
