import Link from "next/link";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, Td } from "@/components/ui/table";
import { ensureDb } from "@/db";
import { formatDuration, PARTNER_STATUS_LABELS } from "@/lib/labels";
import { APPROVAL_WINDOW_DAYS, getDashboardMetrics } from "@/lib/metrics";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Throughput" };

const percent = (value: number | null) => (value === null ? "–" : `${Math.round(value * 100)}%`);
const oneDecimal = (value: number | null) => (value === null ? "–" : value.toFixed(1));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function Stat({ label, value, note }: { label: string; value: ReactNode; note: ReactNode }) {
  return (
    <Card className="px-5 py-4">
      <h2 className="text-sm font-medium text-muted">{label}</h2>
      <p className="mt-1 text-3xl font-semibold text-ink">{value}</p>
      <p className="mt-1 text-sm text-muted">{note}</p>
    </Card>
  );
}

/** One horizontal bar split in two, with every value also written out below it. */
function TimeSplit({ compliance, marketing }: { compliance: number; marketing: number }) {
  const total = compliance + marketing;
  if (total === 0) {
    return <p className="text-sm text-muted">No ad has been submitted yet. This fills in after the first submission.</p>;
  }
  const parts = [
    { label: "With Compliance", ms: compliance, color: "bg-accent" },
    { label: "Waiting on Marketing", ms: marketing, color: "bg-[#d97a1f]" },
  ];
  const days = (ms: number) => `${(ms / 86_400_000).toFixed(1)} days`;
  return (
    <>
      <div
        role="img"
        aria-label={parts.map((p) => `${p.label} ${percent(p.ms / total)}`).join(", ")}
        className="flex h-6 gap-0.5 overflow-hidden rounded"
      >
        {parts.map((part) =>
          part.ms > 0 ? (
            <div
              key={part.label}
              title={`${part.label}: ${days(part.ms)} (${percent(part.ms / total)})`}
              className={part.color}
              style={{ flexGrow: part.ms, flexBasis: 0 }}
            />
          ) : null,
        )}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
        {parts.map((part) => (
          <li key={part.label} className="flex items-center gap-2">
            <span aria-hidden className={`size-3 rounded-sm ${part.color}`} />
            <span className="text-ink">{part.label}</span>
            <span className="tabular-nums text-muted">
              {days(part.ms)} · {percent(part.ms / total)}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

export default async function DashboardPage() {
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return <RoleNotice needs="reviewer" redirectTo="/dashboard" />;
  const m = await getDashboardMetrics();
  return (
    <>
      <PageHeader title="Throughput" description="Calculated from the demo data in this workspace." />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat
          label={`Ads approved, last ${APPROVAL_WINDOW_DAYS} days`}
          value={m.approvedLast30Days}
          note={`${plural(m.everApproved, "ad")} approved in all`}
        />
        <Stat
          label="Median days, submission to approval"
          value={oneDecimal(m.medianDaysToApproval)}
          note={m.everApproved ? "From first submission to first approval" : "No ad has been approved yet"}
        />
        <Stat label="Review rounds per ad" value={oneDecimal(m.roundsPerAd)} note="Reviewer decisions before approval" />
        <Stat
          label="First-pass approval rate"
          value={percent(m.firstPassRate)}
          note={
            m.adsDecided
              ? `${m.firstPassApprovals} of ${plural(m.adsDecided, "decided ad")} approved as sent`
              : "No decisions yet"
          }
        />
        <Stat label="Issues fixed before review" value={m.fixedBeforeReview} note="Fixed before the ad was first submitted" />
        <Stat
          label="Ads in the review queue"
          value={m.queueSize}
          note={
            m.oldestInQueue ? (
              <>
                Oldest:{" "}
                <Link href={`/review/${m.oldestInQueue.assetId}`} className="text-accent underline">
                  {m.oldestInQueue.title}
                </Link>
                , waiting {formatDuration(m.oldestInQueue.ageMs)}
              </>
            ) : (
              "The queue is clear"
            )
          }
        />
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Time with Compliance vs time waiting on Marketing</CardTitle>
        </CardHeader>
        <CardBody>
          <TimeSplit compliance={m.withComplianceMs} marketing={m.withMarketingMs} />
        </CardBody>
      </Card>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <section className="min-w-0">
          <h2 className="mb-3 text-base font-semibold text-ink">Rules flagged most</h2>
          {m.topRules.length === 0 ? (
            <EmptyState title="No findings yet" action={<ButtonLink href="/rules">Open the rulebook</ButtonLink>}>
              Rules appear here once a check or a reviewer flags something.
            </EmptyState>
          ) : (
            <Table label="Rules flagged most" head={["Rule", "Times flagged", "Dismiss rate"]}>
              {m.topRules.map((rule) => (
                <tr key={rule.id}>
                  <Td>
                    <div className="w-64">
                      <Link href={`/rules#${rule.id}`} className="text-accent underline">
                        {rule.name}
                      </Link>
                    </div>
                  </Td>
                  <Td className="tabular-nums">{rule.timesFlagged}</Td>
                  <Td className="tabular-nums">{percent(rule.dismissRate)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </section>
        <section className="min-w-0">
          <h2 className="mb-3 text-base font-semibold text-ink">Partners</h2>
          {m.partners.length === 0 ? (
            <EmptyState title="No partners yet">Partners appear here once affiliates are set up.</EmptyState>
          ) : (
            <Table label="Partners" head={["Partner", "Status", "Ads sent", "First-pass rate"]}>
              {m.partners.map((record) => (
                <tr key={record.partner.id}>
                  <Td>{record.partner.name}</Td>
                  <Td>{PARTNER_STATUS_LABELS[record.partner.status]}</Td>
                  <Td className="tabular-nums">{record.adsSent}</Td>
                  <Td className="tabular-nums">
                    {record.firstPassRate === null ? "No decisions yet" : percent(record.firstPassRate)}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </section>
      </div>
    </>
  );
}
