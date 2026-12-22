/** Checks the model's output against what it was given (SPEC section 7 steps 5 and 6). */
import { DISGUISE_REASON } from "./code-rules";
import { findQuote, hasPlaceholder, quotesOverlap, wordsKey } from "./text";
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

/** Seeded rules whose answer to a breach is to stop saying it. */
const PROHIBITIONS = new Set(
  "UDAAP-GUARANTEED UDAAP-PREAPPROVED FDIC-MISUSE UDAAP-URGENCY UDAAP-NO-FEES UDAAP-MISLEADING-SAVINGS FAIR-LENDING-EXCLUSION MORT-GOV-AFFILIATION".split(" "),
);

type SuppliedRule = {
  id: string;
  severity: Severity;
  type?: string;
  name?: string;
  requirement?: string;
  goodExample?: string;
};

const forbids = (rule: SuppliedRule) =>
  PROHIBITIONS.has(rule.id) || (rule.type === "house" && /\b(?:never|do not|don['’]t|must not|no)\b/i.test(`${rule.name} ${rule.requirement}`));

/** Words that carry no claim of their own. */
const PLAIN_WORDS = new Set(
  "a an the and or but of to for in on with at by from your you our we us is are be it its this that these as so more see check whether how what apply application prequalify prequalification qualify qualified approval approve approved eligible eligibility credit history income loan borrow borrower rate card mortgage term apr personal option today now learn clearpath financial fee origination applie".split(" "),
);
/** Wording that limits a claim: a fix holding it is a disclosure, not a new promise. */
const HEDGE = /\b(?:may|might|could|can|if|depends?|depending|subject|not|vary|varies|typical(?:ly)?|usually)\b/i;

const stems = (text: string) => wordsKey(text).split(" ").map((word) => word.replace(/(?<=..)s$/, ""));

/** Whether the quoted words stand alone, so that taking them out leaves whole sentences. */
function standsAlone(content: string, [start, end]: [number, number]): boolean {
  return (
    /(?:^|[.!?;:,\n])[ \t"“'‘]*$/.test(content.slice(0, start)) &&
    (/[.!?]["”'’]?$/.test(content.slice(start, end)) || /^[ \t"”'’]*(?:$|[.!?;,\n])/.test(content.slice(end)))
  );
}

/**
 * The model tends to "fix" a claim it should drop with a new one: "free money" becomes
 * "extra cash". Where the rule says not to say something, a fix that brings in new words,
 * with no figure and nothing limiting it, becomes a removal, or is withheld when removing
 * the words would break the sentence.
 */
function withoutNewClaims(finding: Candidate, asked: string | null, rule: SuppliedRule, content: string): Candidate {
  if (!finding.quote) return finding;
  const fix = finding.suggestedFix;
  // An empty string from the model asks for removal.
  if (asked !== "") {
    // A fix waiting on a fact (a blank, or one the model named) is withheld and explained later.
    if (!fix || !forbids(rule) || finding.missingFact || hasPlaceholder(fix) || /\d/.test(fix) || HEDGE.test(fix)) return finding;
    const known = new Set(stems(`${content} ${rule.requirement ?? ""} ${rule.goodExample ?? ""}`));
    if (stems(fix).every((word) => known.has(word) || PLAIN_WORDS.has(word))) return finding;
  }
  const range = findQuote(content, finding.quote);
  if (range && standsAlone(content, range)) return { ...finding, suggestedFix: "" };
  return { ...finding, suggestedFix: null, reason: `${finding.reason} Take these words out and reword the sentence.` };
}

/**
 * Keeps only findings for supplied rules, with a quote that is really in the ad (or no
 * quote at all), that the code checks or an earlier finding have not already reported.
 */
export function verifyFindings(
  found: AiFinding[],
  supplied: SuppliedRule[],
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
    out.findings.push(withoutCopiedText(withoutNewClaims(finding, item.suggested_fix?.trim() ?? null, rule, content), content));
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
