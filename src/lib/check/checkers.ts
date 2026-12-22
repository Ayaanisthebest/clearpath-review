/** Which checkers a rule has, and what may therefore be shown as passed. */
import { SEED_RULES } from "../rules/seed-rules";
import type { CheckStatus } from "../types";
import { isCodeRule } from "./code-rules";
import { INJECTION_RULE_ID } from "./verify";

/** Code rules the AI reads too. Kept in the rule definitions, so no database change is needed. */
const AI_ALSO = new Set(SEED_RULES.filter((rule) => rule.aiAlso).map((rule) => rule.id));

/** True when the rule goes to the model in its list of rules. */
export const sentToAi = (ruleId: string) => !isCodeRule(ruleId) || AI_ALSO.has(ruleId);

/** True when the rule is only fully checked once the AI has run. Injection is the model's own question. */
export const needsAi = (ruleId: string) => sentToAi(ruleId) || ruleId === INJECTION_RULE_ID;

export const checkedByBoth = (ruleId: string) => isCodeRule(ruleId) && needsAi(ruleId);

/**
 * Splits an ad's rules into passed and not fully checked. A rule passes only when every
 * checker assigned to it ran and found nothing.
 */
export function ruleOutcomes<T extends { id: string }>(
  run: { status: CheckStatus; passedRuleIds: string[]; ruleIdsChecked: string[] } | null,
  applicable: T[],
  flagged: Set<string>,
): { passed: T[]; notFullyChecked: T[] } {
  if (!run) return { passed: [], notFullyChecked: [] };
  // The status test also covers runs saved before the AI read any code-checked rule.
  const complete = (id: string) => run.status === "ok" || !needsAi(id);
  const passedIds = new Set(run.passedRuleIds.filter(complete));
  const checked = new Set(run.ruleIdsChecked.filter(complete));
  return {
    passed: applicable.filter((rule) => passedIds.has(rule.id) && !flagged.has(rule.id)),
    notFullyChecked: applicable.filter((rule) => !checked.has(rule.id) && !flagged.has(rule.id)),
  };
}
