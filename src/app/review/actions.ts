"use server";

import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { checkFixText, runCheck } from "@/lib/check/run-check";
import { locateQuote } from "@/components/review/text";
import { DISMISS_REASONS } from "@/components/review/types";
import { db, ensureDb, type Tx } from "@/db";
import * as t from "@/db/schema";
import { getNextInQueue, getQueueLanes, getVersion } from "@/lib/queries";
import { getOfferChanges } from "@/lib/reviewer-stats";
import { addRuleGuidance, createHouseRule } from "@/lib/rules/memory";
import { ruleApplies } from "@/lib/rules/select-rules";
import { getCurrentUser } from "@/lib/session";
import { SEVERITIES, type User } from "@/lib/types";
import { approve, approveWithFix, logEvent, requestChanges, WorkflowError } from "@/lib/workflow";

export type ActionResult = { error?: string; nextHref?: string; warnings?: string[] };

const id = z.string().min(1).max(80);
const target = z.object({ assetId: id, versionId: id });
const note = z.string().trim().max(2000);

const NOT_IN_REVIEW = "This ad is not waiting for a review. It may already have been decided.";
const STALE = "The ad has changed since you opened this page. Reload it and review the new version.";

/** Turns rule failures and bad input into a message the page can show. */
async function attempt(run: () => Promise<ActionResult | void>): Promise<ActionResult> {
  try {
    await ensureDb();
    return (await run()) ?? {};
  } catch (error) {
    if (error instanceof WorkflowError) return { error: error.message };
    if (error instanceof z.ZodError) return { error: "Some of the form is missing or too long. Check it and try again." };
    throw error;
  }
}

async function reviewer(): Promise<User> {
  const user = await getCurrentUser();
  if (user.role !== "reviewer") throw new WorkflowError("Only a reviewer can do that. Switch to the reviewer to continue.");
  return user;
}

/** The ad, if it is still waiting for a review of this version. Locks it inside a transaction. */
async function reviewable(executor: Tx | typeof db, { assetId, versionId }: z.infer<typeof target>) {
  const query = executor.select().from(t.assets).where(eq(t.assets.id, assetId));
  const [asset] = await (executor === db ? query : query.for("update"));
  if (!asset) throw new WorkflowError("This ad no longer exists. The demo data may have been reset.");
  if (asset.state !== "with_compliance" && asset.state !== "needs_re_review") throw new WorkflowError(NOT_IN_REVIEW);
  if (asset.currentVersionId !== versionId) throw new WorkflowError(STALE);
  return asset;
}

async function findingWithRule(tx: Tx, assetId: string, versionId: string, findingId: string) {
  const [row] = await tx
    .select({ finding: t.findings, rule: t.rules })
    .from(t.findings)
    .innerJoin(t.rules, eq(t.findings.ruleId, t.rules.id))
    .where(and(eq(t.findings.id, findingId), eq(t.findings.assetId, assetId), eq(t.findings.versionId, versionId)));
  if (!row) throw new WorkflowError("This finding no longer exists. Reload the page.");
  return row;
}

function refresh() {
  revalidatePath("/", "layout");
}

export async function agreeFindingAction(input: {
  assetId: string;
  versionId: string;
  findingId: string;
}): Promise<ActionResult> {
  return attempt(async () => {
    const data = target.extend({ findingId: id }).parse(input);
    const user = await reviewer();
    await db.transaction(async (tx) => {
      await reviewable(tx, data);
      const { finding, rule } = await findingWithRule(tx, data.assetId, data.versionId, data.findingId);
      if (finding.status === "agreed") return;
      await tx
        .update(t.findings)
        .set({ status: "agreed", dismissReason: null, resolvedBy: user.id, resolvedAt: new Date() })
        .where(eq(t.findings.id, finding.id));
      await logEvent(
        {
          assetId: data.assetId,
          versionId: data.versionId,
          actorId: user.id,
          type: "finding_agreed",
          summary: `${user.name} agreed with a finding: ${rule.name}`,
          detail: { findingId: finding.id, ruleId: rule.id },
        },
        tx,
      );
    });
    refresh();
  });
}

export async function dismissFindingAction(input: {
  assetId: string;
  versionId: string;
  findingId: string;
  reason: string;
  note?: string;
  remember?: boolean;
}): Promise<ActionResult> {
  return attempt(async () => {
    const parsed = target
      .extend({ findingId: id, reason: z.enum(DISMISS_REASONS), note: note.optional(), remember: z.boolean().optional() })
      .safeParse(input);
    if (!parsed.success) throw new WorkflowError("Choose a reason before you dismiss a finding.");
    const data = parsed.data;
    const user = await reviewer();
    if (data.remember && !data.note) {
      throw new WorkflowError("Write a note saying what to remember, or untick “Remember this”.");
    }
    if (data.remember && data.note && data.note.length > 1000) {
      throw new WorkflowError("Keep a note you want remembered under 1000 characters.");
    }
    const dismissReason = data.note ? `${data.reason}: ${data.note}` : data.reason;

    const rule = await db.transaction(async (tx) => {
      await reviewable(tx, data);
      const row = await findingWithRule(tx, data.assetId, data.versionId, data.findingId);
      if (data.remember && row.rule.type === "system") {
        throw new WorkflowError("System rules can't be changed by a note. Untick “Remember this”.");
      }
      await tx
        .update(t.findings)
        .set({ status: "dismissed", dismissReason, resolvedBy: user.id, resolvedAt: new Date() })
        .where(eq(t.findings.id, row.finding.id));
      await logEvent(
        {
          assetId: data.assetId,
          versionId: data.versionId,
          actorId: user.id,
          type: "finding_dismissed",
          summary: `${user.name} dismissed a finding: ${row.rule.name}`,
          detail: { findingId: row.finding.id, ruleId: row.rule.id, reason: dismissReason },
        },
        tx,
      );
      return row.rule;
    });

    // Outside the transaction: the memory helpers use their own connection.
    if (data.remember && data.note) {
      const guidance = await addRuleGuidance({
        ruleId: rule.id,
        text: data.note,
        createdBy: user.id,
        createdFromFindingId: data.findingId,
      });
      await logEvent({
        assetId: data.assetId,
        versionId: data.versionId,
        actorId: user.id,
        type: "guidance_added",
        summary: `${user.name} added guidance to ${rule.name}`,
        detail: { guidanceId: guidance.id, ruleId: rule.id, findingId: data.findingId },
      });
    }
    refresh();
  });
}

const newFinding = target.extend({
  quote: z.string().trim().max(2000),
  missingElement: z.string().trim().max(200).optional(),
  reason: z.string().trim().max(1000),
  suggestedFix: z.string().trim().max(2000).optional(),
  ruleId: id.optional(),
  newRule: z
    .object({
      name: z.string().trim().max(120),
      requirement: z.string().trim().max(1000),
      severity: z.enum(SEVERITIES),
      allProducts: z.boolean(),
      remember: z.boolean(),
    })
    .optional(),
});

export async function addFindingAction(input: z.input<typeof newFinding>): Promise<ActionResult> {
  return attempt(async () => {
    const data = newFinding.parse(input);
    const user = await reviewer();
    const asset = await reviewable(db, data);
    const version = await getVersion(data.versionId);
    if (!version) throw new WorkflowError(STALE);

    let quote = "";
    if (data.quote) {
      const range = locateQuote(version.contentText, data.quote);
      if (!range) throw new WorkflowError("Those words are not in the ad. Select them in the ad text, or copy them exactly.");
      quote = version.contentText.slice(...range);
    } else if (!data.missingElement) {
      throw new WorkflowError("Quote the words in the ad, or say what is missing.");
    }
    if (!data.reason) throw new WorkflowError("Say why this is a problem.");

    const findingId = nanoid(12);
    let rule: { id: string; name: string; severity: (typeof SEVERITIES)[number] };
    if (data.newRule) {
      const { name, requirement, severity, allProducts, remember } = data.newRule;
      const created = await createHouseRule({
        name,
        requirement,
        products: allProducts ? [] : [asset.product],
        channels: [],
        appliesToSource: "all",
        severity,
        badExample: quote.slice(0, 500),
        goodExample: (data.suggestedFix ?? "").slice(0, 500),
        createdBy: user.id,
        createdFromFindingId: findingId,
      });
      // A finding needs a rule. A one-off rule is kept switched off, so no later check uses it.
      if (!remember) await db.update(t.rules).set({ active: false }).where(eq(t.rules.id, created.id));
      rule = { id: created.id, name, severity };
    } else {
      const [found] = data.ruleId ? await db.select().from(t.rules).where(eq(t.rules.id, data.ruleId)) : [];
      if (!found || !ruleApplies(found, asset)) throw new WorkflowError("Choose a rule that applies to this ad.");
      rule = found;
    }

    await db.transaction(async (tx) => {
      await reviewable(tx, data);
      await tx.insert(t.findings).values({
        id: findingId,
        assetId: asset.id,
        versionId: data.versionId,
        ruleId: rule.id,
        origin: "reviewer",
        quote,
        missingElement: quote ? null : data.missingElement,
        reason: data.reason,
        suggestedFix: data.suggestedFix || null,
        severity: rule.severity,
        status: "agreed",
        resolvedBy: user.id,
        createdAt: new Date(),
        resolvedAt: new Date(),
      });
      await logEvent(
        {
          assetId: asset.id,
          versionId: data.versionId,
          actorId: user.id,
          type: "finding_added",
          summary: `${user.name} added a finding: ${rule.name}`,
          detail: { findingId, ruleId: rule.id },
        },
        tx,
      );
      if (data.newRule?.remember) {
        await logEvent(
          {
            assetId: asset.id,
            versionId: data.versionId,
            actorId: user.id,
            type: "rule_added",
            summary: `${user.name} added a house rule: ${rule.name}`,
            detail: { findingId, ruleId: rule.id },
          },
          tx,
        );
      }
    });
    refresh();
  });
}

// Decisions

/** Where to go after a decision: the next ad, or the queue when it is clear. */
async function afterDecision(assetId: string, sameChange: string[]): Promise<ActionResult> {
  refresh();
  // Stay with the ads reopened by the same offer change until that job is finished.
  const waiting = sameChange.length ? (await getQueueLanes()).re_reviews.map((item) => item.asset.id) : [];
  const nextId = waiting.find((id) => sameChange.includes(id)) ?? (await getNextInQueue(assetId))?.asset.id;
  const done = encodeURIComponent(assetId);
  return { nextHref: nextId ? `/review/${nextId}?done=${done}` : `/queue?done=${done}` };
}

/** The other ads reopened by the offer change that reopened this one. Read before deciding. */
async function sameOfferChange(assetId: string): Promise<string[]> {
  const { byAsset } = await getOfferChanges();
  const key = byAsset.get(assetId)?.key;
  return key ? [...byAsset].flatMap(([id, change]) => (id !== assetId && change.key === key ? [id] : [])) : [];
}

async function decide<T extends z.infer<typeof target>>(
  schema: z.ZodType<T>,
  input: unknown,
  run: (data: T, actorId: string) => Promise<unknown>,
): Promise<ActionResult> {
  return attempt(async () => {
    const data = schema.parse(input);
    const user = await reviewer();
    // The workflow checks the state again under a lock. This stops a stale tab deciding on a newer version.
    await reviewable(db, data);
    const group = await sameOfferChange(data.assetId);
    await run(data, user.id);
    return afterDecision(data.assetId, group);
  });
}

export async function approveAction(input: { assetId: string; versionId: string }): Promise<ActionResult> {
  return decide(target, input, ({ assetId }, actorId) => approve({ assetId, actorId }));
}

export async function approveWithFixAction(input: {
  assetId: string;
  versionId: string;
  fixText: string;
  note?: string;
  /** The reviewer has read the warnings about this exact text. */
  acknowledged?: boolean;
}): Promise<ActionResult> {
  return attempt(async () => {
    const schema = target.extend({ fixText: z.string().max(20_000), note: note.optional(), acknowledged: z.boolean().optional() });
    const data = schema.parse(input);
    const user = await reviewer();
    await reviewable(db, data);
    const fixText = data.fixText.replace(/\r\n/g, "\n");
    const version = await getVersion(data.versionId);
    if (!version) throw new WorkflowError(STALE);
    // For an ad with a file, approveWithFix refuses, so there is nothing to check first.
    if (!data.acknowledged && !version.fileData && fixText.trim()) {
      const { blocking, warnings } = await checkFixText(version.id, fixText);
      if (blocking.length > 0) throw new WorkflowError(`The fixed text still breaks a rule. ${blocking.join("; ")}.`);
      if (warnings.length > 0) return { warnings };
    }
    const group = await sameOfferChange(data.assetId);
    await approveWithFix({ assetId: data.assetId, actorId: user.id, fixText, note: data.note });
    return afterDecision(data.assetId, group);
  });
}

/** For a version no check has finished on, such as an accepted fix whose approval expired. */
export async function runCheckAction(input: { assetId: string; versionId: string }): Promise<ActionResult> {
  return attempt(async () => {
    const data = target.parse(input);
    await reviewer();
    await reviewable(db, data);
    await runCheck(data.versionId);
    refresh();
  });
}

export async function requestChangesAction(input: {
  assetId: string;
  versionId: string;
  note?: string;
}): Promise<ActionResult> {
  return decide(target.extend({ note: note.optional() }), input, ({ assetId, note }, actorId) =>
    requestChanges({ assetId, actorId, note }),
  );
}
