import { eq } from "drizzle-orm";
import { db, ensureDb } from "@/db";
import * as t from "@/db/schema";
import { runCodeChecksOnly } from "@/lib/check/run-check";
import {
  getApprovedAssetsForOffer,
  getAssetsInProgressForOffer,
  getFixOfferedAssetsForOffer,
} from "@/lib/queries";
import type { Asset, OfferTerms } from "@/lib/types";
import { logEvent, reopenForReReview, withdrawOfferedFix, WorkflowError } from "@/lib/workflow";
import { describeChanges, offerSummary, parseTerms, type TermKey } from "./terms";

export type OfferSaveResult = {
  /** Empty when nothing changed. */
  changes: string[];
  /** The ads that now need re-review. `fixWithdrawn` ones were waiting on an offered fix. */
  reopened: { id: string; title: string; fixWithdrawn: boolean }[];
  /** Ads still in progress whose code checks ran again. Their state did not change. */
  rechecked: { id: string; title: string }[];
  /** Ads in either list whose code checks could not be re-run. */
  uncheckedIds: string[];
};

/**
 * Saves an offer and sends every ad linked to it that is approved, or has a fix waiting
 * to be accepted, back for re-review. Linked ads still in progress keep their state and
 * are checked against the new terms. No AI call: only the code checks run again.
 */
export async function saveOffer(input: {
  offerId: string;
  actorId: string;
  typed: (key: TermKey) => string;
  /** Only used when the offer has no terms to write a summary from. */
  summary?: string;
}): Promise<OfferSaveResult> {
  await ensureDb();
  const saved = await db.transaction(async (tx) => {
    const [offer] = await tx.select().from(t.offers).where(eq(t.offers.id, input.offerId)).for("update");
    if (!offer) throw new WorkflowError("This offer no longer exists. The demo data may have been reset.");
    const parsed = parseTerms(offer.product, offer.terms, input.typed);
    if ("error" in parsed) throw new WorkflowError(parsed.error);
    const terms: OfferTerms = parsed.terms;

    const changes = describeChanges(offer.product, offer.terms, terms);
    let summary = offerSummary(offer.product, terms);
    if (summary === null) {
      summary = input.summary?.trim() ?? "";
      if (!summary) throw new WorkflowError("Add a one-line summary of the offer.");
      if (summary.length > 300) throw new WorkflowError("Keep the summary under 300 characters.");
      if (summary !== offer.summary) changes.push(`summary “${offer.summary}” → “${summary}”`);
    }
    if (changes.length === 0) return { changes, version: offer.version };

    const version = offer.version + 1;
    await tx.update(t.offers).set({ terms, summary, version, updatedAt: new Date() }).where(eq(t.offers.id, offer.id));
    return { changes, version };
  });

  const result: OfferSaveResult = { changes: saved.changes, reopened: [], rechecked: [], uncheckedIds: [] };
  if (saved.changes.length === 0) return result;

  const changed = saved.changes.join(", ");
  const detail = {
    reason: "offer_changed",
    offerId: input.offerId,
    offerVersion: saved.version,
    changes: saved.changes,
  };

  async function sendBack(asset: Asset, fixWithdrawn: boolean) {
    const move = fixWithdrawn ? withdrawOfferedFix : reopenForReReview;
    let versionId: string;
    try {
      const moved = await move({
        assetId: asset.id,
        actorId: input.actorId,
        summary: `${fixWithdrawn ? "Offer changed while a fix was waiting" : "Offer changed"}: ${changed}`,
        detail,
      });
      versionId = moved.currentVersionId;
    } catch (error) {
      // Someone else moved it on in the meantime.
      if (error instanceof WorkflowError) return;
      throw error;
    }
    result.reopened.push({ id: asset.id, title: asset.title, fixWithdrawn });
    await recheck(asset.id, versionId);
  }

  /** False if the checks broke. The offer is saved either way, so carry on with the others. */
  async function recheck(assetId: string, versionId: string): Promise<boolean> {
    try {
      await runCodeChecksOnly(versionId);
      return true;
    } catch (error) {
      console.error(`Code checks failed for ${assetId} after an offer change`, error);
      result.uncheckedIds.push(assetId);
      return false;
    }
  }

  // Ads still in progress go first: a new finding then blocks a plain approval, and one
  // approved or offered a fix while we work is still caught by the two loops below.
  for (const asset of await getAssetsInProgressForOffer(input.offerId)) {
    if (await recheck(asset.id, asset.currentVersionId)) {
      await logEvent({
        assetId: asset.id,
        versionId: asset.currentVersionId,
        actorId: input.actorId,
        type: "offer_rechecked",
        summary: `Offer changed: ${changed}. Code checks re-run.`,
        detail,
      });
    }
    result.rechecked.push({ id: asset.id, title: asset.title });
  }

  // Waiting fixes first: one accepted while we work is then caught as an approved ad.
  for (const asset of await getFixOfferedAssetsForOffer(input.offerId)) await sendBack(asset, true);
  for (const asset of await getApprovedAssetsForOffer(input.offerId)) await sendBack(asset, false);
  // An ad that moved on and was reopened is listed once, as reopened.
  result.rechecked = result.rechecked.filter((ad) => !result.reopened.some((other) => other.id === ad.id));
  result.uncheckedIds = [...new Set(result.uncheckedIds)];
  return result;
}
