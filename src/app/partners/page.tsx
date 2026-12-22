import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { Badge, RiskBadge, SeverityBadge, StateBadge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { ensureDb } from "@/db";
import { formatDate, PARTNER_STATUS_LABELS } from "@/lib/labels";
import { getPartnerOverviews, MAX_REASON_CHARS, type PartnerOverview } from "@/lib/partners";
import { getCurrentUser } from "@/lib/session";
import { expireApprovals } from "@/lib/workflow";
import { StatusForm } from "./status-form";

export const metadata = { title: "Partners" };

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums text-ink">{value}</dd>
    </div>
  );
}

function firstPass({ firstPassRate, firstPassApprovals, adsDecided }: PartnerOverview): string {
  if (firstPassRate === null) return "No decisions yet";
  return `${Math.round(firstPassRate * 100)}% (${firstPassApprovals} of ${adsDecided})`;
}

export default async function PartnersPage() {
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return <RoleNotice needs="reviewer" redirectTo="/partners" />;
  await expireApprovals();
  const partners = await getPartnerOverviews();
  return (
    <>
      <PageHeader
        title="Partners"
        description="How each affiliate's ads fare in review, what gets flagged, and what is approved to run. Ads from a partner on probation are always high risk."
      />
      <div className="space-y-4">
        {partners.map((entry) => {
          const { partner, openAds, approvedAds, topRules, lastChange } = entry;
          return (
            <Card key={partner.id} className="min-w-0">
              <CardHeader className="flex flex-wrap items-center gap-3">
                <CardTitle>{partner.name}</CardTitle>
                <Badge tone={partner.status === "probation" ? "medium" : "positive"}>
                  {PARTNER_STATUS_LABELS[partner.status]}
                </Badge>
              </CardHeader>
              <CardBody className="space-y-5 text-sm">
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Stat label="Ads sent" value={entry.adsSent} />
                  <Stat label="Passed first time" value={firstPass(entry)} />
                  <Stat label="Open ads" value={openAds.length} />
                  <Stat label="Approved ads" value={approvedAds.length} />
                </dl>

                <section>
                  <h3 className="font-medium text-ink">Most-flagged rules</h3>
                  {topRules.length ? (
                    <ul className="mt-1.5 space-y-1.5">
                      {topRules.map((rule) => (
                        <li key={rule.id} className="flex items-start gap-2">
                          <SeverityBadge severity={rule.severity} />
                          <span className="min-w-0">
                            {rule.name}{" "}
                            <span className="whitespace-nowrap tabular-nums text-muted">
                              · {rule.times} {rule.times === 1 ? "time" : "times"}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-muted">Nothing flagged.</p>
                  )}
                </section>

                <div className="grid gap-5 lg:grid-cols-2">
                  <section>
                    <h3 className="font-medium text-ink">Open ads</h3>
                    {openAds.length ? (
                      <ul className="mt-1.5 space-y-2">
                        {openAds.map((ad) => (
                          <li key={ad.id} className="flex flex-wrap items-center gap-2">
                            <Link href={`/review/${ad.id}`} className="text-accent underline">
                              {ad.title}
                            </Link>
                            <StateBadge state={ad.state} role="reviewer" />
                            <RiskBadge risk={ad.risk} />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-muted">None.</p>
                    )}
                  </section>
                  <section>
                    <h3 className="font-medium text-ink">Approved ads</h3>
                    {approvedAds.length ? (
                      <ul className="mt-1.5 space-y-2">
                        {approvedAds.map((ad) => (
                          <li key={ad.id}>
                            <Link href={`/review/${ad.id}`} className="text-accent underline">
                              {ad.title}
                            </Link>
                            <span className="block text-muted">
                              {ad.approvalCode}, expires {ad.approvalExpiresAt ? formatDate(ad.approvalExpiresAt) : "not set"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-muted">None.</p>
                    )}
                  </section>
                </div>

                <div className="space-y-2 border-t border-line pt-4">
                  {lastChange ? (
                    <p className="text-muted">
                      {formatDate(lastChange.at)}: {lastChange.summary}
                    </p>
                  ) : null}
                  <StatusForm
                    partnerId={partner.id}
                    name={partner.name}
                    status={partner.status}
                    maxLength={MAX_REASON_CHARS}
                  />
                </div>
              </CardBody>
            </Card>
          );
        })}
      </div>
    </>
  );
}
