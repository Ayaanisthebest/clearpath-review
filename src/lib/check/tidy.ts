/**
 * Keeps quotes small and findings single, across the code rules' and the AI's results.
 * Only claim and wording rules are touched: a figure rule's fix belongs to its own figure.
 */
import type { OfferTerms, Product } from "../types";
import { sentToAi } from "./checkers";
import { isCodeRule, runCodeRules } from "./code-rules";
import { findQuote } from "./text";
import { INJECTION_RULE_ID, type Candidate } from "./verify";

type Range = [number, number];
type Context = { content: string; product: Product; offer: OfferTerms | null };

const claimRule = (ruleId: string) => sentToAi(ruleId) && ruleId !== INJECTION_RULE_ID;

/** Where a clause ends: a sentence end, punctuation, a dash, or before a joining word. */
const CLAUSE_BREAK = /(?<=[.!?,;:])\s+|\s+[-–—]\s+|—|\n+|\s+(?=(?:so|and|but|because|before|while)\b)/g;

function clauses(text: string): Range[] {
  const out: Range[] = [];
  let from = 0;
  for (const match of text.matchAll(CLAUSE_BREAK)) {
    out.push([from, match.index]);
    from = match.index + match[0].length;
  }
  out.push([from, text.length]);
  return out.filter(([a, b]) => b > a);
}

/**
 * A quote that holds another rule's quote and more is cut back to the clauses apart from
 * it, if this rule's own code check still fires on what is left.
 */
function trim<T extends Candidate>(finding: T, others: string[], { content, product, offer }: Context): T {
  if (!finding.quote || !claimRule(finding.ruleId) || !isCodeRule(finding.ruleId)) return finding;
  const whole = findQuote(content, finding.quote);
  if (!whole) return finding;
  const inside = others.flatMap((quote): Range[] => {
    const range = quote ? findQuote(finding.quote, quote) : null;
    return range && range[1] - range[0] < finding.quote.length ? [range] : [];
  });
  if (inside.length === 0) return finding;

  const runs: Range[] = [];
  let joined = false;
  for (const [a, b] of clauses(finding.quote)) {
    const clear = !inside.some(([x, y]) => a < y && x < b);
    if (clear && joined) runs[runs.length - 1][1] = b;
    else if (clear) runs.push([a, b]);
    joined = clear;
  }
  for (const [a, b] of runs) {
    const quote = finding.quote.slice(a, b).replace(/[\s,;:]+$/, "");
    const hit = runCodeRules({ text: quote, product, offer }, [{ id: finding.ruleId, severity: finding.severity }]).find((f) => f.quote);
    // The old fix was written for the longer quote, so the rule's own fix for this one is used.
    if (hit) return { ...finding, quote, suggestedFix: hit.suggestedFix };
  }
  return finding;
}

/** Both fixes' sentences, each once. Null if either claim has no fix. */
function joinFixes(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return null;
  const sentences = [a, b].flatMap((fix) => fix.split(/(?<=[.!?])\s+/)).filter(Boolean);
  return [...new Set(sentences)].join(" ");
}

/** Nothing but spacing and punctuation between them, or some shared characters. */
const touching = (content: string, a: Range, b: Range) =>
  /^[\s.,;:!?"'”’()—–-]*$/.test(content.slice(Math.min(a[1], b[1]), Math.max(a[0], b[0])));

function merge<T extends Candidate>(findings: T[], content: string): T[] {
  const placed = findings.map((finding) => ({
    finding,
    range: finding.quote && claimRule(finding.ruleId) ? findQuote(content, finding.quote) : null,
  }));
  const out: typeof placed = [];
  const inOrder = [...placed].sort((a, b) => (a.range?.[0] ?? 0) - (b.range?.[0] ?? 0));
  for (const next of inOrder) {
    const range = next.range;
    const earlier = range && out.find((o) => o.range && o.finding.ruleId === next.finding.ruleId && touching(content, o.range, range));
    if (!earlier || !range) {
      out.push({ ...next });
      continue;
    }
    const before = earlier.range!;
    const joined: Range = [Math.min(before[0], range[0]), Math.max(before[1], range[1])];
    const holds = (outer: Range) => outer[0] === joined[0] && outer[1] === joined[1];
    const [a, b] = [earlier.finding, next.finding];
    earlier.range = joined;
    earlier.finding = {
      ...a,
      quote: content.slice(...joined),
      missingElement: a.missingElement ?? b.missingElement,
      missingFact: a.missingFact ?? b.missingFact,
      // A quote that already covers the other keeps its own fix.
      suggestedFix: holds(before) ? a.suggestedFix : holds(range) ? b.suggestedFix : joinFixes(a.suggestedFix, b.suggestedFix),
    };
  }
  return out.map((o) => o.finding);
}

/** `context` holds quotes of findings that are not being tidied but still count for trimming. */
export function tidyFindings<T extends Candidate>(
  findings: T[],
  at: Context,
  context: { ruleId: string; quote: string }[] = [],
): T[] {
  const all = [...findings, ...context];
  const trimmed = findings.map((finding) =>
    trim(
      finding,
      all.filter((other) => other.ruleId !== finding.ruleId).map((other) => other.quote),
      at,
    ),
  );
  return merge(trimmed, at.content);
}
