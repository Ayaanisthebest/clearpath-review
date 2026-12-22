import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { StatusBanner } from "@/components/layout/status-banner";
import { SeverityBadge } from "@/components/ui/badge";
import { Card, CardBody } from "@/components/ui/card";
import { ensureDb } from "@/db";
import { canAccessAsset } from "@/lib/access";
import { CHANNEL_LABELS, formatDateTime, PRODUCT_LABELS } from "@/lib/labels";
import { getAssetDetail, getEventsForAsset } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Ad" };

export default async function AdPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await ensureDb();
  const [user, detail] = await Promise.all([getCurrentUser(), getAssetDetail(id)]);
  if (!detail) notFound();
  const { asset, currentVersion, findings, submitter } = detail;
  if (user.role === "reviewer" || !canAccessAsset(user, asset)) {
    return <RoleNotice needs="submitter" userId={submitter.id} redirectTo={`/ads/${id}`} />;
  }
  const events = await getEventsForAsset(id);
  return (
    <div className="space-y-6">
      <PageHeader title={asset.title} description={`${PRODUCT_LABELS[asset.product]}, ${CHANNEL_LABELS[asset.channel]}`} />
      <StatusBanner state={asset.state} role={user.role} />
      <Card>
        <CardBody className="whitespace-pre-wrap">{currentVersion.contentText}</CardBody>
      </Card>
      <ul className="space-y-2">
        {findings.map((finding) => (
          <li key={finding.id}>
            <SeverityBadge severity={finding.severity} /> {finding.rule.name}: {finding.reason}
          </li>
        ))}
      </ul>
      <ul className="space-y-1 text-sm text-muted">
        {events.map((event) => (
          <li key={event.id}>
            {formatDateTime(event.createdAt)}: {event.summary}
          </li>
        ))}
      </ul>
    </div>
  );
}
