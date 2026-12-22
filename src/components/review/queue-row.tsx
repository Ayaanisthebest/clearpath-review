import { AffiliateBadge, Badge, RiskBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import {
  CHANNEL_LABELS,
  daysUntil,
  formatDate,
  formatDuration,
  formatLaunch,
  PRODUCT_LABELS,
} from "@/lib/labels";
import type { AssetListItem, QueueLane } from "@/lib/queries";
import { FastApprove } from "./fast-approve";

export function QueueRow({
  item,
  lane,
  start,
  canApprove,
  now,
}: {
  item: AssetListItem;
  lane: QueueLane;
  /** The ad to review next gets the prominent button. */
  start: boolean;
  canApprove: boolean;
  now: Date;
}) {
  const { asset, partner, openFindings, stateSince } = item;
  const waiting = lane === "waiting_on_marketing";
  const urgent = daysUntil(asset.launchDate, now) < 3;
  const since = formatDuration(now.getTime() - stateSince.getTime());
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-lg border bg-surface px-4 py-4 md:flex-row md:items-center md:justify-between md:gap-6",
        start ? "border-accent" : "border-line",
      )}
    >
      <div className="min-w-0 space-y-1.5">
        <h3 className="font-semibold text-ink">{asset.title}</h3>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted">
          <RiskBadge risk={asset.risk} />
          {asset.source === "affiliate" ? (
            <AffiliateBadge partnerName={partner?.name ?? "partner"} />
          ) : (
            <Badge>ClearPath marketing</Badge>
          )}
          {partner?.status === "probation" ? <Badge tone="medium">Partner on probation</Badge> : null}
          <span>
            {PRODUCT_LABELS[asset.product]} · {CHANNEL_LABELS[asset.channel]}
          </span>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
          <span>
            {openFindings} open {openFindings === 1 ? "finding" : "findings"}
          </span>
          <span className={urgent ? "font-semibold text-high" : undefined}>
            {formatLaunch(asset.launchDate, now)} ({formatDate(asset.launchDate)})
          </span>
          <span>
            {waiting
              ? `${asset.state === "fix_offered" ? "Asked to accept the fix" : "Asked to make changes"} · waiting ${since}`
              : `In queue ${since}`}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 md:max-w-xs md:justify-end">
        {canApprove ? <FastApprove assetId={asset.id} versionId={asset.currentVersionId} title={asset.title} /> : null}
        {start ? (
          <ButtonLink href={`/review/${asset.id}`} size="lg">
            Start reviewing
          </ButtonLink>
        ) : (
          <ButtonLink href={`/review/${asset.id}`} size="sm" variant="secondary" aria-label={`Open ${asset.title}`}>
            Open
          </ButtonLink>
        )}
      </div>
    </li>
  );
}
