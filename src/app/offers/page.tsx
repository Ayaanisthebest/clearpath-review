import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { ensureDb } from "@/db";
import { getApprovedAssetsForOffer, getOffers } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Offers" };

export default async function OffersPage() {
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return <RoleNotice needs="reviewer" redirectTo="/offers" />;
  const offers = await getOffers();
  const approved = await Promise.all(offers.map((offer) => getApprovedAssetsForOffer(offer.id)));
  return (
    <>
      <PageHeader title="Offers" />
      <div className="grid gap-4 md:grid-cols-3">
        {offers.map((offer, index) => (
          <Card key={offer.id}>
            <CardHeader>
              <CardTitle>{offer.name}</CardTitle>
            </CardHeader>
            <CardBody className="space-y-2 text-sm">
              <p>{offer.summary}</p>
              <p className="text-muted">
                Version {offer.version}. Approved ads linked: {approved[index].length}
              </p>
            </CardBody>
          </Card>
        ))}
      </div>
    </>
  );
}
