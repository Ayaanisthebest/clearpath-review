import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { db, ensureDb } from "@/db";
import * as t from "@/db/schema";
import { getOffers } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { SubmitForm } from "./submit-form";

export const metadata = { title: "Check an ad" };
// The action waits for the AI.
export const maxDuration = 120;

export default async function SubmitPage() {
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role === "reviewer") return <RoleNotice needs="submitter" redirectTo="/submit" />;
  const [offers, rules] = await Promise.all([getOffers(), db.select().from(t.rules)]);
  const inTwoWeeks = new Date();
  inTwoWeeks.setUTCDate(inTwoWeeks.getUTCDate() + 14);
  return (
    <>
      <PageHeader
        title="Check an ad"
        description="Paste or upload your ad. You get findings you can fix before a reviewer sees it."
      />
      <SubmitForm
        source={user.role === "affiliate" ? "affiliate" : "internal"}
        offers={offers.map((o) => ({ id: o.id, product: o.product, label: `${o.name}: ${o.summary}` }))}
        rules={rules.map(({ id, type, active, products, channels, appliesToSource }) => ({
          id,
          type,
          active,
          products,
          channels,
          appliesToSource,
        }))}
        defaultLaunchDate={inTwoWeeks.toISOString().slice(0, 10)}
      />
    </>
  );
}
