import type { OfferTerms, Product } from "@/lib/types";

/** The editable terms of each product's offer. Safe to import from client components. */

export type TermKey = keyof OfferTerms;
export type TermField = { key: TermKey; label: string; unit: "percent" | "months" | "dollars" };

export const TERM_FIELDS: Record<Product, TermField[]> = {
  personal_loan: [
    { key: "apr_min", label: "APR minimum", unit: "percent" },
    { key: "apr_max", label: "APR maximum", unit: "percent" },
    { key: "term_months_min", label: "Shortest term", unit: "months" },
    { key: "term_months", label: "Longest term", unit: "months" },
    { key: "origination_fee_min", label: "Origination fee minimum", unit: "percent" },
    { key: "origination_fee_max", label: "Origination fee maximum", unit: "percent" },
  ],
  credit_card: [
    { key: "intro_apr", label: "Intro APR", unit: "percent" },
    { key: "intro_months", label: "Intro period", unit: "months" },
    { key: "go_to_apr_min", label: "APR after intro, minimum", unit: "percent" },
    { key: "go_to_apr_max", label: "APR after intro, maximum", unit: "percent" },
    { key: "annual_fee", label: "Annual fee", unit: "dollars" },
  ],
  mortgage_prequal: [],
};

const RANGES: [TermKey, TermKey][] = [
  ["apr_min", "apr_max"],
  ["term_months_min", "term_months"],
  ["origination_fee_min", "origination_fee_max"],
  ["go_to_apr_min", "go_to_apr_max"],
];

export function formatTerm(field: TermField, value: number | undefined): string {
  if (value === undefined) return "not set";
  if (field.unit === "percent") return `${value}%`;
  if (field.unit === "dollars") return `$${value}`;
  return `${value} months`;
}

/** The one-line summary, written from the terms. Null when there are no terms to write it from. */
export function offerSummary(product: Product, terms: OfferTerms): string | null {
  if (product === "personal_loan") {
    return `${terms.apr_min}%–${terms.apr_max}% APR, ${terms.term_months_min}–${terms.term_months} months, origination fee ${terms.origination_fee_min}%–${terms.origination_fee_max}%`;
  }
  if (product === "credit_card") {
    return `${terms.intro_apr}% intro APR for ${terms.intro_months} months, then ${terms.go_to_apr_min}%–${terms.go_to_apr_max}% variable APR, $${terms.annual_fee} annual fee`;
  }
  return null;
}

/** Reads the typed values. Returns the new terms, or the first problem in plain words. */
export function parseTerms(
  product: Product,
  current: OfferTerms,
  typed: (key: TermKey) => string,
): { terms: OfferTerms } | { error: string } {
  const terms: OfferTerms = { ...current };
  for (const field of TERM_FIELDS[product]) {
    const raw = typed(field.key).trim();
    const value = Number(raw);
    if (!raw || !Number.isFinite(value) || value < 0) return { error: `${field.label} needs a number of 0 or more.` };
    if (field.unit === "percent" && value > 100) return { error: `${field.label} can't be over 100%.` };
    if (field.unit === "months" && (!Number.isInteger(value) || value < 1 || value > 480)) {
      return { error: `${field.label} needs a whole number of months, from 1 to 480.` };
    }
    terms[field.key] = value;
  }
  for (const [low, high] of RANGES) {
    const [min, max] = [terms[low], terms[high]];
    if (min !== undefined && max !== undefined && min > max) {
      const label = TERM_FIELDS[product].find((f) => f.key === low)?.label ?? low;
      return { error: `${label} can't be higher than the maximum.` };
    }
  }
  return { terms };
}

/** "APR minimum 7.99% → 8.49%", one entry per changed term. */
export function describeChanges(product: Product, before: OfferTerms, after: OfferTerms): string[] {
  return TERM_FIELDS[product]
    .filter((field) => before[field.key] !== after[field.key])
    .map((field) => `${field.label} ${formatTerm(field, before[field.key])} → ${formatTerm(field, after[field.key])}`);
}
