/**
 * What happened with the AI on a check run, recorded as data on its `check_completed`
 * event (`detail.ai`), so that no screen has to read message text. `check_runs` itself
 * only says ok, could_not_assess or ai_unavailable.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { db, type Executor } from "@/db";
import * as t from "@/db/schema";
import type { CheckRun } from "@/lib/types";

export const AI_STATES = ["not_configured", "not_attempted", "failed", "ran"] as const;
export type AiState = (typeof AI_STATES)[number];

export type AiRecord = {
  state: AiState;
  /** Why it failed, in words that are safe to show. */
  reason?: string;
};

/**
 * The record for a run. Seeded demo runs and runs saved before this was recorded have
 * none: they read as "ran" if the AI answered, and null (unknown why not) otherwise.
 */
export async function readAiRecord(
  run: Pick<CheckRun, "id" | "versionId" | "status">,
  executor: Executor = db,
): Promise<AiRecord | null> {
  const [event] = await executor
    .select({ detail: t.events.detail })
    .from(t.events)
    .where(
      and(
        eq(t.events.versionId, run.versionId),
        eq(t.events.type, "check_completed"),
        sql`${t.events.detail}->>'checkRunId' = ${run.id}`,
      ),
    )
    .orderBy(desc(t.events.createdAt))
    .limit(1);
  const record = event?.detail.ai as AiRecord | undefined;
  if (record) return record;
  return run.status === "ai_unavailable" ? null : { state: "ran" };
}
