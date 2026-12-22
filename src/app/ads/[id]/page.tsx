import { notFound, redirect } from "next/navigation";
import { offeredFix } from "@/lib/check/text";
import { AdWorkspace } from "@/components/ad/ad-workspace";
import { ApprovalCard } from "@/components/ad/approval-card";
import { EditDetails } from "@/components/ad/edit-details";
import { History } from "@/components/ad/history";
import type { FindingCardData } from "@/components/findings/types";
import { PageHeader } from "@/components/layout/page-header";
import { OtherPersonsAd } from "@/components/layout/role-notice";
import { Tabs } from "@/components/ui/tabs";
import { db, ensureDb } from "@/db";
import * as t from "@/db/schema";
import { DEFAULT_PLACEMENT } from "@/app/submit/defaults";
import { canAccessAsset } from "@/lib/access";
import { ruleOutcomes } from "@/lib/check/checkers";
import { productMismatch } from "@/lib/check/product";
import { CHANNEL_LABELS, formatLaunch, getExpiryNotice, PRODUCT_LABELS } from "@/lib/labels";
import { getAssetDetail, getEventsForAsset, getOffers, getVersionsForAsset } from "@/lib/queries";
import { ruleApplies } from "@/lib/rules/select-rules";
import { getCurrentUser } from "@/lib/session";
import { expireApprovals } from "@/lib/workflow";

export const metadata = { title: "Ad" };
// Re-check waits for the AI.
export const maxDuration = 120;

export default async function AdPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role === "reviewer") redirect(`/review/${id}`);
  await expireApprovals();
  const detail = await getAssetDetail(id);
  if (!detail) notFound();
  const { asset, currentVersion, latestCheckRun, latestAi, decisions, approval } = detail;
  if (!canAccessAsset(user, asset)) {
    return <OtherPersonsAd owner={detail.submitter} redirectTo={`/ads/${id}`} />;
  }
  const [events, versions, rules, offers] = await Promise.all([
    getEventsForAsset(id),
    getVersionsForAsset(id),
    db.select().from(t.rules),
    getOffers(),
  ]);

  const left = new Set(events.filter((e) => e.type === "finding_left").map((e) => e.detail.findingId));
  const findings: FindingCardData[] = detail.findings
    .filter((f) => f.status !== "fixed_by_submitter")
    .map((f) => ({
      id: f.id,
      ruleName: f.rule.name,
      ruleType: f.rule.type,
      citation: f.rule.sourceCitation,
      sourceUrl: f.rule.sourceUrl,
      statusNote: f.rule.statusNote,
      severity: f.severity,
      status: f.status,
      origin: f.origin,
      quote: f.quote,
      missingElement: f.missingElement,
      reason: f.reason,
      suggestedFix: offeredFix(f),
      dismissReason: f.dismissReason,
      leftForReviewer: left.has(f.id),
      guidance: f.guidance,
    }));
  const outcomes = ruleOutcomes(
    latestCheckRun,
    rules.filter((rule) => ruleApplies(rule, asset)),
    new Set(findings.map((f) => detail.findings.find((d) => d.id === f.id)!.ruleId)),
  );
  const listed = (list: typeof rules) => list.map(({ id, name, sourceCitation }) => ({ id, name, citation: sourceCitation }));
  const fixedCount = events
    .filter((e) => e.type === "finding_fixed" && e.versionId === currentVersion.id)
    .reduce((sum, e) => sum + ((e.detail.findingIds as string[] | undefined)?.length ?? 0), 0);

  const offered = asset.state === "fix_offered" ? decisions.find((d) => d.fixStatus === "offered") : undefined;
  const changes = asset.state === "changes_requested" ? decisions.find((d) => d.kind === "request_changes") : undefined;

  return (
    <>
      <PageHeader
        title={asset.title}
        description={`${PRODUCT_LABELS[asset.product]}, ${CHANNEL_LABELS[asset.channel]}, ${asset.placement === DEFAULT_PLACEMENT ? "placement not specified" : asset.placement}. Audience: ${asset.audience}. Linked offer: ${detail.offer?.name ?? "none"}. ${formatLaunch(asset.launchDate)}.`}
        action={
          <EditDetails
            assetId={asset.id}
            state={asset.state}
            values={{
              title: asset.title,
              product: asset.product,
              channel: asset.channel,
              audience: asset.audience,
              placement: asset.placement,
              launchDate: asset.launchDate,
              offerId: asset.offerId ?? "",
            }}
            offers={offers.map((o) => ({ id: o.id, product: o.product, name: o.name }))}
          />
        }
      />
      <Tabs
        label="Ad sections"
        items={[
          {
            id: "ad",
            label: "Ad",
            content: (
              <AdWorkspace
                // A new version or state starts the editor afresh.
                key={`${currentVersion.id}-${currentVersion.contentHash}-${asset.state}`}
                assetId={asset.id}
                state={asset.state}
                role={user.role}
                text={currentVersion.contentText}
                file={
                  currentVersion.fileData && currentVersion.fileMime
                    ? { mime: currentVersion.fileMime, url: `data:${currentVersion.fileMime};base64,${currentVersion.fileData}` }
                    : null
                }
                findings={findings}
                productSwitch={
                  findings.some((x) => x.status !== "dismissed" && detail.findings.find((d) => d.id === x.id)?.ruleId === "SYS-PRODUCT")
                    ? productMismatch(currentVersion.contentText, asset.product)?.product ?? null
                    : null
                }
                passed={listed(outcomes.passed)}
                notFullyChecked={listed(outcomes.notFullyChecked)}
                check={
                  latestCheckRun
                    ? {
                        status: latestCheckRun.status,
                        ai: latestAi?.state ?? null,
                        reason: latestCheckRun.statusReason,
                        ruleCount: latestCheckRun.ruleIdsChecked.length,
                      }
                    : null
                }
                ruleCount={rules.filter((rule) => ruleApplies(rule, asset)).length}
                fixedCount={fixedCount}
                sentBackAsIs={currentVersion.id === detail.lastReviewedVersion?.id}
                offer={
                  offered?.fixText
                    ? {
                        fixText: offered.fixText,
                        note: offered.note,
                        reviewer: offered.reviewerName,
                        editedSince: offered.versionId !== currentVersion.id,
                      }
                    : null
                }
                changesNote={changes?.note ? { note: changes.note, reviewer: changes.reviewerName } : null}
                approval={approval ? <ApprovalCard approval={approval} /> : null}
                detailsKey={[asset.title, asset.launchDate, asset.product, asset.channel, asset.audience, asset.placement, asset.offerId].join("|")}
                expiryNotice={approval ? getExpiryNotice(approval.expiresAt) : null}
              />
            ),
          },
          { id: "history", label: "History", content: <History events={events} versions={versions} /> },
        ]}
      />
    </>
  );
}
