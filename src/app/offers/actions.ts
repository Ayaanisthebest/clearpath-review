"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/session";
import { WorkflowError } from "@/lib/workflow";
import { saveOffer, type OfferSaveResult } from "./save-offer";

export type OfferFormState = {
  error?: string;
  result?: OfferSaveResult;
  /** What was typed, so a failed save does not clear the form. */
  values?: Record<string, string>;
};

export async function saveOfferAction(_state: OfferFormState, data: FormData): Promise<OfferFormState> {
  const values = Object.fromEntries(
    [...data.entries()].filter(([key]) => !key.startsWith("$")).map(([key, value]) => [key, String(value)]),
  );
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return { error: "Switch to the reviewer to change an offer.", values };
  try {
    const result = await saveOffer({
      offerId: values.offerId ?? "",
      actorId: user.id,
      typed: (key) => values[key] ?? "",
      summary: values.summary,
    });
    revalidatePath("/", "layout");
    return { result };
  } catch (error) {
    if (error instanceof WorkflowError) return { error: error.message, values };
    throw error;
  }
}
