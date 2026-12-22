import { PageHeader } from "@/components/layout/page-header";
import { RoleNotice } from "@/components/layout/role-notice";
import { db, ensureDb } from "@/db";
import * as t from "@/db/schema";
import { getReusableAd } from "@/lib/library";
import { getOffers } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { expireApprovals } from "@/lib/workflow";
import { SubmitForm } from "./submit-form";

export const metadata = { title: "Check an ad" };
// The action waits for the AI.
export const maxDuration = 120;

export default async function SubmitPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  await ensureDb();
  const user = await getCurrentUser();
  if (user.role === "reviewer") return <RoleNotice needs="submitter" redirectTo="/submit" />;
  const [offers, rules] = await Promise.all([getOffers(), db.select().from(t.rules)]);
  const { from } = await searchParams;
  if (from) await expireApprovals();
  // Null unless this person may see the ad (canAccessAsset) and it is approved now.
  const source = typeof from === "string" ? await getReusableAd(user, from) : null;
  // What the approval covers.
  const covers = source ? (source.approval ?? source.asset) : null;
  const inTwoWeeks = new Date();
  inTwoWeeks.setUTCDate(inTwoWeeks.getUTCDate() + 14);
  return (
    <>
      <PageHeader
        title="Check an ad"
        description="Paste or upload your ad. You get findings you can fix before a reviewer sees it."
      />
      {source ? (
        <p className="mb-5 max-w-3xl rounded-lg border border-line bg-surface px-4 py-3 text-sm text-ink">
          Started from approved ad {source.asset.approvalCode}. Any change is reviewed again.
          {source.hasFile ? " Its image or PDF is not copied: upload it again if the new ad uses it." : ""}
        </p>
      ) : from ? (
        <p role="alert" className="mb-5 max-w-3xl rounded-lg border border-medium-line bg-medium-soft px-4 py-3 text-sm">
          That ad can&apos;t be reused: it is not approved now, or it is not one of yours.
        </p>
      ) : null}
      <SubmitForm
        // A different starting ad starts the form afresh.
        key={source?.asset.id ?? "blank"}
        initial={
          source && covers
            ? {
                text: source.text,
                product: covers.product,
                channel: covers.channel,
                audience: covers.audience,
                placement: covers.placement,
                offerId: source.asset.offerId ?? "",
              }
            : undefined
        }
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
