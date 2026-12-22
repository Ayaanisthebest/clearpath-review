"use server";

import { revalidatePath } from "next/cache";
import { canAccessAsset } from "@/lib/access";
import { checkText, InputError, readUpload } from "@/lib/check/input";
import { runCheck } from "@/lib/check/run-check";
import { getAssetDetail, getLatestCheckRun } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { acceptFix, createVersion, declineFix, logEvent, resubmit, submitAsset, WorkflowError } from "@/lib/workflow";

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
