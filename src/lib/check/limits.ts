/** Rate limits on AI checks, counted in `usage_counters` (SPEC section 7 step 12). */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import * as t from "@/db/schema";

const limit = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && process.env[name] ? value : fallback;
};

async function increment(key: string): Promise<number> {
  const [row] = await db
    .insert(t.usageCounters)
    .values({ key, count: 1 })
    .onConflictDoUpdate({ target: t.usageCounters.key, set: { count: sql`${t.usageCounters.count} + 1` } })
    .returning();
  return row.count;
}

/** Counts one AI check. Returns why it may not run, or null if it may. */
export async function takeAiCheck(ip: string, now: Date = new Date()): Promise<string | null> {
  const stamp = now.toISOString();
  const ipHash = createHash("sha256").update(ip).digest("hex").slice(0, 16);
  // The per-visitor limit goes first, so one visitor can't use up the daily total.
  if ((await increment(`ai:ip:${ipHash}:${stamp.slice(0, 13)}`)) > limit("AI_CHECKS_PER_IP_PER_HOUR", 20)) {
    return "You have reached the hourly limit for AI checks.";
  }
  if ((await increment(`ai:${stamp.slice(0, 10)}`)) > limit("AI_CHECKS_PER_DAY", 400)) {
    return "Today's limit for AI checks has been reached.";
  }
  return null;
}
