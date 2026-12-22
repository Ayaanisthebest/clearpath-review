import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ensureDb } from "@/db";
import { formatDate, PRODUCT_LABELS } from "@/lib/labels";
import {
  getApprovedAssetsForOffer,
  getAssetsInProgressForOffer,
  getFixOfferedAssetsForOffer,
  getOffers,
} from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { OfferForm } from "./offer-form";
import { formatTerm, TERM_FIELDS } from "./terms";

export const metadata = { title: "Offers" };

export default async function OffersPage() {
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return <RoleNotice needs="reviewer" redirectTo="/offers" />;
  const offers = await getOffers();
  const [approved, waiting, inProgress] = await Promise.all(
    [getApprovedAssetsForOffer, getFixOfferedAssetsForOffer, getAssetsInProgressForOffer].map((get) =>
      Promise.all(offers.map((offer) => get(offer.id))),
    ),
  );
  return (
    <>
      <PageHeader
        title="Offers"
        description="The terms ads are checked against. When an offer changes, its approved ads and waiting fixes come back for re-review, and ads still in progress are checked again."
      />
      {offers.length === 0 ? (
        <EmptyState title="No offers yet">Use Reset demo data in the top bar to restore them.</EmptyState>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        {offers.map((offer, index) => (
          <Card key={offer.id} className="min-w-0">
            <CardHeader>
              <CardTitle>{offer.name}</CardTitle>
              <p className="text-sm text-muted">
                {PRODUCT_LABELS[offer.product]} · version {offer.version} · updated {formatDate(offer.updatedAt)}
              </p>
            </CardHeader>
            <CardBody className="space-y-4 text-sm">
              <p>{offer.summary}</p>
              {TERM_FIELDS[offer.product].length ? (
                <dl className="space-y-1">
                  {TERM_FIELDS[offer.product].map((field) => (
                    <div key={field.key} className="flex justify-between gap-3">
                      <dt className="text-muted">{field.label}</dt>
                      <dd className="tabular-nums">{formatTerm(field, offer.terms[field.key])}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              <div>
                <h3 className="font-medium text-ink">Approved ads linked: {approved[index].length}</h3>
                {approved[index].length ? (
                  <ul className="mt-1 list-disc pl-5">
                    {approved[index].map((asset) => (
                      <li key={asset.id}>
                        <Link href={`/review/${asset.id}`} className="text-accent underline">
                          {asset.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <OfferForm
                offer={offer}
                effect={{
                  approved: approved[index].length,
                  waitingFixes: waiting[index].length,
                  inProgress: inProgress[index].length,
                }}
              />
            </CardBody>
          </Card>
        ))}
      </div>
    </>
  );
}
