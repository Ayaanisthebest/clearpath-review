import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { StatusBanner } from "@/components/layout/status-banner";
import { checkBanner } from "@/components/review/check-banner";
import { DoneNotice } from "@/components/review/done-notice";
import { getReReview, getRuleChoices, toView } from "@/components/review/load-review";
import { RunCheckButton } from "@/components/review/run-check-button";
import { ReviewWorkspace } from "@/components/review/workspace";
import { RiskBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { db, ensureDb } from "@/db";
import { defaultProvider } from "@/lib/check/ai-check";
import { aiCheckMissing } from "@/lib/check/fix-check";
import {
  CHANNEL_LABELS,
  DECISION_LABELS,
  formatDate,
  formatDateTime,
  formatLaunch,
  getExpiryNotice,
  getSourceLabel,
  PARTNER_STATUS_LABELS,
  PRODUCT_LABELS,
} from "@/lib/labels";
import { getAssetDetail, getEventsForAsset, getNextInQueue, getPartnerTrackRecord } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { expireApprovals, logReviewOpened } from "@/lib/workflow";

export const metadata = { title: "Review" };
// Running a check waits for the AI.
export const maxDuration = 120;

export default async function ReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string }>;
}) {
  const [{ id }, { done }] = await Promise.all([params, searchParams]);
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role !== "reviewer") redirect(`/ads/${encodeURIComponent(id)}`);
  await expireApprovals();
  const detail = await getAssetDetail(id);
  if (!detail) notFound();

  const { asset, submitter, partner, offer, currentVersion, latestCheckRun, latestAi, decisions, approval } = detail;
  const reviewable = asset.state === "with_compliance" || asset.state === "needs_re_review";
  // A prefetched link is not the reviewer opening the ad.
  if (reviewable && !(await headers()).has("next-router-prefetch")) {
    await logReviewOpened({ assetId: asset.id, versionId: currentVersion.id, actorId: user.id });
  }
  const [record, choices, comparison, next, events] = await Promise.all([
    partner ? getPartnerTrackRecord(partner.id) : null,
    getRuleChoices(detail),
    reviewable ? getReReview(detail) : null,
    reviewable ? null : getNextInQueue(id),
    getEventsForAsset(id),
  ]);
  // Findings the submitter chose not to fix.
  const left = new Set(events.flatMap((event) => (event.type === "finding_left" ? [event.detail.findingId] : [])));
  const findings = detail.findings.map((finding) => {
    const history = [
      comparison?.history.get(finding.id),
      left.has(finding.id) ? "Marketing left this one for you to decide." : null,
    ];
    return toView(finding, history.filter(Boolean).join(" ") || null);
  });
  const lastDecision = decisions[0];
  const expiry = approval ? getExpiryNotice(approval.expiresAt) : null;

  const unread = reviewable && latestCheckRun !== null && !currentVersion.contentText.trim();
  const banner =
    reviewable && latestCheckRun && !unread ? checkBanner(latestCheckRun, latestAi, defaultProvider() !== null) : null;
  const warning = !reviewable
    ? null
    : !latestCheckRun
      ? "This version has not been checked. Read the whole ad yourself."
      : unread
        ? "No checks ran: no text could be read from this upload. Read the file yourself before you decide."
        : (banner?.message ?? null);

  // Shown beside a disabled Approve. The workflow refuses it either way.
  const approveBlocked = reviewable && latestCheckRun ? await aiCheckMissing(db, currentVersion.id) : null;

  return (
    <div className="space-y-5">
      <DoneNotice assetId={done === id ? undefined : done} />
      <PageHeader
        title={asset.title}
        description={getSourceLabel(asset.source, partner?.name)}
        action={
          <div className="flex items-center gap-3">
            <RiskBadge risk={asset.risk} />
            <ButtonLink href="/queue" variant="secondary" size="sm">
              Back to queue
            </ButtonLink>
          </div>
        }
      />
      <StatusBanner
        state={asset.state}
        role={user.role}
        detail={
          asset.state === "approved" && approval
            ? `Approval ${approval.approvalCode}: version ${approval.versionNumber}, ${PRODUCT_LABELS[approval.product]}, ${CHANNEL_LABELS[approval.channel]}. Audience: ${approval.audience}. Placement: ${approval.placement}. Approved by ${approval.reviewerName} on ${formatDate(approval.approvedAt)}. Expires ${formatDate(approval.expiresAt)}.${expiry ? ` ${expiry}.` : ""}`
            : undefined
        }
      >
        {next ? <ButtonLink href={`/review/${next.asset.id}`}>Review the next ad</ButtonLink> : null}
      </StatusBanner>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg border border-line bg-surface px-5 py-4 text-sm lg:grid-cols-4">
        <Fact label="Product">{PRODUCT_LABELS[asset.product]}</Fact>
        <Fact label="Channel">{CHANNEL_LABELS[asset.channel]}</Fact>
        <Fact label="Audience">{asset.audience}</Fact>
        <Fact label="Placement">{asset.placement}</Fact>
        <Fact label="Linked offer">{offer ? `${offer.name}: ${offer.summary}` : "None"}</Fact>
        <Fact label="Launch date">
          {formatDate(asset.launchDate)} ({formatLaunch(asset.launchDate)})
        </Fact>
        <Fact label="Submitted by">{submitter.name}</Fact>
        <Fact label="Partner">
          {record
            ? `${record.partner.name} (${PARTNER_STATUS_LABELS[record.partner.status]}). ${record.adsSent} ${record.adsSent === 1 ? "ad" : "ads"} sent, ${record.firstPassRate === null ? "none decided yet" : `${Math.round(record.firstPassRate * 100)}% first-pass`}`
            : "None (internal)"}
        </Fact>
      </dl>

      {lastDecision && reviewable ? (
        <div className="rounded-lg border border-line bg-surface px-5 py-3 text-sm">
          <p>
            <span className="font-medium">Last decision:</span> {DECISION_LABELS[lastDecision.kind]} by{" "}
            {lastDecision.reviewerName}, {formatDateTime(lastDecision.createdAt)}
            {lastDecision.fixStatus === "declined" ? ". Marketing declined the fix and sent their own edit" : ""}
            {lastDecision.fixStatus === "withdrawn" ? ". The offered fix was withdrawn before it was accepted" : ""}.
          </p>
          {lastDecision.note ? <p className="mt-1 text-muted">“{lastDecision.note}”</p> : null}
          {comparison?.reReview.why ? <p className="mt-1 font-medium">{comparison.reReview.why}</p> : null}
        </div>
      ) : null}
      {!reviewable && asset.state !== "approved" && lastDecision?.note ? (
        <p className="text-sm text-muted">Your note: “{lastDecision.note}”</p>
      ) : null}
      {reviewable && !latestCheckRun ? <RunCheckButton assetId={asset.id} versionId={currentVersion.id} /> : null}
      {warning ? (
        <div className="space-y-2 rounded-lg border border-medium-line bg-medium-soft px-4 py-3 text-sm">
          <p>{warning}</p>
          {banner?.canRun || (unread && approveBlocked) ? (
            <RunCheckButton assetId={asset.id} versionId={currentVersion.id} label="Run the full check" />
          ) : null}
        </div>
      ) : null}
      {latestCheckRun?.injectionSuspected ? (
        <p className="rounded-lg border border-high-line bg-high-soft px-4 py-3 text-sm text-high">
          This ad contains text addressed to an automated reviewer. Read it carefully.
        </p>
      ) : null}

      <ReviewWorkspace
        key={currentVersion.id}
        assetId={asset.id}
        versionId={currentVersion.id}
        text={currentVersion.contentText}
        file={
          currentVersion.fileData && currentVersion.fileMime
            ? { mime: currentVersion.fileMime, data: currentVersion.fileData }
            : null
        }
        findings={findings}
        reReview={comparison?.reReview ?? null}
        rules={choices.options}
        passed={choices.passed}
        notFullyChecked={choices.notFullyChecked}
        reviewable={reviewable}
        approveBlocked={approveBlocked}
      />
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted">{label}</dt>
      <dd className="break-words text-ink">{children}</dd>
    </div>
  );
}
