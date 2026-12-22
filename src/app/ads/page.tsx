import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { StateBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, Td } from "@/components/ui/table";
import { ensureDb } from "@/db";
import { CHANNEL_LABELS, formatDate, PRODUCT_LABELS } from "@/lib/labels";
import { getAssetsForSubmitter } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { expireApprovals } from "@/lib/workflow";

export const metadata = { title: "My submissions" };

export default async function AdsPage() {
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role === "reviewer") return <RoleNotice needs="submitter" redirectTo="/ads" />;
  await expireApprovals();
  const items = await getAssetsForSubmitter(user);
  return (
    <>
      <PageHeader title="My submissions" action={<ButtonLink href="/submit">Check an ad</ButtonLink>} />
      {items.length === 0 ? (
        <EmptyState title="No ads yet" action={<ButtonLink href="/submit">Check an ad</ButtonLink>}>
          Check your first ad to see it here.
        </EmptyState>
      ) : (
        <Table label="My submissions" head={["Title", "Product", "Channel", "State", "Open findings", "Launch date", "Last update"]}>
          {items.map(({ asset, unresolvedFindings }) => (
            <tr key={asset.id}>
              <Td>
                <Link href={`/ads/${asset.id}`} className="font-medium text-accent hover:underline">
                  {asset.title}
                </Link>
              </Td>
              <Td>{PRODUCT_LABELS[asset.product]}</Td>
              <Td>{CHANNEL_LABELS[asset.channel]}</Td>
              <Td>
                <StateBadge state={asset.state} role={user.role} />
              </Td>
              <Td className="tabular-nums">{unresolvedFindings}</Td>
              <Td>{formatDate(asset.launchDate)}</Td>
              <Td>{formatDate(asset.updatedAt)}</Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
