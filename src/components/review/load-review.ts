import { diffWords } from "diff";
import { offeredFix } from "@/lib/check/text";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import * as t from "@/db/schema";
import {
  getEventsForAsset,
  getFindingsForVersion,
  type AssetDetail,
  type FindingWithRule,
} from "@/lib/queries";
import { ruleOutcomes } from "@/lib/check/checkers";
import { ruleApplies } from "@/lib/rules/select-rules";
import { identicalFinding, stillContains } from "@/lib/check/text";
import { sameQuote } from "./text";
import type { FindingView, ReReview, RuleOption } from "./types";

/** Server only: shapes what the review screen needs. */

export function toView(finding: FindingWithRule, history: string | null = null): FindingView {
  const { rule } = finding;
  return {
    id: finding.id,
    ruleName: rule.name,
    ruleType: rule.type,
    citation: rule.sourceCitation,
    sourceUrl: rule.sourceUrl,
    statusNote: rule.statusNote,
    severity: finding.severity,
    status: finding.status,
    origin: finding.origin,
    quote: finding.quote,
    missingElement: finding.missingElement,
    reason: finding.reason,
    suggestedFix: offeredFix(finding),
    dismissReason: finding.dismissReason,
    history,
    checkKind: rule.checkKind,
    guidance: finding.guidance,
  };
}

/** Active rules for this ad, with the names of those its check passed and could not fully check. */
export async function getRuleChoices(
  detail: AssetDetail,
): Promise<{ options: RuleOption[]; passed: string[]; notFullyChecked: string[] }> {
  const rules = await db.select().from(t.rules).orderBy(asc(t.rules.name));
  const applicable = rules.filter((rule) => ruleApplies(rule, detail.asset));
  const flagged = new Set(detail.findings.filter((f) => f.status !== "fixed_by_submitter").map((f) => f.ruleId));
  const outcomes = ruleOutcomes(detail.latestCheckRun, applicable, flagged);
  return {
    options: applicable.map(({ id, name, type }) => ({ id, name, type })),
    passed: outcomes.passed.map((rule) => rule.name),
    notFullyChecked: outcomes.notFullyChecked.map((rule) => rule.name),
  };
}

/**
 * Compares the current version with the one reviewed last. Returns the grouping and,
 * per current finding, a line about its history.
 */
export async function getReReview(
  detail: AssetDetail,
): Promise<{ reReview: ReReview; history: Map<string, string> } | null> {
  const { asset, currentVersion, lastReviewedVersion, findings, latestCheckRun, decisions } = detail;
  if (!lastReviewedVersion) return null;

  const [previous, chain, events] = await Promise.all([
    getFindingsForVersion(lastReviewedVersion.id),
    db
      .select({ id: t.findings.id, from: t.findings.carriedFromFindingId })
      .from(t.findings)
      .where(eq(t.findings.assetId, asset.id)),
    getEventsForAsset(asset.id),
  ]);
  const sameVersion = lastReviewedVersion.id === currentVersion.id;
  const carriedFrom = new Map(chain.map((row) => [row.id, row.from]));

  const history = new Map<string, string>();
  const matched = new Set<string>();
  const stillOpen: string[] = [];
  const added: string[] = [];
  const dismissedEarlier: string[] = [];
  const reviewedAt = decisions[0]?.createdAt ?? lastReviewedVersion.createdAt;

  for (const finding of findings) {
    let before: FindingWithRule | undefined;
    if (sameVersion) {
      before = finding.createdAt <= reviewedAt ? finding : undefined;
    } else {
      const ancestors = new Set<string>();
      for (let id = finding.carriedFromFindingId; id && !ancestors.has(id); id = carriedFrom.get(id) ?? null) {
        ancestors.add(id);
      }
      before =
        previous.find((p) => ancestors.has(p.id)) ??
        previous.find((p) => p.ruleId === finding.ruleId && sameQuote(p.quote, finding.quote));
    }
    if (!before) {
      added.push(finding.id);
      continue;
    }
    matched.add(before.id);
    // A dismissal that was carried forward stays out of the way.
    if (finding.status === "dismissed" && before.status === "dismissed" && finding.createdAt > reviewedAt) {
      dismissedEarlier.push(finding.id);
    } else {
      stillOpen.push(finding.id);
    }
    if (!identicalFinding(before, finding)) continue;
    if (before.status === "agreed" && finding.status === "open") history.set(finding.id, "You agreed with this last time.");
    if (before.status === "dismissed") history.set(finding.id, "Dismissed at the last review.");
  }

  const fixed: FindingView[] = [];
  const unconfirmed: FindingView[] = [];
  for (const old of sameVersion ? [] : previous) {
    if (matched.has(old.id) || old.status === "dismissed") continue;
    // "Fixed" only when the words are gone. A missing statement is fixed if its check ran again.
    const rechecked =
      old.origin !== "reviewer" &&
      latestCheckRun !== null &&
      latestCheckRun.ruleIdsChecked.includes(old.ruleId) &&
      (old.origin === "code" || latestCheckRun.status === "ok");
    const isFixed = old.quote ? !stillContains(currentVersion.contentText, old.quote) : rechecked;
    (isFixed ? fixed : unconfirmed).push(toView(old));
  }

  const reopened = events.find((event) => event.type === "reopened" && event.createdAt > reviewedAt);
  return {
    history,
    reReview: {
      fromVersion: lastReviewedVersion.number,
      toVersion: currentVersion.number,
      why: reopened?.summary ?? null,
      diff: sameVersion ? [] : diffWords(lastReviewedVersion.contentText, currentVersion.contentText),
      stillOpen,
      added,
      dismissedEarlier,
      fixed,
      unconfirmed,
    },
  };
}
