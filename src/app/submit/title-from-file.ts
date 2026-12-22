import { getAssetDetail } from "@/lib/queries";
import { updateAssetDetails } from "@/lib/workflow";
import { deriveTitle, UNTITLED } from "./defaults";

/**
 * Names an ad that had no title and no typed text, from the words the check read in its
 * file. Does nothing if the ad has another title or no words. Never fails the caller.
 */
export async function titleFromFile(assetId: string, actorId: string): Promise<void> {
  try {
    const detail = await getAssetDetail(assetId);
    if (!detail || detail.asset.title !== UNTITLED) return;
    const title = deriveTitle(detail.currentVersion.contentText);
    if (title !== UNTITLED) await updateAssetDetails({ assetId, actorId, title });
  } catch (error) {
    console.error("Could not title the ad:", error);
  }
}
