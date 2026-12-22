/**
 * Fixes built from the linked offer's own terms, for AI findings whose right wording follows
 * from them. The model's fix is replaced only where the result still reads as ad copy.
 */
import type { OfferTerms } from "../types";
import { aprRange, splitSentences } from "./code-rules";
import { findQuote } from "./text";
import type { Candidate } from "./verify";

/** A sentence that is nothing but the blanket claim, so it can be swapped whole. */
const ONLY_NO_FEES = /^(?:there (?:are|is) )?(?:absolutely )?(?:no|zero)(?: hidden)? fees?(?:[,\s]+(?:period|ever|at all|whatsoever))?[.!]*$/i;
/** A rate claim that reads as a noun phrase, so another can take its place. */
const RATE_CLAIM =
  /^(?:(?:the )?(?:lowest|best) (?:\w+ )?rates?(?: around| anywhere| available| in (?:town|america|the country))?|rates? (?:as low as|from|starting at) \d+(?:\.\d+)?%(?: APR)?)[.!]?$/i;
const RATE_RULES = new Set(["UDAAP-MISLEADING-SAVINGS", "REGZ-AVAILABLE-TERMS"]);

function feeStatement(offer: OfferTerms): string | null {
  const { origination_fee_min: min, origination_fee_max: max, annual_fee: annual } = offer;
  if (min !== undefined && max !== undefined && max > 0) return `An origination fee of ${min}% to ${max}% applies.`;
  return annual ? `A $${annual} annual fee applies.` : null;
}

export function withOfferFix(finding: Candidate, content: string, offer: OfferTerms | null): Candidate {
  if (!offer || !finding.quote) return finding;
  if (finding.ruleId === "UDAAP-NO-FEES") {
    const fix = feeStatement(offer);
    const at = findQuote(content, finding.quote);
    const sentence = at && splitSentences(content).find((s) => s.start <= at[0] && at[0] < s.start + s.text.length);
    if (fix && sentence && ONLY_NO_FEES.test(sentence.text)) {
      return { ...finding, quote: sentence.text, suggestedFix: fix };
    }
  }
  const range = aprRange(offer);
  if (range && RATE_RULES.has(finding.ruleId) && RATE_CLAIM.test(finding.quote)) {
    const start = /^[A-Z]/.test(finding.quote) ? "Rates" : "rates";
    const end = /[.!]$/.test(finding.quote) ? "." : "";
    return { ...finding, suggestedFix: `${start} of ${range}${end}` };
  }
  return finding;
}
