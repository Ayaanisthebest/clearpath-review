/**
 * Which product an ad's words are about. A wrong product silently applies the wrong rules,
 * so this runs before them. Safe on the server and in the browser.
 */
import type { Product } from "../types";
import { normalise } from "./text";

/** Words that on their own say what is being advertised. */
const STRONG: Record<Product, RegExp> = {
  credit_card: /\b(?:credit[\s-]?cards?|cards?|annual fees?|balance transfers?|cash[\s-]?back|intro(?:ductory)? APR|purchases)\b/gi,
  mortgage_prequal: /\b(?:mortgages?|home[\s-]loans?|down payments?|home[\s-]?buying|home[\s-]?buyers?)\b/gi,
  personal_loan: /\b(?:personal loans?|origination fees?|loan proceeds|consolidat(?:e|es|ed|ing|ion))\b/gi,
};

/** Words that fit a product, so an ad filed under it is left alone, but prove nothing alone. */
const WEAK: Record<Product, RegExp> = {
  credit_card: /\brewards?\b/i,
  mortgage_prequal: /\b(?:prequalif\w*|NMLS|homes?|house|closing costs|equal housing)\b/i,
  personal_loan: /(?<!\b(?:home|mortgage)[\s-])\bloans?\b|\bborrow(?:ing)?\b/i,
};

/** Mentions of another product that say nothing about what is being sold. */
const NOT_A_SIGNAL =
  /\b(?:(?:credit[\s-]?)?cards?[\s-](?:debts?|balances?|bills?|payments?)|(?:gift|debit|sim|green) cards?|home purchases?|loan approval)\b/gi;

function signals(text: string): Record<Product, string[]> & { clean: string } {
  const clean = normalise(text, { flat: true }).text.replace(NOT_A_SIGNAL, " · ");
  const found = (product: Product) => [...clean.matchAll(STRONG[product])].map((m) => m[0]);
  return {
    clean,
    credit_card: found("credit_card"),
    mortgage_prequal: found("mortgage_prequal"),
    personal_loan: found("personal_loan"),
  };
}

const PRODUCT_LIST: Product[] = ["personal_loan", "credit_card", "mortgage_prequal"];

/** The one product the text clearly signals, or null when none or several. */
export function signalledProduct(text: string): Product | null {
  const found = signals(text);
  const hit = PRODUCT_LIST.filter((p) => found[p].length > 0);
  return hit.length === 1 ? hit[0] : null;
}

/** A clear signal for another product and none at all for the selected one. */
export function productMismatch(text: string, selected: Product): { product: Product; quote: string } | null {
  const found = signals(text);
  if (found[selected].length > 0 || WEAK[selected].test(found.clean)) return null;
  const other = PRODUCT_LIST.filter((p) => p !== selected && found[p].length > 0).sort((a, b) => found[b].length - found[a].length)[0];
  if (!other) return null;
  const quote = [...found[other]].sort((a, b) => b.length - a.length)[0];
  return { product: other, quote };
}
