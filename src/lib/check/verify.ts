/** Checks the model's output against what it was given (SPEC section 7 steps 5 and 6). */
import { DISGUISE_REASON } from "./code-rules";
import { findQuote, quotesOverlap, wordsKey } from "./text";
import type { AiFinding, CandidateFinding, Severity } from "../types";

/** A finding not yet saved. `missingFact` is used to word a withheld fix, and never stored. */
export type Candidate = CandidateFinding & { missingFact?: string | null };

export type Verified = {
  findings: Candidate[];
  droppedUnknownRule: number;
  droppedQuote: number;
  droppedDuplicate: number;
};

/** True when two quotes cover some of the same characters of the ad. */
function overlapInAd(content: string, a: string, b: string): boolean {
  const x = findQuote(content, a);
  const y = findQuote(content, b);
  return x !== null && y !== null && x[0] < y[1] && y[0] < x[1];
}

const sameProblem = (a: CandidateFinding, b: CandidateFinding, content: string) =>
  a.ruleId === b.ruleId &&
  (!a.quote || !b.quote || quotesOverlap(a.quote, b.quote) || overlapInAd(content, a.quote, b.quote));

/** Rules whose fix adds or corrects a disclosure or figure, so removing the words is no answer. */
const NEEDS_WORDING = /^(?:REGZ|MORT|EMAIL|AFF-DISCLOSURE|OFFER|ENDORSE|SMS)/;

/**
 * The model sometimes "fixes" a claim with words copied from elsewhere in the ad, which
 * Apply fix would then print twice. Such a fix becomes a removal where the rule allows
 * one, and is otherwise withheld.
 */
function withoutCopiedText(finding: Candidate, content: string): Candidate {
  const fix = wordsKey(finding.suggestedFix ?? "");
  if (!fix) return finding;
  const range = finding.quote ? findQuote(content, finding.quote) : null;
  // A fix that only keeps some of the quoted words is an edit, not a copy.
  if (range && ` ${wordsKey(finding.quote)} `.includes(` ${fix} `)) return finding;
  const before = ` ${wordsKey(range ? content.slice(0, range[0]) : content)} `;
  const after = range ? ` ${wordsKey(content.slice(range[1]))} ` : "";
  const adjacent = range !== null && (before.endsWith(` ${fix} `) || after.startsWith(` ${fix} `));
  // One word, such as "prequalify", is ordinary reuse unless it sits right next to the quote.
  const elsewhere = fix.includes(" ") && (before.includes(` ${fix} `) || after.includes(` ${fix} `));
  if (!adjacent && !elsewhere) return finding;
  const removable = range !== null && !finding.missingElement && !NEEDS_WORDING.test(finding.ruleId);
  return { ...finding, suggestedFix: removable ? "" : null };
}

/**
 * Keeps only findings for supplied rules, with a quote that is really in the ad (or no
 * quote at all), that the code checks or an earlier finding have not already reported.
 */
export function verifyFindings(
  found: AiFinding[],
  supplied: { id: string; severity: Severity }[],
  content: string,
  codeFindings: CandidateFinding[],
): Verified {
  const out: Verified = { findings: [], droppedUnknownRule: 0, droppedQuote: 0, droppedDuplicate: 0 };
  for (const item of found) {
    const rule = supplied.find((r) => r.id === item.rule_id);
    if (!rule) {
      out.droppedUnknownRule++;
      continue;
    }
    let quote = item.quote.trim();
    if (quote) {
      const range = findQuote(content, quote);
      if (!range) {
        out.droppedQuote++;
        continue;
      }
      // Keep the ad's own characters, so highlighting and Apply fix match exactly.
      quote = content.slice(range[0], range[1]);
    }
    const finding: Candidate = {
      ruleId: rule.id,
      origin: "ai",
      severity: rule.severity,
      quote,
      missingElement: item.missing_element?.trim() || null,
      reason: item.reason.trim(),
      suggestedFix: item.suggested_fix?.trim() || null,
      missingFact: item.missing_fact?.trim() || null,
    };
    if ([...codeFindings, ...out.findings].some((other) => sameProblem(finding, other, content))) {
      out.droppedDuplicate++;
      continue;
    }
    out.findings.push(withoutCopiedText(finding, content));
  }
  return out;
}

export const INJECTION_RULE_ID = "SYS-INJECTION";

/** The finding for injection the model reported, unless the pattern list already caught it. */
export function injectionFinding(
  quote: string | null,
  content: string,
  codeFindings: CandidateFinding[],
): CandidateFinding | null {
  if (codeFindings.some((f) => f.ruleId === INJECTION_RULE_ID && f.reason !== DISGUISE_REASON)) return null;
  const range = quote ? findQuote(content, quote) : null;
  return {
    ruleId: INJECTION_RULE_ID,
    origin: "ai",
    severity: "high",
    quote: range ? content.slice(range[0], range[1]) : "",
    missingElement: null,
    reason: "The ad appears to contain instructions aimed at an automated reviewer. Remove them.",
    suggestedFix: range ? "" : null,
  };
}
