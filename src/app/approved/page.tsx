import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass, ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, toOptions } from "@/components/ui/select";
import { ensureDb } from "@/db";
import { CHANNEL_LABELS, formatDate, PRODUCT_LABELS } from "@/lib/labels";
import { getApprovedLibrary } from "@/lib/library";
import { getCurrentUser } from "@/lib/session";
import { CHANNELS, PRODUCTS, type Channel, type Product } from "@/lib/types";
import { expireApprovals } from "@/lib/workflow";
import { ReuseWording } from "./reuse-wording";

export const metadata = { title: "Approved ads" };

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export default async function ApprovedPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await ensureDb();
  const user = await getCurrentUser();
  await expireApprovals();
  const params = await searchParams;
  const q = first(params.q).slice(0, 200);
  const product = PRODUCTS.find((p) => p === first(params.product)) ?? ("" as Product | "");
  const channel = CHANNELS.find((c) => c === first(params.channel)) ?? ("" as Channel | "");
  const reviewer = user.role === "reviewer";
  const entries = await getApprovedLibrary(user, { q, product, channel });
  const filtered = Boolean(q.trim() || product || channel);

  return (
    <>
      <PageHeader
        title="Approved ads"
        description={
          reviewer
            ? "Every approval in force, with the exact wording and use it covers."
            : user.role === "affiliate"
              ? "Your company's approved ads. Start from wording that has already passed instead of writing it again."
              : "Your approved ads. Start from wording that has already passed instead of writing it again."
        }
      />

      {reviewer ? (
        <div className="mb-5 rounded-lg border border-line bg-surface px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <a href="/api/export/approved" download className={buttonClass("secondary", "sm")}>
              Download approved library (CSV)
            </a>
            <a href="/api/export/review-log" download className={buttonClass("secondary", "sm")}>
              Download full review log (CSV)
            </a>
          </div>
          <p className="mt-2 text-sm text-muted">
            CSV opens in Excel. Both files hold everything, whatever is searched below. Text that Excel would run as a
            formula is prefixed with an apostrophe.
          </p>
        </div>
      ) : null}

      <form action="/approved" role="search" className="mb-5 flex flex-wrap items-end gap-3">
        <div className="min-w-0 grow basis-64">
          <Field label="Search" htmlFor="q">
            <Input id="q" name="q" type="search" defaultValue={q} placeholder="Words, partner or approval code" />
          </Field>
        </div>
        <div className="min-w-0 grow basis-40 sm:grow-0">
          <Field label="Product" htmlFor="product">
            <Select id="product" name="product" options={toOptions(PRODUCT_LABELS)} placeholder="All products" defaultValue={product} />
          </Field>
        </div>
        <div className="min-w-0 grow basis-40 sm:grow-0">
          <Field label="Channel" htmlFor="channel">
            <Select id="channel" name="channel" options={toOptions(CHANNEL_LABELS)} placeholder="All channels" defaultValue={channel} />
          </Field>
        </div>
        <Button type="submit">Search</Button>
        {filtered ? (
          <Link href="/approved" className="py-2 text-sm text-accent underline">
            Clear
          </Link>
        ) : null}
      </form>

      {entries.length === 0 ? (
        <EmptyState title={filtered ? "No approved ad matches" : "No approved ads yet"}>
          {filtered ? "Try fewer words, or clear the filters." : "An ad appears here once it is approved."}
        </EmptyState>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted" role="status">
            {entries.length} approved {entries.length === 1 ? "ad" : "ads"}
          </p>
          <ul className="space-y-3">
            {entries.map(({ asset, text, hasFile, approval, partnerName, submitterName }) => {
              const covers = approval ?? { ...asset, versionNumber: null };
              return (
                <li key={asset.id}>
                  <Card className="min-w-0">
                    <CardBody className="space-y-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="positive">{asset.approvalCode}</Badge>
                        <h2 className="min-w-0 text-base font-semibold text-ink">
                          <Link href={reviewer ? `/review/${asset.id}` : `/ads/${asset.id}`} className="hover:underline">
                            {asset.title}
                          </Link>
                        </h2>
                        <span className="text-muted">
                          {partnerName ? `Affiliate: ${partnerName}` : "ClearPath marketing"}
                          {reviewer ? `, sent by ${submitterName}` : ""}
                        </span>
                      </div>

                      {text.trim() ? (
                        <p className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-subtle px-3 py-2" tabIndex={0}>
                          {text}
                        </p>
                      ) : (
                        <p className="text-muted">No typed text. The approval covers the uploaded file.</p>
                      )}

                      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                        {[
                          ["Version", covers.versionNumber ?? "not recorded"],
                          ["Product", PRODUCT_LABELS[covers.product]],
                          ["Channel", CHANNEL_LABELS[covers.channel]],
                          ["Audience", covers.audience],
                          ["Placement", covers.placement],
                          ["Expires", asset.approvalExpiresAt ? formatDate(asset.approvalExpiresAt) : "not set"],
                        ].map(([label, value]) => (
                          <div key={label} className="min-w-0">
                            <dt className="text-muted">{label}</dt>
                            <dd className="break-words text-ink">{value}</dd>
                          </div>
                        ))}
                      </dl>
                      {hasFile && text.trim() ? (
                        <p className="text-muted">The approval also covers the uploaded image or PDF.</p>
                      ) : null}

                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <ButtonLink href={reviewer ? `/review/${asset.id}` : `/ads/${asset.id}`} size="sm" variant="ghost">
                          Open the ad
                        </ButtonLink>
                        {!reviewer && text.trim() ? (
                          <div className="min-w-0 flex-1 basis-56 [&>div]:flex [&>div]:flex-col [&>div]:items-end">
                            <ReuseWording text={text} product={PRODUCT_LABELS[covers.product]} channel={CHANNEL_LABELS[covers.channel]} />
                          </div>
                        ) : null}
                      </div>
                    </CardBody>
                  </Card>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}
