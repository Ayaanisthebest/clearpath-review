import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { RiskBadge } from "@/components/ui/badge";
import { Table, Td } from "@/components/ui/table";
import { ensureDb } from "@/db";
import { CHANNEL_LABELS, formatLaunch, getSourceLabel, PRODUCT_LABELS } from "@/lib/labels";
import { getQueueLanes, QUEUE_LANES, type QueueLane } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Review queue" };

const LANE_LABELS: Record<QueueLane, string> = {
  needs_review: "Needs review",
  re_reviews: "Re-reviews",
  fast_track: "Fast-track",
  waiting_on_marketing: "Waiting on marketing",
};

export default async function QueuePage() {
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return <RoleNotice needs="reviewer" redirectTo="/queue" />;
  const lanes = await getQueueLanes();
  return (
    <>
      <PageHeader title="Review queue" />
      <div className="space-y-8">
        {QUEUE_LANES.map((lane) => (
          <section key={lane}>
            <h2 className="mb-3 text-lg font-semibold">
              {LANE_LABELS[lane]} ({lanes[lane].length})
            </h2>
            <Table label={LANE_LABELS[lane]} head={["Title", "Source", "Product", "Channel", "Risk", "Open findings", "Launch"]}>
              {lanes[lane].map(({ asset, partner, openFindings }) => (
                <tr key={asset.id}>
                  <Td>
                    <Link href={`/review/${asset.id}`} className="font-medium text-accent hover:underline">
                      {asset.title}
                    </Link>
                  </Td>
                  <Td>{getSourceLabel(asset.source, partner?.name)}</Td>
                  <Td>{PRODUCT_LABELS[asset.product]}</Td>
                  <Td>{CHANNEL_LABELS[asset.channel]}</Td>
                  <Td>
                    <RiskBadge risk={asset.risk} />
                  </Td>
                  <Td className="tabular-nums">{openFindings}</Td>
                  <Td>{formatLaunch(asset.launchDate)}</Td>
                </tr>
              ))}
            </Table>
          </section>
        ))}
      </div>
    </>
  );
}
