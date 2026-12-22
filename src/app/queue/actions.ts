"use server";

import { revalidatePath } from "next/cache";
import { getAssetDetail, getQueueLane } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { approve, WorkflowError } from "@/lib/workflow";

/** The one-click Approve on a Fast-track row. */
export async function approveFastTrackAction(input: {
  assetId: string;
  versionId: string;
}): Promise<{ error?: string; approvalCode?: string }> {
  const user = await getCurrentUser();
  try {
    const detail = await getAssetDetail(String(input?.assetId ?? ""));
    if (!detail) throw new WorkflowError("This ad no longer exists. The demo data may have been reset.");
    const { asset, latestCheckRun } = detail;
    if (getQueueLane(asset) !== "fast_track" || asset.currentVersionId !== input.versionId) {
      throw new WorkflowError("This ad is no longer in Fast-track. Open it to review it.");
    }
    if (latestCheckRun?.status !== "ok") {
      throw new WorkflowError("This version has no completed check. Open it to review it.");
    }
    // approve() refuses anyone but a reviewer, and any ad with open or agreed findings.
    const approved = await approve({ assetId: asset.id, actorId: user.id });
    revalidatePath("/", "layout");
    return { approvalCode: approved.approvalCode ?? undefined };
  } catch (error) {
    if (error instanceof WorkflowError) return { error: error.message };
    throw error;
  }
}
