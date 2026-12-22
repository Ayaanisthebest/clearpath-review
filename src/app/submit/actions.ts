"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { checkText, InputError, readUpload } from "@/lib/check/input";
import { runCheck } from "@/lib/check/run-check";
import { getOffer } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { CHANNELS, PRODUCTS } from "@/lib/types";
import { createAsset, WorkflowError } from "@/lib/workflow";
import { DEFAULT_AUDIENCE, DEFAULT_PLACEMENT, deriveTitle } from "./defaults";
import { titleFromFile } from "./title-from-file";

export type SubmitState = { error: string | null };

const optional = (name: string, max = 200) => z.string().trim().max(max, `Keep the ${name} under ${max} characters.`).default("");

const form = z.object({
  title: optional("title", 120),
  product: z.enum(PRODUCTS, "Choose a product."),
  channel: z.enum(CHANNELS, "Choose a channel."),
  audience: optional("audience"),
  placement: optional("placement"),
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
      title: use.title || deriveTitle(text),
      audience: use.audience || DEFAULT_AUDIENCE,
      placement: use.placement || DEFAULT_PLACEMENT,
      actorId: user.id,
      offerId: offerId || null,
      contentText: text,
      fileMime: upload?.mime ?? null,
      fileData: upload?.data ?? null,
    });
    assetId = asset.id;
    // The draft is saved. If the check itself breaks, the ad page offers Re-check.
    await runCheck(version.id).catch((error) => console.error("Check failed:", error));
    // An upload with nothing typed gets its title from what the check read.
    if (!use.title && !text) await titleFromFile(asset.id, user.id);
  } catch (error) {
    if (error instanceof WorkflowError || error instanceof InputError) return { error: error.message };
    console.error(error);
    return { error: "Something went wrong. Try again." };
  }
  redirect(`/ads/${assetId}`);
}
