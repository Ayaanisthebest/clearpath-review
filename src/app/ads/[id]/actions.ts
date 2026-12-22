"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DEFAULT_AUDIENCE, DEFAULT_PLACEMENT } from "@/app/submit/defaults";
import { titleFromFile } from "@/app/submit/title-from-file";
import { canAccessAsset } from "@/lib/access";
import { checkText, InputError, readUpload } from "@/lib/check/input";
import { runCheck } from "@/lib/check/run-check";
import { getAssetDetail, getLatestCheckRun, getOffers } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { CHANNELS, PRODUCTS, type Product } from "@/lib/types";
import {
  acceptFix,
  createVersion,
  declineFix,
  logEvent,
  resubmit,
  submitAsset,
  updateAssetDetails,
  updateAssetUse,
  WorkflowError,
} from "@/lib/workflow";

export type ActionResult = { error: string | null };

async function asOwner(assetId: string) {
  const [user, detail] = await Promise.all([getCurrentUser(), getAssetDetail(assetId)]);
  if (!detail) throw new WorkflowError("This ad no longer exists. The demo data may have been reset.");
  if (user.role === "reviewer" || !canAccessAsset(user, detail.asset)) {
    throw new WorkflowError("Only the person who submitted this ad can do that. Switch user to continue.");
  }
  return { user, detail };
}

async function attempt(assetId: string, run: () => Promise<void>): Promise<ActionResult> {
  try {
    await run();
    return { error: null };
  } catch (error) {
    if (error instanceof WorkflowError || error instanceof InputError) return { error: error.message };
    console.error(error);
    return { error: "Something went wrong. Try again." };
  } finally {
    revalidatePath(`/ads/${assetId}`);
    revalidatePath("/ads");
  }
}

/**
 * Saves what is in the editor and checks it. With intent "submit", also sends the ad to
 * Compliance. Fields: `text`, `intent`, optionally `file` or `removeFile`.
 */
export async function saveAction(assetId: string, formData: FormData): Promise<ActionResult> {
  return attempt(assetId, async () => {
    const { user, detail } = await asOwner(assetId);
    const submit = formData.get("intent") === "submit";
    const { asset } = detail;
    let version = detail.currentVersion;

    const upload = await readUpload(formData.get("file"));
    const file = upload
      ? { fileMime: upload.mime, fileData: upload.data }
      : formData.get("removeFile")
        ? { fileMime: null, fileData: null }
        : {};
    const contentText = checkText(String(formData.get("text") ?? ""));
    // Rejects the states in which the ad can't be edited.
    ({ version } = await createVersion({ assetId, actorId: user.id, contentText, ...file }));
    if (!submit || !(await getLatestCheckRun(version.id))) await runCheck(version.id);
    // A file whose first check read nothing may be readable now.
    await titleFromFile(assetId, user.id);
    if (!submit) return;

    const actor = { assetId, actorId: user.id };
    if (asset.state === "draft") await submitAsset(actor);
    else if (asset.state === "changes_requested") await resubmit(actor);
    else if (asset.state === "fix_offered") await declineFix(actor);
  });
}

export async function acceptFixAction(assetId: string): Promise<ActionResult> {
  return attempt(assetId, async () => {
    const { user } = await asOwner(assetId);
    await acceptFix({ assetId, actorId: user.id });
  });
}

const details = z.object({
  title: z.string().trim().min(1, "Give the ad a title.").max(120, "Keep the title under 120 characters."),
  launchDate: z.iso.date("Choose a launch date."),
  // Left out while the use is locked.
  product: z.enum(PRODUCTS, "Choose a product.").optional(),
  channel: z.enum(CHANNELS, "Choose a channel.").optional(),
  audience: z.string().trim().max(200, "Keep the audience under 200 characters.").optional(),
  placement: z.string().trim().max(200, "Keep the placement under 200 characters.").optional(),
  offerId: z.string().max(80).optional(),
});

/** Saves "Edit details". A change of use or offer checks the ad again. */
export async function saveDetailsAction(assetId: string, formData: FormData): Promise<ActionResult> {
  return attempt(assetId, async () => {
    const { user, detail } = await asOwner(assetId);
    const parsed = details.safeParse(Object.fromEntries(formData));
    if (!parsed.success) throw new InputError(parsed.error.issues[0].message);
    const { title, launchDate, audience, placement, offerId, ...rest } = parsed.data;
    const { asset } = detail;
    const use = {
      ...rest,
      audience: audience === undefined ? undefined : audience || DEFAULT_AUDIENCE,
      placement: placement === undefined ? undefined : placement || DEFAULT_PLACEMENT,
      offerId: offerId === undefined ? undefined : offerId || null,
    };
    const useChanged = (Object.keys(use) as (keyof typeof use)[]).some(
      (key) => use[key] !== undefined && use[key] !== asset[key],
    );
    const actor = { assetId, actorId: user.id };
    // The use first: if it is refused, nothing else has been saved.
    const updated = useChanged ? await updateAssetUse({ ...actor, ...use }) : asset;
    await updateAssetDetails({ ...actor, title, launchDate });
    if (useChanged) await runCheck(updated.currentVersionId);
    revalidatePath("/queue");
  });
}

/** The one-click answer to "this is filed under the wrong product": change it and check again. */
export async function changeProductAction(assetId: string, product: Product): Promise<ActionResult> {
  return attempt(assetId, async () => {
    const { user, detail } = await asOwner(assetId);
    const parsed = z.enum(PRODUCTS).safeParse(product);
    if (!parsed.success) throw new InputError("Choose a product.");
    // An offer belongs to one product. Link the new product's offer if one was linked before.
    const offers = detail.asset.offerId ? await getOffers(parsed.data) : [];
    const updated = await updateAssetUse({
      assetId,
      actorId: user.id,
      product: parsed.data,
      offerId: offers.length === 1 ? offers[0].id : null,
    });
    await runCheck(updated.currentVersionId);
    revalidatePath("/queue");
  });
}

/** Records that the submitter chose to leave a finding as it is. */
export async function leaveFindingAction(assetId: string, findingId: string): Promise<ActionResult> {
  return attempt(assetId, async () => {
    const { user, detail } = await asOwner(assetId);
    const finding = detail.findings.find((f) => f.id === findingId);
    if (!finding) throw new WorkflowError("This finding is no longer on the ad.");
    await logEvent({
      assetId,
      versionId: finding.versionId,
      actorId: user.id,
      type: "finding_left",
      summary: `${user.name} left a finding for the reviewer: ${finding.rule.name}`,
      detail: { findingId, ruleId: finding.ruleId },
    });
  });
}
