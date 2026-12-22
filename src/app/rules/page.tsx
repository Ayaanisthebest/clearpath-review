import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { SeverityBadge } from "@/components/ui/badge";
import { Table, Td } from "@/components/ui/table";
import { ensureDb } from "@/db";
import { CHECK_KIND_LABELS, RULE_TYPE_LABELS } from "@/lib/labels";
import { getRulesWithUsage } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Rulebook" };

export default async function RulesPage() {
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return <RoleNotice needs="reviewer" redirectTo="/rules" />;
  const rules = await getRulesWithUsage();
  return (
    <>
      <PageHeader title="Rulebook" />
      <Table label="Rulebook" head={["Rule", "Type", "Severity", "Checked by", "Times flagged", "Dismissed", "Guidance"]}>
        {rules.map((rule) => (
          <tr key={rule.id}>
            <Td>{rule.name}</Td>
            <Td>{RULE_TYPE_LABELS[rule.type]}</Td>
            <Td>
              <SeverityBadge severity={rule.severity} />
            </Td>
            <Td>{CHECK_KIND_LABELS[rule.checkKind]}</Td>
            <Td className="tabular-nums">{rule.timesFlagged}</Td>
            <Td className="tabular-nums">{rule.timesDismissed}</Td>
            <Td className="tabular-nums">{rule.guidance.length}</Td>
          </tr>
        ))}
      </Table>
    </>
  );
}
