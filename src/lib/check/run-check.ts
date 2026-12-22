/**
 * The check pipeline (SPEC section 7). `runCheck` runs the code rules and the AI,
 * `runCodeChecksOnly` the code rules alone. Both save a check run and the findings on
 * the version, and update the ad's risk. Neither changes the ad's state.
 *
 * Checking a version again keeps the findings it already has (and what the reviewer
 * decided on them), adds new ones, and removes open ones that no longer fire.
 */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, lt, ne, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, ensureDb, type Executor, type Tx } from "@/db";
import * as t from "@/db/schema";
import { SEEDED_MODEL } from "@/db/seed-story";
import { contentHash } from "@/lib/content-hash";
import { ruleApplies } from "@/lib/rules/select-rules";
import type {
  Asset,
  AssetVersion,
  CandidateFinding,
  CheckResult,
  CheckRun,
  CheckStatus,
  Finding,
  Offer,
  Rule,
  RuleGuidance,
} from "@/lib/types";
import { logEvent } from "@/lib/workflow";
import {
  AiUnavailableError,
  anthropicProvider,
  callAi,
  defaultProvider,
  modelFor,
  PROMPT_VERSION,
  type AiClient,
  type AiInput,
  type AiProvider,
  type CallLimits,
} from "./ai-check";
import { readAiRecord, type AiRecord } from "./ai-state";
import { needsAi, sentToAi } from "./checkers";
import { DISGUISE_REASON, isCodeRule, runCodeRules } from "./code-rules";
import { codeCheckFix, describeFinding, markCheckRunning } from "./fix-check";
import { takeAiCheck } from "./limits";
import { withoutInventedFacts } from "./facts";
import { withOfferFix } from "./offer-fix";
import { tidyFindings } from "./tidy";
import { findQuote, identicalFinding, NOT_REDETECTED, quotesOverlap, stillContains, wordsKey } from "./text";
import { INJECTION_RULE_ID, injectionFinding, verifyFindings, type Candidate } from "./verify";

export type CheckOptions = {
  /** Replaces the provider with Claude on a fake client, for tests. Null means "no API key". */
  client?: AiClient | null;
  /** Shorter timeouts, for tests. */
  limits?: CallLimits;
  /** The visitor's address, for rate limiting. Read from the request if not given. */
  ip?: string;
};

type Loaded = {
  asset: Asset;
  version: AssetVersion;
  offer: Offer | null;
  rules: Rule[];
  guidance: RuleGuidance[];
};

async function load(versionId: string): Promise<Loaded> {
  await ensureDb();
  const [row] = await db
    .select({ version: t.assetVersions, asset: t.assets })
    .from(t.assetVersions)
    .innerJoin(t.assets, eq(t.assetVersions.assetId, t.assets.id))
    .where(eq(t.assetVersions.id, versionId));
  if (!row) throw new Error(`There is no version ${versionId} to check.`);
  const [offers, rules, guidance] = await Promise.all([
    row.asset.offerId ? db.select().from(t.offers).where(eq(t.offers.id, row.asset.offerId)) : [],
    db.select().from(t.rules).orderBy(asc(t.rules.id)),
    db.select().from(t.ruleGuidance).where(eq(t.ruleGuidance.active, true)).orderBy(asc(t.ruleGuidance.id)),
  ]);
  return {
    ...row,
    offer: offers[0] ?? null,
    rules: rules.filter((rule) => ruleApplies(rule, row.asset)),
    guidance,
  };
}

async function visitorIp(): Promise<string> {
  try {
    const { headers } = await import("next/headers");
    const list = await headers();
    return list.get("x-forwarded-for")?.split(",")[0].trim() || list.get("x-real-ip") || "local";
  } catch {
    return "local"; // not inside a request
  }
}

/** The text code checks read: what was typed, plus anything in the file that the text lacks. */
function codeText(text: string, extracted: string): string {
  if (!extracted.trim()) return text;
  if (!text.trim() || extracted.includes(text.trim())) return extracted;
  return findQuote(text, extracted) ? text : `${text}\n\n${extracted}`;
}

function codeFindings(data: Loaded, text: string): CandidateFinding[] {
  const offer = data.offer?.terms ?? null;
  return runCodeRules({ text, product: data.asset.product, offer }, data.rules);
}

/** Merges and trims what the checkers found, then withholds any fix that can't be offered. */
function finish(data: Loaded, found: Candidate[], text: string): CandidateFinding[] {
  const offer = data.offer?.terms ?? null;
  return tidyFindings(found, { content: text, product: data.asset.product, offer }).map((f) => withoutInventedFacts(f, text, offer));
}

function cacheKey(data: Loaded, input: AiInput, provider: AiProvider): string {
  const { asset, version } = data;
  return createHash("sha256")
    .update(
      JSON.stringify([
        PROMPT_VERSION,
        provider.name,
        provider.model,
        version.contentHash,
        asset.product,
        asset.channel,
        asset.source,
        asset.audience,
        input.offer,
        input.rules,
        data.rules.map((rule) => rule.id),
      ]),
    )
    .digest("hex");
}

/** An earlier successful AI answer for identical input. Seeded demo runs never count. */
async function cachedResult(key: string): Promise<{ result: CheckResult; model: string } | null> {
  const [row] = await db
    .select({ detail: t.events.detail, model: t.checkRuns.model })
    .from(t.events)
    .innerJoin(t.checkRuns, sql`${t.checkRuns.id} = ${t.events.detail}->>'checkRunId'`)
    .where(
      and(
        eq(t.events.type, "check_completed"),
        sql`${t.events.detail}->>'cacheKey' = ${key}`,
        eq(t.checkRuns.status, "ok"),
        ne(t.checkRuns.model, SEEDED_MODEL),
      ),
    )
    .orderBy(desc(t.events.createdAt))
    .limit(1);
  const result = row?.detail.aiResult as CheckResult | undefined;
  return result && row.model ? { result, model: row.model } : null;
}

type AiOutcome =
  | { status: "ok" | "could_not_assess"; result: CheckResult; model: string; cached: boolean; key: string }
  | { status: "ai_unavailable"; reason: string; state: "not_configured" | "failed" };

async function askAi(data: Loaded, options: CheckOptions): Promise<AiOutcome> {
  const { asset, version, offer, rules, guidance } = data;
  const input: AiInput = {
    product: asset.product,
    channel: asset.channel,
    source: asset.source,
    audience: asset.audience,
    offer: offer?.terms ?? null,
    rules: rules
      .filter((rule) => sentToAi(rule.id))
      .map((rule) => ({
        id: rule.id,
        name: rule.name,
        requirement: rule.requirement,
        bad_example: rule.badExample,
        guidance: guidance.filter((g) => g.ruleId === rule.id).map((g) => g.text),
        reviewerWritten: rule.type === "house",
      })),
    text: version.contentText,
    file: version.fileData && version.fileMime ? { mime: version.fileMime, data: version.fileData } : null,
  };
  const provider =
    options.client === undefined
      ? defaultProvider()
      : options.client && anthropicProvider(options.client, modelFor("anthropic"));
  if (!provider) {
    return { status: "ai_unavailable", state: "not_configured", reason: "The AI check is not set up on this server." };
  }

  const key = cacheKey(data, input, provider);
  const done = (result: CheckResult, model: string, cached: boolean): AiOutcome => ({
    status: result.assessable ? "ok" : "could_not_assess",
    result,
    model,
    cached,
    key,
  });

  const hit = await cachedResult(key);
  if (hit) return done(hit.result, hit.model, true);

  const refused = await takeAiCheck(options.ip ?? (await visitorIp()));
  if (refused) return { status: "ai_unavailable", state: "failed", reason: refused };

  try {
    const { result, model } = await callAi(input, provider, options.limits);
    return done(result, model, false);
  } catch (error) {
    if (!(error instanceof AiUnavailableError)) throw error;
    return { status: "ai_unavailable", state: "failed", reason: error.message };
  }
}

/** The same problem: same rule, and overlapping quotes (or both about something absent). */
const matches = (a: { ruleId: string; quote: string }, b: { ruleId: string; quote: string }) =>
  a.ruleId === b.ruleId && quotesOverlap(a.quote, b.quote);

type Save = {
  status: CheckStatus;
  statusReason: string | null;
  model: string | null;
  candidates: CandidateFinding[];
  /** Rules each checker actually ran this time. A finding is only cleared by its own checker. */
  codeRan: Set<string>;
  aiRan: Set<string>;
  /** Rules on which every assigned checker has run. Only these can pass. */
  checkedIds: string[];
  injectionSuspected: boolean;
  startedAt: number;
  /** What happened with the AI. Null only when carried over from a run that did not record it. */
  ai: AiRecord | null;
  detail: Record<string, unknown>;
  /** Set when the AI read a file on a version that had no typed text. */
  contentText?: string;
};

async function save(data: Loaded, input: Save): Promise<CheckRun> {
  return db.transaction(async (tx) => {
    const [asset] = await tx.select().from(t.assets).where(eq(t.assets.id, data.asset.id)).for("update");
    const { version } = data;
    if (input.contentText !== undefined) {
      await tx
        .update(t.assetVersions)
        .set({ contentText: input.contentText, contentHash: contentHash(input.contentText, version.fileData) })
        .where(eq(t.assetVersions.id, version.id));
    }
    const content = input.contentText ?? version.contentText;

    const [run] = await tx
      .insert(t.checkRuns)
      .values({
        id: nanoid(12),
        versionId: version.id,
        status: input.status,
        statusReason: input.statusReason,
        model: input.model,
        ruleIdsChecked: input.checkedIds,
        passedRuleIds: [],
        injectionSuspected: input.injectionSuspected,
        durationMs: Date.now() - input.startedAt,
        createdAt: new Date(),
      })
      .returning();

    await mergeFindings(tx, data, run.id, content, input);

    const current = await tx.select().from(t.findings).where(eq(t.findings.versionId, version.id));
    const flagged = new Set(current.filter((f) => f.status !== "fixed_by_submitter").map((f) => f.ruleId));
    const passed = input.checkedIds.filter((id) => !flagged.has(id));
    const [updatedRun] = await tx
      .update(t.checkRuns)
      .set({ passedRuleIds: passed })
      .where(eq(t.checkRuns.id, run.id))
      .returning();

    if (asset.currentVersionId === version.id) {
      await updateRisk(tx, asset, current, input);
    }

    const total = current.filter((f) => f.status === "open" || f.status === "agreed").length;
    const count = total === 0 ? "no known-rule matches" : `${total} ${total === 1 ? "finding" : "findings"}`;
    await logEvent(
      {
        assetId: asset.id,
        versionId: version.id,
        actorId: null,
        type: "check_completed",
        summary:
          input.status === "ok"
            ? `Checked ${input.checkedIds.length} rules: ${count}`
            : `${withoutAi(input)}. Code checks: ${count}`,
        detail: { checkRunId: run.id, status: input.status, findings: total, ai: input.ai, ...input.detail },
      },
      tx,
    );
    return updatedRun;
  });
}

function withoutAi({ status, ai }: Save): string {
  if (status === "could_not_assess") return "The AI could not assess this ad";
  if (ai?.state === "not_attempted") return "The AI check was not run";
  if (ai?.state === "not_configured") return "The AI check is not set up";
  return "The AI check could not run";
}

async function updateRisk(tx: Tx, asset: Asset, current: Finding[], input: Save) {
  const open = current.filter((f) => f.status === "open" || f.status === "agreed");
  const [partner] = asset.partnerId
    ? await tx.select().from(t.partners).where(eq(t.partners.id, asset.partnerId))
    : [];
  const risk =
    input.status !== "ok" ||
    input.injectionSuspected ||
    partner?.status === "probation" ||
    open.some((f) => f.severity === "high")
      ? "high"
      : open.some((f) => f.severity === "medium")
        ? "medium"
        : "low";
  await tx.update(t.assets).set({ risk, updatedAt: new Date() }).where(eq(t.assets.id, asset.id));
}

/** The findings of the newest earlier version that was checked. */
async function previousFindings(executor: Executor, version: AssetVersion): Promise<Finding[]> {
  const [previous] = await executor
    .select({ id: t.assetVersions.id })
    .from(t.assetVersions)
    .innerJoin(t.checkRuns, eq(t.checkRuns.versionId, t.assetVersions.id))
    .where(and(eq(t.assetVersions.assetId, version.assetId), lt(t.assetVersions.number, version.number)))
    .orderBy(desc(t.assetVersions.number))
    .limit(1);
  if (!previous) return [];
  return executor.select().from(t.findings).where(eq(t.findings.versionId, previous.id));
}

/** An instruction to a reviewer, as opposed to disguised characters under the same rule. */
const isInjection = (f: CandidateFinding) => f.ruleId === INJECTION_RULE_ID && f.reason !== DISGUISE_REASON;

/** Whether the checker that raised a finding looked for it again. */
const rechecked = (finding: Finding, input: Save) =>
  (finding.origin === "ai" ? input.aiRan : input.codeRan).has(finding.ruleId);

async function mergeFindings(tx: Tx, data: Loaded, runId: string, content: string, input: Save) {
  const { asset, version } = data;
  const existing = await tx.select().from(t.findings).where(eq(t.findings.versionId, version.id));
  const previous = await previousFindings(tx, version);
  const unmatched = new Set(existing);
  const carried = new Set<string>();
  const now = new Date();
  const fresh: (typeof t.findings.$inferInsert)[] = [];

  for (const candidate of input.candidates) {
    const same = [...unmatched].find((f) => matches(f, candidate));
    const earlier = previous.filter((f) => f.status !== "fixed_by_submitter" && !carried.has(f.id));
    const exact = earlier.find((f) => matches(f, candidate));
    // If a rule was flagged once before and is flagged once now, an edited quote is the
    // same problem, not a fixed one and a new one. A dismissal does not follow the edit.
    const sameRule = (f: { ruleId: string }) => f.ruleId === candidate.ruleId;
    const reworded =
      !exact && input.candidates.filter(sameRule).length === 1 && previous.filter(sameRule).length === 1
        ? earlier.find((f) => sameRule(f) && f.status !== "dismissed")
        : undefined;
    const before = earlier.find((f) => f.ruleId === candidate.ruleId && identicalFinding(f, candidate)) ?? exact ?? reworded;
    if (before) carried.add(before.id);
    if (same) {
      unmatched.delete(same);
      // A dismissed offer mismatch comes back if the offer's figures changed since.
      const changed = same.ruleId === "OFFER-MATCH" && same.reason !== candidate.reason;
      await tx
        .update(t.findings)
        .set({
          checkRunId: runId,
          reason: candidate.reason,
          suggestedFix: candidate.suggestedFix,
          missingElement: candidate.missingElement,
          ...(changed ? { status: "open" as const, dismissReason: null, resolvedBy: null, resolvedAt: null } : {}),
        })
        .where(eq(t.findings.id, same.id));
      continue;
    }
    // A decision only follows the very same words: one on "5.99%" says nothing about "15.99%".
    const dismissed = before?.status === "dismissed" && identicalFinding(before, candidate) ? before : null;
    fresh.push({
      id: nanoid(12),
      assetId: asset.id,
      versionId: version.id,
      checkRunId: runId,
      ...candidate,
      status: dismissed ? "dismissed" : "open",
      dismissReason: dismissed?.dismissReason ?? null,
      resolvedBy: dismissed?.resolvedBy ?? null,
      resolvedAt: dismissed?.resolvedAt ?? null,
      carriedFromFindingId: before?.id ?? null,
      createdAt: now,
    });
  }

  // Open findings from an earlier check of this version that no longer fire, including
  // those of rules that stopped applying when the ad's use changed.
  for (const old of unmatched) {
    const applies = data.rules.some((rule) => rule.id === old.ruleId);
    // One carried over because its words are still there waits for the reviewer.
    if (applies && old.reason.startsWith(NOT_REDETECTED) && stillContains(content, old.quote)) continue;
    if (old.status === "open" && old.origin !== "reviewer" && (rechecked(old, input) || !applies)) {
      await tx.delete(t.findings).where(eq(t.findings.id, old.id));
    }
  }

  // Earlier version's findings that this check did not report again.
  const fixed: string[] = [];
  for (const old of previous) {
    if (carried.has(old.id) || old.status === "fixed_by_submitter") continue;
    if (existing.some((f) => f.carriedFromFindingId === old.id || matches(f, old))) continue;
    // Fixed means the words are gone. A missing statement has no words, so its check decides.
    const wordsRemain = old.quote !== "" && stillContains(content, old.quote);
    // A check can't clear a rule it did not run, or a reviewer's own judgement on words still in the ad.
    const applies = data.rules.some((rule) => rule.id === old.ruleId);
    const notRun = !rechecked(old, input) || (old.origin === "reviewer" && old.quote !== "");
    const unconfirmed = applies && (old.quote === "" || wordsRemain) && notRun;
    // The model may simply have missed it this time, so it stays in front of the reviewer.
    const missed = applies && wordsRemain && !notRun && old.origin === "ai" && old.status !== "dismissed";
    if (unconfirmed || missed) {
      const range = old.quote ? findQuote(content, old.quote) ?? findQuote(content, wordsKey(old.quote)) : null;
      fresh.push({
        ...old,
        id: nanoid(12),
        versionId: version.id,
        checkRunId: runId,
        quote: range ? content.slice(range[0], range[1]) : old.quote,
        reason: missed && !old.reason.startsWith(NOT_REDETECTED) ? `${NOT_REDETECTED} ${old.reason}` : old.reason,
        status: old.status === "dismissed" ? "dismissed" : "open",
        carriedFromFindingId: old.id,
        createdAt: now,
        ...(old.status === "dismissed" ? {} : { resolvedBy: null, resolvedAt: null }),
      });
    } else if (old.status !== "dismissed" && !wordsRemain) {
      await tx
        .update(t.findings)
        .set({ status: "fixed_by_submitter", resolvedBy: version.authorId, resolvedAt: now })
        .where(eq(t.findings.id, old.id));
      fixed.push(old.id);
    }
  }

  if (fresh.length > 0) await tx.insert(t.findings).values(fresh);
  if (fixed.length > 0) {
    await logEvent(
      {
        assetId: asset.id,
        versionId: version.id,
        actorId: version.authorId,
        type: "finding_fixed",
        summary: `Version ${version.number} fixed ${fixed.length} ${fixed.length === 1 ? "finding" : "findings"}`,
        detail: { findingIds: fixed },
      },
      tx,
    );
  }
}

/** Checks one version with the code rules and the AI. */
export async function runCheck(versionId: string, options: CheckOptions = {}): Promise<CheckRun> {
  await ensureDb();
  const finished = await markCheckRunning(versionId);
  try {
    return await check(versionId, options);
  } finally {
    await finished();
  }
}

async function check(versionId: string, options: CheckOptions): Promise<CheckRun> {
  const startedAt = Date.now();
  const data = await load(versionId);
  const { version, rules } = data;
  const ai = await askAi(data, options);

  const extracted = ai.status !== "ai_unavailable" && version.fileData ? ai.result.extracted_text.trim() : "";
  const fillText = !version.contentText.trim() && extracted ? extracted : undefined;
  const content = fillText ?? version.contentText;
  const readable = codeText(content, extracted);
  const code = codeFindings(data, readable);
  let candidates: Candidate[] = [...code];
  const allIds = rules.map((rule) => rule.id);
  // With no readable text the code checks did not look at anything.
  const codeRan = new Set(readable.trim() ? allIds.filter(isCodeRule) : []);
  const aiRan = new Set(ai.status === "ok" ? allIds.filter(needsAi) : []);
  const checkedIds = allIds.filter((id) => (!isCodeRule(id) || codeRan.has(id)) && (!needsAi(id) || aiRan.has(id)));
  let injected = code.some(isInjection);
  let detail: Record<string, unknown> = {};

  if (ai.status !== "ai_unavailable") {
    const supplied = rules.filter((rule) => sentToAi(rule.id));
    const verified = verifyFindings(ai.result.findings, supplied, readable, code);
    candidates.push(...verified.findings.map((f) => withOfferFix(f, readable, data.offer?.terms ?? null)));
    if (ai.result.injection_suspected) {
      injected = true;
      const extra = injectionFinding(ai.result.injection_quote, readable, code);
      if (extra) candidates.push(extra);
    }
    const { droppedUnknownRule, droppedQuote, droppedDuplicate } = verified;
    detail = {
      dropped: droppedUnknownRule + droppedQuote,
      droppedUnknownRule,
      droppedQuote,
      droppedDuplicate,
      cached: ai.cached,
      ...(ai.status === "ok" ? { cacheKey: ai.key, aiResult: ai.result } : {}),
    };
  }

  candidates = finish(data, candidates, readable);

  return save(data, {
    status: ai.status,
    statusReason:
      ai.status === "ai_unavailable"
        ? ai.reason
        : ai.status === "could_not_assess"
          ? (ai.result.not_assessable_reason ?? "This does not look like a ClearPath marketing asset.")
          : null,
    model: ai.status === "ai_unavailable" ? null : ai.model,
    candidates,
    codeRan,
    aiRan,
    checkedIds,
    injectionSuspected: injected,
    startedAt,
    ai: ai.status === "ai_unavailable" ? { state: ai.state, reason: ai.reason } : { state: "ran" },
    detail,
    contentText: fillText,
  });
}

/**
 * Code rules only, with no AI call: for when something outside the text changes, such as
 * the linked offer. AI findings and the AI's part of the passed list stay as they were.
 */
export async function runCodeChecksOnly(versionId: string): Promise<CheckRun> {
  const startedAt = Date.now();
  const data = await load(versionId);
  const [last] = await db
    .select()
    .from(t.checkRuns)
    .where(eq(t.checkRuns.versionId, versionId))
    .orderBy(desc(t.checkRuns.createdAt))
    .limit(1);

  // Nothing is asked of the AI here, so what the last run recorded still stands.
  const ai: AiRecord | null = last ? await readAiRecord(last) : { state: "not_attempted" };

  const code = codeFindings(data, data.version.contentText);
  const candidates = finish(data, code, data.version.contentText);
  const allIds = data.rules.map((rule) => rule.id);
  const codeRan = new Set(data.version.contentText.trim() ? allIds.filter(isCodeRule) : []);
  // The AI's part of an earlier run on this version still holds: the text is the same.
  const earlierAi = new Set(last?.status === "ok" ? last.ruleIdsChecked : []);

  return save(data, {
    // A version with no earlier run has never been to the AI, so it must not read as checked.
    status: last?.status ?? "ai_unavailable",
    statusReason: last ? last.statusReason : "Only the exact checks have run on this version.",
    model: null, // never a source for the cache
    candidates,
    codeRan,
    aiRan: new Set(),
    checkedIds: allIds.filter((id) => (!isCodeRule(id) || codeRan.has(id)) && (!needsAi(id) || earlierAi.has(id))),
    injectionSuspected: code.some(isInjection) || (last?.injectionSuspected ?? false),
    startedAt,
    ai,
    detail: { codeOnly: true },
  });
}

/**
 * What a reviewer should see before offering this wording: the code rules, and the AI if
 * it can run. Nothing is saved. `blocking` findings stop the fix; `warnings` need a tick.
 */
export async function checkFixText(
  versionId: string,
  fixText: string,
  options: CheckOptions = {},
): Promise<{ blocking: string[]; warnings: string[] }> {
  const data = await load(versionId);
  const code = await codeCheckFix(db, data.asset, versionId, fixText);
  const blocking = code.filter((f) => f.severity === "high").map(describeFinding);
  const warnings = code.filter((f) => f.severity !== "high").map(describeFinding);
  if (blocking.length > 0) return { blocking, warnings };

  const fixed = { ...data.version, contentText: fixText, contentHash: contentHash(fixText), fileData: null, fileMime: null };
  const ai = await askAi({ ...data, version: fixed }, options);
  if (ai.status === "ai_unavailable") {
    warnings.push(`The AI did not check this wording. ${ai.reason}`);
  } else if (ai.status === "could_not_assess") {
    warnings.push("The AI could not assess this wording.");
  } else {
    const supplied = data.rules.filter((rule) => sentToAi(rule.id));
    for (const found of verifyFindings(ai.result.findings, supplied, fixText, code).findings) {
      const ruleName = supplied.find((rule) => rule.id === found.ruleId)!.name;
      warnings.push(`${describeFinding({ ...found, ruleName })}. ${found.reason}`);
    }
    if (ai.result.injection_suspected) warnings.push("The AI found text addressed to an automated reviewer.");
  }
  return { blocking, warnings };
}
