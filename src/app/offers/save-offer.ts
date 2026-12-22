import { eq } from "drizzle-orm";
import { db, ensureDb } from "@/db";
import * as t from "@/db/schema";
import { runCodeChecksOnly } from "@/lib/check/run-check";
import { getApprovedAssetsForOffer } from "@/lib/queries";
import type { OfferTerms } from "@/lib/types";
import { reopenForReReview, WorkflowError } from "@/lib/workflow";
import { describeChanges, offerSummary, parseTerms, type TermKey } from "./terms";

export type OfferSaveResult = {
  /** Empty when nothing changed. */
  changes: string[];
  /** The approved ads that now need re-review. */
  reopened: { id: string; title: string }[];
  /** Reopened ads whose code checks could not be re-run. */
  uncheckedIds: string[];
};

/**
 * Saves an offer and sends every approved ad linked to it back for re-review
 * (SPEC section 8). No AI call: only the code checks run again.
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

  const result: OfferSaveResult = { changes: saved.changes, reopened: [], uncheckedIds: [] };
  if (saved.changes.length === 0) return result;

  const summary = `Offer changed: ${saved.changes.join(", ")}`;
  for (const asset of await getApprovedAssetsForOffer(input.offerId)) {
    let versionId: string;
    try {
      const reopened = await reopenForReReview({
        assetId: asset.id,
        actorId: input.actorId,
        summary,
        detail: {
          reason: "offer_changed",
          offerId: input.offerId,
          offerVersion: saved.version,
          changes: saved.changes,
        },
      });
      versionId = reopened.currentVersionId;
    } catch (error) {
      // Someone else moved it out of approved in the meantime.
      if (error instanceof WorkflowError) continue;
      throw error;
    }
    result.reopened.push({ id: asset.id, title: asset.title });
    try {
      await runCodeChecksOnly(versionId);
    } catch (error) {
      // The ad is already back with Compliance, so carry on with the others.
      console.error(`Code checks failed for ${asset.id} after an offer change`, error);
      result.uncheckedIds.push(asset.id);
    }
  }
  return result;
}
