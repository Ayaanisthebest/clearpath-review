/** Checks on wording a reviewer wants to approve, and on whether a check is still running. */
import { and, desc, eq, gt, like } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, type Executor } from "@/db";
import * as t from "@/db/schema";
import { ruleApplies } from "@/lib/rules/select-rules";
import type { Asset, CandidateFinding } from "@/lib/types";
import { providerConfig } from "./ai-check";
import { runCodeRules } from "./code-rules";
import { tidyFindings } from "./tidy";
import { wordsKey } from "./text";

/** Longer than any check can take, so a crashed one does not block the ad for good. */
const RUNNING_SECONDS = 150;
const runningKey = (versionId: string) => `checking:${versionId}:`;
const now = () => Math.floor(Date.now() / 1000);

/** Marks a check as running until the returned function is called. */
export async function markCheckRunning(versionId: string): Promise<() => Promise<void>> {
  const key = runningKey(versionId) + nanoid(8);
  await db.insert(t.usageCounters).values({ key, count: now() + RUNNING_SECONDS });
  return async () => {
    await db.delete(t.usageCounters).where(eq(t.usageCounters.key, key));
  };
}

/** Why this version cannot be approved yet, or null when its check has finished. */
export async function checkNotFinished(executor: Executor, versionId: string): Promise<string | null> {
  const running = await executor
    .select({ key: t.usageCounters.key })
    .from(t.usageCounters)
    .where(and(like(t.usageCounters.key, `${runningKey(versionId)}%`), gt(t.usageCounters.count, now())));
  if (running.length > 0) return "A check is still running on this version. Wait for it to finish, then reload.";
  const [run] = await executor.select({ id: t.checkRuns.id }).from(t.checkRuns).where(eq(t.checkRuns.versionId, versionId)).limit(1);
  return run ? null : "This version has not been checked yet. Run the check before you approve it.";
}

export const AI_CHECK_NEEDED =
  "The AI has not checked this version, so it can't be approved as it stands. Press “Run the full check”, then approve. You can also approve with a fix or request changes.";
export const AI_COULD_NOT_ASSESS =
  "The AI could not assess this version, so it can't be approved as it stands. Approve with a fix or request changes.";

/**
 * Why a plain approval must wait for the AI: a provider is configured and the latest check
 * of this version did not get an answer from it. Null without a provider, where the
 * reviewer is warned and may approve. A code-only re-check keeps the earlier AI result.
 */
export async function aiCheckMissing(executor: Executor, versionId: string): Promise<string | null> {
  if (!providerConfig()) return null;
  const [run] = await executor
    .select({ status: t.checkRuns.status })
    .from(t.checkRuns)
    .where(eq(t.checkRuns.versionId, versionId))
    .orderBy(desc(t.checkRuns.createdAt))
    .limit(1);
  if (run?.status === "ok") return null;
  return run?.status === "could_not_assess" ? AI_COULD_NOT_ASSESS : AI_CHECK_NEEDED;
}

/**
 * The code rules on a reviewer's wording. A finding the reviewer already dismissed on this
 * version, for the same words, is left out. High ones block the fix; the rest are warnings.
 */
export async function codeCheckFix(
  executor: Executor,
  asset: Asset,
  versionId: string,
  text: string,
): Promise<(CandidateFinding & { ruleName: string })[]> {
  const [offers, rules, earlier] = await Promise.all([
    asset.offerId ? executor.select().from(t.offers).where(eq(t.offers.id, asset.offerId)) : [],
    executor.select().from(t.rules),
    executor.select().from(t.findings).where(eq(t.findings.versionId, versionId)),
  ]);
  const applicable = rules.filter((rule) => ruleApplies(rule, asset));
  const at = { content: text, product: asset.product, offer: offers[0]?.terms ?? null };
  const dismissed = earlier.filter((f) => f.status === "dismissed");
  // Tidied as a check would, so that quotes compare with the saved ones.
  return tidyFindings(runCodeRules({ text, product: at.product, offer: at.offer }, applicable), at, earlier)
    .filter(
      (found) =>
        !dismissed.some(
          (old) =>
            old.ruleId === found.ruleId &&
            wordsKey(old.quote) === wordsKey(found.quote) &&
            old.missingElement === found.missingElement,
        ),
    )
    .map((found) => ({ ...found, ruleName: applicable.find((r) => r.id === found.ruleId)!.name }));
}

export const describeFinding = (f: { ruleName: string; quote: string; missingElement: string | null }) =>
  `${f.ruleName}${f.quote ? `: “${f.quote}”` : f.missingElement ? `: missing ${f.missingElement}` : ""}`;

