import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { StatusBanner } from "@/components/layout/status-banner";
import { SeverityBadge } from "@/components/ui/badge";
import { Card, CardBody } from "@/components/ui/card";
import { ensureDb } from "@/db";
import { CHANNEL_LABELS, FINDING_STATUS_LABELS, PRODUCT_LABELS } from "@/lib/labels";
import { getAssetDetail, getPartnerTrackRecord } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Review" };

export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await ensureDb();
  const [user, detail] = await Promise.all([getCurrentUser(), getAssetDetail(id)]);
  if (!detail) notFound();
  if (user.role !== "reviewer") return <RoleNotice needs="reviewer" redirectTo={`/review/${id}`} />;
  const { asset, currentVersion, findings, partner } = detail;
  const record = partner ? await getPartnerTrackRecord(partner.id) : null;
  return (
    <div className="space-y-6">
      <PageHeader
        title={asset.title}
        description={[
          PRODUCT_LABELS[asset.product],
          CHANNEL_LABELS[asset.channel],
          record ? `${record.partner.name}: ${record.adsSent} ads sent` : "ClearPath marketing",
        ].join(", ")}
      />
      <StatusBanner state={asset.state} role={user.role} />
      <Card>
        <CardBody className="whitespace-pre-wrap">{currentVersion.contentText}</CardBody>
      </Card>
      <ul className="space-y-2">
        {findings.map((finding) => (
          <li key={finding.id}>
            <SeverityBadge severity={finding.severity} /> {finding.rule.name}: {finding.reason} (
            {FINDING_STATUS_LABELS[finding.status]})
          </li>
        ))}
      </ul>
    </div>
  );
}
