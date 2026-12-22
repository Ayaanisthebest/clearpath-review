/**
 * A suggested fix must not invent facts. Every figure, date and named source in it has to
 * be in the ad already or in the linked offer's terms.
 */
import type { CandidateFinding, OfferTerms } from "../types";
import { normaliseFigures } from "./text";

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

function unsupportedWords(fix: string, ad: string): string[] {
  const source = clean(ad).toLowerCase();
  const text = clean(fix);
  const months = [...text.matchAll(MONTH)]
    // "may" is usually a verb: a month only when it sits next to a number.
    .filter((m) => m[0].toLowerCase() !== "may" || /\d\s*$|^\s*\d/.test(text.slice(m.index - 4, m.index)) || /^\s*\d/.test(text.slice(m.index + 3)))
    .map((m) => m[0]);
  const claims = [...text.matchAll(SOURCE_CLAIM)].map((m) => m[0]);
  return [...months, ...claims, ...names(text)].filter((word) => !source.includes(word.toLowerCase()));
}

/**
 * The finding, without its suggested fix if the fix states something nobody has given.
 * The code rules' own fixes are fixed wording, so only their figures are tested.
 */
export function withoutInventedFacts(finding: CandidateFinding, ad: string, offer: OfferTerms | null): CandidateFinding {
  const fix = finding.suggestedFix;
  if (!fix) return finding;
  const invented = [
    ...unsupportedFigures(fix, ad, offer),
    ...(finding.origin === "ai" ? unsupportedWords(fix, ad) : []),
  ];
  if (invented.length === 0) return finding;
  const reason = finding.reason.split(" Needs a fact only you have:")[0];
  return {
    ...finding,
    suggestedFix: null,
    reason: `${reason} Needs a fact only you have: a correct fix would have to state ${[...new Set(invented)].join(", ")}, which is not in the ad or the linked offer.`,
  };
}
