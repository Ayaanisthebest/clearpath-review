import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { ensureDb } from "@/db";
import { PRODUCT_LABELS } from "@/lib/labels";
import { getOffers } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Check an ad" };

export default async function SubmitPage() {
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role === "reviewer") return <RoleNotice needs="submitter" redirectTo="/submit" />;
  const offers = await getOffers();
  return (
    <>
      <PageHeader title="Check an ad" description="The form goes here. These are the offers an ad can be linked to." />
      <ul className="space-y-2">
        {offers.map((offer) => (
          <li key={offer.id}>
            <span className="font-medium">{PRODUCT_LABELS[offer.product]}:</span> {offer.summary}
          </li>
        ))}
      </ul>
    </>
  );
}
