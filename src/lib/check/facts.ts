/**
 * A suggested fix must not invent facts. Every figure, date and named source in it has to
 * be in the ad already or in the linked offer's terms.
 */
import type { CandidateFinding, OfferTerms } from "../types";
import { hasPlaceholder, normaliseFigures } from "./text";
import type { Candidate } from "./verify";

const FIGURE = /\d+(?:,\d{3})*(?:\.\d+)?/g;
const MONTH = /\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/gi;
// Words that claim evidence or a feature the ad may not have.
const SOURCE_CLAIM =
  /\b(?:according to|based on (?:a|an|the|our|recent|independent)\b|comparison|compared (?:with|to)|survey|study|research|report(?:s|ed)?|ranked|rated|award(?:s|-winning)?|fixed)\b/gi;
// Capitalised words that are not a source: ordinary terms of these ads.
const PLAIN_NAMES = new Set(
  "ClearPath Financial APR APRs NMLS ID FDIC Equal Housing Lender Opportunity Advertiser Prequalification Prequalify Unsubscribe Approval Text STOP Reply".split(" "),
);

const clean = (text: string) => normaliseFigures(text, { flat: true }).text;
const figures = (text: string) => (clean(text).match(FIGURE) ?? []).map((f) => Number(f.replace(/,/g, "")));

/** Words capitalised in the middle of a sentence, which usually name something. */
const names = (text: string) =>
  [...text.matchAll(/(?<=[a-z0-9,;] )[A-Z][A-Za-z.&-]*[A-Za-z]/g)].map((m) => m[0]).filter((w) => !PLAIN_NAMES.has(w));

export function unsupportedFigures(fix: string, ad: string, offer: OfferTerms | null): string[] {
  const known = new Set([...figures(ad), ...Object.values(offer ?? {}).map(Number)]);
  return (clean(fix).match(FIGURE) ?? []).filter((f) => !known.has(Number(f.replace(/,/g, ""))));
}

function unsupportedMonths(fix: string, ad: string): string[] {
  const source = clean(ad).toLowerCase();
  const text = clean(fix);
  return [...text.matchAll(MONTH)]
    // "may" is usually a verb: a month only when it sits next to a number.
    .filter((m) => m[0].toLowerCase() !== "may" || /\d\s*$|^\s*\d/.test(text.slice(m.index - 4, m.index)) || /^\s*\d/.test(text.slice(m.index + 3)))
    .map((m) => m[0])
    .filter((word) => !source.includes(word.toLowerCase()));
}

function unsupportedWords(fix: string, ad: string): string[] {
  const source = clean(ad).toLowerCase();
  const text = clean(fix);
  const claims = [...text.matchAll(SOURCE_CLAIM)].map((m) => m[0]);
  return [...unsupportedMonths(fix, ad), ...[...claims, ...names(text)].filter((word) => !source.includes(word.toLowerCase()))];
}

/** What a fix for each rule usually needs, when the model did not say. */
const NEEDED: Record<string, string> = {
  "UDAAP-URGENCY": "the real end date of this offer",
  "UDAAP-NO-FEES": "which fees apply, including the origination fee range",
  "UDAAP-MISLEADING-SAVINGS": "the comparison or typical result this claim is based on",
  "UDAAP-CREDIT-IMPACT": "when a hard credit inquiry happens",
  "REGZ-AVAILABLE-TERMS": "the full rate range and who qualifies for the lowest rate",
  "REGZ-FIXED": "how long the rate is fixed",
  "REGZ-DEFERRED-INTEREST": "the promotional period and when interest is charged",
  "REGZ-APR-TERM": "the APR",
  "REGZ-CLOSED-TRIGGER": "the APR and repayment terms",
  "REGZ-OPEN-TRIGGER": "the APR",
  "REGZ-INTRO-RATE": "how long the intro rate lasts and the APR afterwards",
  "OFFER-MATCH": "the figures in the current offer",
  "MORT-NMLS": "the company's NMLS ID",
  "EMAIL-CANSPAM": "the company's real postal address",
  "SMS-OPTOUT": "the keyword that stops your messages",
  "ENDORSE-TESTIMONIAL": "the typical results and any payment to the person quoted",
};
const NEEDED_OTHERWISE = "a detail that is not in the ad or the linked offer";

const NOTE = "Needs a fact only you have:";

/** The model's name for the missing fact, unless it states a value nobody gave. */
function neededFact(ruleId: string, said: string | null, invented: string[], ad: string, offer: OfferTerms | null): string {
  const fact = said?.trim().replace(/[.\s]+$/, "") ?? "";
  const usable =
    fact !== "" &&
    fact.length <= 120 &&
    !hasPlaceholder(fact) &&
    unsupportedFigures(fact, ad, offer).length === 0 &&
    unsupportedMonths(fact, ad).length === 0 &&
    !invented.some((value) => fact.toLowerCase().includes(value.toLowerCase()));
  return usable ? fact : (NEEDED[ruleId] ?? NEEDED_OTHERWISE);
}

/**
 * The finding, without its suggested fix if the fix has a blank in it or states something
 * nobody has given. A withheld fix is explained by naming what is missing, never the
 * rejected value. The code rules' own fixes are fixed wording, so only their figures are tested.
 */
export function withoutInventedFacts(candidate: Candidate, ad: string, offer: OfferTerms | null): CandidateFinding {
  const { missingFact = null, ...finding } = candidate;
  // The model may still write the note itself. It is rebuilt below, from a checked value.
  const [reason, ownNote] = finding.reason.split(/\s*Needs a fact only you have:\s*/);
  const fix = finding.suggestedFix;
  const invented = fix
    ? [...unsupportedFigures(fix, ad, offer), ...(finding.origin === "ai" ? unsupportedWords(fix, ad) : [])]
    : [];
  const withheld = invented.length > 0 || hasPlaceholder(fix);
  const said = missingFact ?? ownNote ?? null;
  if (!withheld && (fix !== null || !said)) return { ...finding, reason };
  return {
    ...finding,
    suggestedFix: null,
    reason: `${reason} ${NOTE} ${neededFact(finding.ruleId, said, invented, ad, offer)}.`,
  };
}
