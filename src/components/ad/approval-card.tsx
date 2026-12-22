import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { CHANNEL_LABELS, formatDate, PRODUCT_LABELS } from "@/lib/labels";
import type { ApprovalRecord } from "@/lib/types";

export function ApprovalCard({ approval }: { approval: ApprovalRecord }) {
  const rows = [
    ["Approval code", approval.approvalCode],
    ["Approved version", `Version ${approval.versionNumber}`],
    ["Product", PRODUCT_LABELS[approval.product]],
    ["Channel", CHANNEL_LABELS[approval.channel]],
    ["Audience", approval.audience],
    ["Placement", approval.placement],
    ["Reviewer", approval.reviewerName],
    ["Approved on", formatDate(approval.approvedAt)],
    ["Expires", formatDate(approval.expiresAt)],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Approval record</CardTitle>
      </CardHeader>
      <CardBody>
        <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-3">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted">{label}</dt>
              <dd className="break-words font-medium text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      </CardBody>
    </Card>
  );
}
