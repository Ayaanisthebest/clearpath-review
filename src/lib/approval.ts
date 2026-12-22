import type { ApprovalRecord, Asset, AssetVersion, User } from "@/lib/types";

const APPROVAL_MONTHS = 12;

/** Example: CP-2026-0142 */
export function formatApprovalCode(year: number, sequence: number): string {
  return `CP-${year}-${String(sequence).padStart(4, "0")}`;
}

/** Key of the usage_counters row that holds the last approval number used in a year. */
export function approvalCounterKey(year: number): string {
  return `approval:${year}`;
}

export function approvalExpiry(approvedAt: Date): Date {
  const expires = new Date(approvedAt);
  expires.setUTCMonth(expires.getUTCMonth() + APPROVAL_MONTHS);
  return expires;
}

/** The exact version and use an approval is bound to. */
export function buildApprovalRecord(input: {
  asset: Pick<Asset, "product" | "channel" | "audience" | "placement">;
  version: Pick<AssetVersion, "id" | "number" | "contentHash">;
  reviewer: Pick<User, "id" | "name">;
  approvalCode: string;
  approvedAt: Date;
}): ApprovalRecord {
  const { asset, version, reviewer, approvalCode, approvedAt } = input;
  return {
    approvalCode,
    versionId: version.id,
    versionNumber: version.number,
    contentHash: version.contentHash,
    product: asset.product,
    channel: asset.channel,
    audience: asset.audience,
    placement: asset.placement,
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    approvedAt: approvedAt.toISOString(),
    expiresAt: approvalExpiry(approvedAt).toISOString(),
  };
}
