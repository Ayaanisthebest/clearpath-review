import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { Table, Td } from "@/components/ui/table";
import { ensureDb } from "@/db";
import { getPartnerTrackRecords } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Throughput" };

export default async function DashboardPage() {
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return <RoleNotice needs="reviewer" redirectTo="/dashboard" />;
  const partners = await getPartnerTrackRecords();
  return (
    <>
      <PageHeader title="Throughput" description="Calculated from the demo data in this workspace." />
      <Table label="Partners" head={["Partner", "Ads sent", "First-pass rate"]}>
        {partners.map((record) => (
          <tr key={record.partner.id}>
            <Td>{record.partner.name}</Td>
            <Td className="tabular-nums">{record.adsSent}</Td>
            <Td className="tabular-nums">
              {record.firstPassRate === null ? "No decisions yet" : `${Math.round(record.firstPassRate * 100)}%`}
            </Td>
          </tr>
        ))}
      </Table>
    </>
  );
}
