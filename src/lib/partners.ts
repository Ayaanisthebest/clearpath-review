import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { db, ensureDb, type Tx } from "@/db";
import * as t from "@/db/schema";
import { getPartnerTrackRecords, type PartnerTrackRecord } from "@/lib/queries";
import type { Asset, PartnerStatus, Risk, Severity } from "@/lib/types";
import { logEvent, WorkflowError } from "@/lib/workflow";

/** Affiliate partners: what the reviewer sees about each one, and probation. Server only. */

export const MAX_REASON_CHARS = 300;
const TOP_RULES = 3;
/** How a probation event is told apart from other `details_changed` events. */
const STATUS_REASON = "partner_status";

export type PartnerOverview = PartnerTrackRecord & {
  topRules: { id: string; name: string; severity: Severity; times: number }[];
  /** Sent and not approved, oldest launch first. */
  openAds: Asset[];
  approvedAds: Asset[];
  /** The last time a reviewer changed the status, or null if it came with the demo data. */
  lastChange: { summary: string; at: Date } | null;
};

export async function getPartnerOverviews(): Promise<PartnerOverview[]> {
  await ensureDb();
  const [records, assets, findings, changes] = await Promise.all([
    getPartnerTrackRecords(),
    db.select().from(t.assets).where(ne(t.assets.state, "draft")).orderBy(asc(t.assets.launchDate)),
    db
      .select({
        partnerId: t.assets.partnerId,
        ruleId: t.rules.id,
        name: t.rules.name,
        severity: t.rules.severity,
      })
      .from(t.findings)
      .innerJoin(t.assets, eq(t.findings.assetId, t.assets.id))
      .innerJoin(t.rules, eq(t.findings.ruleId, t.rules.id))
      // A problem carried into a later version counts once; a dismissed one is not a problem.
      .where(and(isNull(t.findings.carriedFromFindingId), ne(t.findings.status, "dismissed"), ne(t.assets.state, "draft"))),
    db
      .select({ summary: t.events.summary, detail: t.events.detail, at: t.events.createdAt })
      .from(t.events)
      .where(eq(t.events.type, "details_changed"))
      .orderBy(desc(t.events.createdAt)),
  ]);

  return records.map((record) => {
    const id = record.partner.id;
    const own = assets.filter((asset) => asset.partnerId === id);
    const rules = new Map<string, PartnerOverview["topRules"][number]>();
    for (const row of findings) {
      if (row.partnerId !== id) continue;
      const rule = rules.get(row.ruleId) ?? { id: row.ruleId, name: row.name, severity: row.severity, times: 0 };
      rule.times += 1;
      rules.set(row.ruleId, rule);
    }
    const change = changes.find((e) => e.detail.reason === STATUS_REASON && e.detail.partnerId === id);
    return {
      ...record,
      topRules: [...rules.values()]
        .sort((a, b) => b.times - a.times || a.name.localeCompare(b.name))
        .slice(0, TOP_RULES),
      openAds: own.filter((asset) => asset.state !== "approved"),
      approvedAds: own.filter((asset) => asset.state === "approved"),
      lastChange: change ? { summary: change.summary, at: change.at } : null,
    };
  });
}

/** The risk a check would give this ad without probation. Null if it was never checked. */
async function riskFromLastCheck(tx: Tx, asset: Asset): Promise<Risk | null> {
  const runs = await tx
    .select({ run: t.checkRuns })
    .from(t.checkRuns)
    .innerJoin(t.assetVersions, eq(t.checkRuns.versionId, t.assetVersions.id))
    .where(eq(t.assetVersions.assetId, asset.id))
    .orderBy(desc(t.assetVersions.number), desc(t.checkRuns.createdAt))
    .limit(1);
  const run = runs[0]?.run;
  if (!run) return null;
  const open = await tx
    .select({ severity: t.findings.severity })
    .from(t.findings)
    .where(and(eq(t.findings.versionId, run.versionId), inArray(t.findings.status, ["open", "agreed"])));
  if (run.status !== "ok" || run.injectionSuspected || open.some((f) => f.severity === "high")) return "high";
  return open.some((f) => f.severity === "medium") ? "medium" : "low";
}

/**
 * Puts a partner on probation or takes them off. The queue only fast-tracks low-risk ads and
 * a check gives every ad from a probation partner high risk, so the risk of the partner's
 * unapproved ads is set here too: the effect is immediate, not only from the next check.
 *
 * `events` needs an ad, so the change is written to the history of each of the partner's ads.
 */
export async function setPartnerStatus(input: {
  partnerId: string;
  status: PartnerStatus;
  reason: string;
  actorId: string;
}): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new WorkflowError("Give a reason for the change.");
  if (reason.length > MAX_REASON_CHARS) throw new WorkflowError(`Keep the reason under ${MAX_REASON_CHARS} characters.`);
  if (input.status !== "active" && input.status !== "probation") throw new WorkflowError("Unknown partner status.");
  await ensureDb();
  await db.transaction(async (tx) => {
    const [actor] = await tx.select().from(t.users).where(eq(t.users.id, input.actorId));
    if (actor?.role !== "reviewer") throw new WorkflowError("Only a reviewer can change a partner's status.");
    const [partner] = await tx.select().from(t.partners).where(eq(t.partners.id, input.partnerId)).for("update");
    if (!partner) throw new WorkflowError("This partner no longer exists. The demo data may have been reset.");
    if (partner.status === input.status) {
      throw new WorkflowError(
        input.status === "probation" ? `${partner.name} is already on probation.` : `${partner.name} is not on probation.`,
      );
    }
    await tx.update(t.partners).set({ status: input.status }).where(eq(t.partners.id, partner.id));

    const ads = await tx.select().from(t.assets).where(eq(t.assets.partnerId, partner.id)).for("update");
    const what = input.status === "probation" ? `put ${partner.name} on probation` : `took ${partner.name} off probation`;
    for (const ad of ads) {
      if (ad.state !== "approved") {
        const risk = input.status === "probation" ? "high" : await riskFromLastCheck(tx, ad);
        if (risk && risk !== ad.risk) await tx.update(t.assets).set({ risk }).where(eq(t.assets.id, ad.id));
      }
      await logEvent(
        {
          assetId: ad.id,
          versionId: ad.currentVersionId,
          actorId: actor.id,
          type: "details_changed",
          summary: `${actor.name} ${what}: ${reason}`,
          // No `from` or `to`: those mean a change of the ad's state.
          detail: { reason: STATUS_REASON, partnerId: partner.id, partnerStatus: input.status, note: reason },
        },
        tx,
      );
    }
  });
}
