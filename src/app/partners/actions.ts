"use server";

import { revalidatePath } from "next/cache";
import { setPartnerStatus } from "@/lib/partners";
import { getCurrentUser } from "@/lib/session";
import type { PartnerStatus } from "@/lib/types";
import { WorkflowError } from "@/lib/workflow";

export type StatusFormState = { error?: string; saved?: string; reason?: string };

export async function setPartnerStatusAction(_state: StatusFormState, data: FormData): Promise<StatusFormState> {
  const reason = String(data.get("reason") ?? "");
  const status = String(data.get("status") ?? "") as PartnerStatus;
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return { error: "Switch to the reviewer to change a partner's status.", reason };
  try {
    await setPartnerStatus({ partnerId: String(data.get("partnerId") ?? ""), status, reason, actorId: user.id });
  } catch (error) {
    if (error instanceof WorkflowError) return { error: error.message, reason };
    throw error;
  }
  revalidatePath("/", "layout");
  return { saved: status === "probation" ? "Put on probation." : "Taken off probation." };
}
