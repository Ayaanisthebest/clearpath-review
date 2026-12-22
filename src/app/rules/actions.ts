"use server";

import { revalidatePath } from "next/cache";
import {
  createHouseRule,
  setGuidanceActive,
  setRuleActive,
  updateGuidance,
  updateHouseRule,
} from "@/lib/rules/memory";
import { getCurrentUser } from "@/lib/session";
import type { RuleSourceScope, Severity } from "@/lib/types";
import { WorkflowError } from "@/lib/workflow";

export type FormState = {
  error?: string;
  message?: string;
  /** What was typed, so a failed save does not clear the form. */
  values?: Record<string, string | string[]>;
};

const text = (data: FormData, name: string) => String(data.get(name) ?? "");

function ruleInput(data: FormData) {
  return {
    name: text(data, "name"),
    requirement: text(data, "requirement"),
    description: text(data, "description"),
    products: data.getAll("products").map(String),
    channels: data.getAll("channels").map(String),
    appliesToSource: text(data, "appliesToSource") as RuleSourceScope,
    severity: text(data, "severity") as Severity,
    badExample: text(data, "badExample"),
    goodExample: text(data, "goodExample"),
  };
}

async function asReviewer(work: (userId: string) => Promise<string>): Promise<FormState> {
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return { error: "Switch to the reviewer to change the rulebook." };
  try {
    const message = await work(user.id);
    revalidatePath("/rules");
    revalidatePath("/dashboard");
    return { message };
  } catch (error) {
    if (error instanceof WorkflowError) return { error: error.message };
    throw error;
  }
}

/** Adds a house rule, or saves one when the form has an `id`. */
export async function saveHouseRuleAction(_state: FormState, data: FormData): Promise<FormState> {
  const id = text(data, "id");
  const input = ruleInput(data);
  const result = await asReviewer(async (userId) => {
    if (id) {
      await updateHouseRule({ ...input, id });
      return "Changes saved.";
    }
    await createHouseRule({ ...input, createdBy: userId });
    return "House rule added. It applies to the next check.";
  });
  return result.error ? { ...result, values: input } : result;
}

export async function saveGuidanceAction(_state: FormState, data: FormData): Promise<FormState> {
  const input = { id: text(data, "id"), text: text(data, "text") };
  const result = await asReviewer(async () => {
    await updateGuidance(input);
    return "Guidance saved.";
  });
  return result.error ? { ...result, values: { text: input.text } } : result;
}

export async function toggleRuleAction(_state: FormState, data: FormData): Promise<FormState> {
  const active = text(data, "active") === "true";
  return asReviewer(async () => {
    await setRuleActive(text(data, "id"), active);
    return active ? "Switched on." : "Switched off.";
  });
}

export async function toggleGuidanceAction(_state: FormState, data: FormData): Promise<FormState> {
  const active = text(data, "active") === "true";
  return asReviewer(async () => {
    await setGuidanceActive(text(data, "id"), active);
    return active ? "Switched on." : "Switched off.";
  });
}
