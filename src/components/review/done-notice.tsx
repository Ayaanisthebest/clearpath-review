import { DECISION_LABELS } from "@/lib/labels";
import { getAssetDetail } from "@/lib/queries";

/** Confirms the decision just made. Read from the database, not from the URL. */
export async function DoneNotice({ assetId }: { assetId: string | undefined }) {
  const detail = assetId ? await getAssetDetail(assetId) : null;
  const decision = detail?.decisions[0];
  if (!detail || !decision) return null;
  const code = detail.approval?.approvalCode;
  return (
    <p role="status" className="rounded-lg border border-positive-line bg-positive-soft px-4 py-3 text-sm text-ink">
      <span className="font-medium">{DECISION_LABELS[decision.kind]}:</span> {detail.asset.title}
      {code ? ` (${code})` : ""}
    </p>
  );
}
