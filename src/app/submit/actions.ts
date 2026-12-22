"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { checkText, InputError, readUpload } from "@/lib/check/input";
import { runCheck } from "@/lib/check/run-check";
import { getOffer } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { CHANNELS, PRODUCTS } from "@/lib/types";
import { createAsset, WorkflowError } from "@/lib/workflow";

export type SubmitState = { error: string | null };

const required = (message: string, max = 200) => z.string(message).trim().min(1, message).max(max, `${message} Keep it under ${max} characters.`);

const form = z.object({
  title: required("Give the ad a title.", 120),
  product: z.enum(PRODUCTS, "Choose a product."),
  channel: z.enum(CHANNELS, "Choose a channel."),
  audience: required("Say who the ad is for."),
  placement: required("Say where the ad will appear."),
  launchDate: z.iso.date("Choose a launch date."),
  offerId: z.string().optional(),
});

export async function checkAdAction(_previous: SubmitState, formData: FormData): Promise<SubmitState> {
  let assetId: string;
  try {
    const user = await getCurrentUser();
    const fields = form.safeParse(Object.fromEntries(formData));
    if (!fields.success) return { error: fields.error.issues[0].message };
    const text = checkText(String(formData.get("text") ?? ""));
    const upload = await readUpload(formData.get("file"));
    if (!text && !upload) return { error: "Paste the ad text or choose a file." };
    const { offerId, ...use } = fields.data;
    if (offerId && (await getOffer(offerId))?.product !== use.product) {
      return { error: "That offer is for a different product. Choose another offer." };
    }

    const { asset, version } = await createAsset({
      ...use,
      actorId: user.id,
      offerId: offerId || null,
      contentText: text,
      fileMime: upload?.mime ?? null,
      fileData: upload?.data ?? null,
    });
    assetId = asset.id;
    // The draft is saved. If the check itself breaks, the ad page offers Re-check.
    await runCheck(version.id).catch((error) => console.error("Check failed:", error));
  } catch (error) {
    if (error instanceof WorkflowError || error instanceof InputError) return { error: error.message };
    console.error(error);
    return { error: "Something went wrong. Try again." };
  }
  redirect(`/ads/${assetId}`);
}
