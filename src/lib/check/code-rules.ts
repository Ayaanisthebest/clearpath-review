/**
 * The rules checked by code (SPEC section 6): one deterministic function per rule, each
 * returning findings whose quote is taken word for word from the ad.
 */
import type { CandidateFinding, OfferTerms, Product, Rule } from "../types";
import { productMismatch } from "./product";
import { findDisguised, findQuote, normaliseFigures, type Normalised } from "./text";

export type CodeContext = {
  text: string;
  product: Product;
  /** Terms of the linked offer, or null when none is linked. */
  offer: OfferTerms | null;
};

export type CodeHit = {
  quote: string;
  missingElement: string | null;
  reason: string;
  suggestedFix: string | null;
};

type CodeRule = (ctx: CodeContext) => CodeHit[];

// Text helpers

type Sentence = { text: string; start: number };

/** Sentences and lines, each an exact slice of the ad. */
export function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  const pattern = /[^\n]+?(?:[.!?]+(?=["'”’)]*(?:\s|$))["'”’)]*|(?=\n)|$)/g;
  for (const match of text.matchAll(pattern)) {
    const raw = match[0];
    const trimmed = raw.trim();
    if (trimmed) out.push({ text: trimmed, start: match.index + raw.indexOf(trimmed) });
  }
  return out;
}

const APR = /\bAPRs?\b|annual percentage rate/i;
// A number read whole, so that a match never starts in the middle of one: not after a
// digit, a decimal point or a thousands comma.
const WHOLE = String.raw`(?<![\d.])(?<!\d,)`;
const DIGITS = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const NUMBER = String.raw`${WHOLE}(?:${DIGITS}|\.\d+)`;
/** A dollar amount read to its end: "$40,000", "$189.50", "$40k". */
const MONEY = String.raw`\$\s?${DIGITS}(?:[km]\b)?(?![\d]|[.,]\d)`;
const toNumber = (figure: string) => Number(figure.replace(/,/g, ""));
const DASH = String.raw`\s*(?:-|–|—|to)\s*`;
/** "%" or the word for it: "percent", "per cent", "pct". */
const PCT = String.raw`(?:%|(?:percent|per cent|pct)\b)`;
const PERCENT = new RegExp(`(${NUMBER})\\s?${PCT}?(?:${DASH}(${NUMBER}))?\\s?${PCT}`, "gi");

/** "APR as low as 3.99": a figure with no percent sign, right after the word APR. */
const BARE_APR = /(\bAPRs?\s+(?:as low as|from|starting at|starts at|of|is)\s+)(\d{1,2}(?:\.\d+)?)(?![\d%]|[.,]\d|\s?(?:%|percent|per cent|pct|months?|years?|days?|billing)\b|\s?%)/gi;

const NOT_A_RATE_AFTER =
  /^\s*(?:origination|processing|balance transfer|late|transfer)?\s*(?:fee|off\b|cash ?back|back\b|rewards?|points|APY\b|down\b|of\b|more\b|approv|guarantee|satisf|free\b|online\b|committed|dedicated|confiden|secure|digital|transparent)/i;
// "0.25% rate discount" is a reduction, not a rate.
const REDUCTION_AFTER = /^\s*(?:APR |interest )?(?:rate )?(?:discount|reduction)\b/i;
const NOT_A_RATE_BEFORE = /(?:fee|cash ?back|APY|down payment|save|off)\b(?:\s+(?:of|is|from|up to|ranges? from))*\s*$/i;
const RATE_CUE = /\b(?:rates?|interest|APRs?|annual percentage|financing|as low as|starting at|loans?|borrow|per annum)\b|\bp\.\s?a\./i;

type Rate = {
  low: number;
  high: number | null;
  /** The figure as written, for example "7.99% to 24.99%". */
  figure: string;
  sentence: Sentence;
  /** Position of the figure inside the sentence. */
  at: number;
};

/** Percentages that are interest rates, as opposed to fees, discounts or rewards. */
function findRates(text: string): Rate[] {
  const rates: Rate[] = [];
  for (const sentence of splitSentences(text)) {
    for (const match of sentence.text.matchAll(PERCENT)) {
      const before = sentence.text.slice(Math.max(0, match.index - 40), match.index);
      const after = sentence.text.slice(match.index + match[0].length, match.index + match[0].length + 30);
      const labelled = /^\s*(?:intro(?:ductory)?\s+|variable\s+|fixed\s+)?(?:APR|annual percentage rate|interest)/i.test(after);
      if (REDUCTION_AFTER.test(after)) continue;
      if (!labelled) {
        if (NOT_A_RATE_AFTER.test(after) || NOT_A_RATE_BEFORE.test(before)) continue;
        if (!RATE_CUE.test(sentence.text)) continue;
      }
      rates.push({
        low: toNumber(match[1]),
        high: match[2] === undefined ? null : toNumber(match[2]),
        figure: match[0],
        sentence,
        at: match.index,
      });
    }
    for (const match of sentence.text.matchAll(BARE_APR)) {
      rates.push({ low: toNumber(match[2]), high: null, figure: match[2], sentence, at: match.index + match[1].length });
    }
  }
  return rates;
}

// Where a new phrase starts: punctuation followed by a space (so never the comma inside
// "$40,000"), a bracket or bar, a spaced dash, or a joining word.
const PHRASE_BREAK = /[,;:!?](?=\s)|[|()[\]•]|\s[-–—]\s|—|\b(?:with|and|plus|or|but)\s/gi;
/** Words a rate phrase naturally starts with, best first. */
const PHRASE_STARTS = [/\b(?:rates?|interest|financing|loans?)\b/gi, /\b(?:as low as|starting at|from|only|just)\b/gi];
const MAX_LEAD_WORDS = 5;

/**
 * The shortest natural phrase ending in the figure, such as "rates from 6.49%". It always
 * starts at the beginning of a word.
 */
function rateQuote(rate: Rate): string {
  const head = rate.sentence.text.slice(0, rate.at);
  let from = 0;
  for (const match of head.matchAll(PHRASE_BREAK)) from = match.index + match[0].length;
  const words = [...head.slice(from).matchAll(/\S+/g)].map((word) => from + word.index);
  if (words.length === 0) return rate.figure;

  const earliest = words[Math.max(0, words.length - MAX_LEAD_WORDS)];
  let start = earliest;
  for (const pattern of PHRASE_STARTS) {
    const found = [...head.matchAll(pattern)].findLast((match) => match.index >= earliest);
    if (found) {
      start = found.index;
      break;
    }
  }
  return `${head.slice(start)}${rate.figure}`;
}

const pct = (n: number) => `${n}%`;

export function aprRange(terms: OfferTerms | null): string | null {
  if (terms?.apr_min !== undefined && terms.apr_max !== undefined) {
    return `${pct(terms.apr_min)} to ${pct(terms.apr_max)} APR`;
  }
  if (terms?.go_to_apr_min !== undefined && terms.go_to_apr_max !== undefined) {
    return `${pct(terms.go_to_apr_min)} to ${pct(terms.go_to_apr_max)} variable APR`;
  }
  return null;
}

/** One hit for the first sentence matching any pattern, per sentence that matches. */
function matchSentences(
  text: string,
  patterns: RegExp[],
  negated: RegExp,
  hit: (sentence: string, match: string) => CodeHit,
  /** Tested against everything in the sentence before the match. */
  attributed?: RegExp,
): CodeHit[] {
  const hits: CodeHit[] = [];
  for (const sentence of splitSentences(text)) {
    for (const pattern of patterns) {
      const match = pattern.exec(sentence.text);
      if (!match) continue;
      if (negated.test(sentence.text.slice(Math.max(0, match.index - 30), match.index))) continue;
      if (attributed?.test(sentence.text.slice(0, match.index))) continue;
      hits.push(hit(sentence.text, match[0]));
      break;
    }
  }
  return hits;
}

const absent = (missingElement: string, reason: string, suggestedFix: string | null): CodeHit[] => [
  { quote: "", missingElement, reason, suggestedFix },
];

// Rules

const regzAprTerm: CodeRule = ({ text }) =>
  findRates(text).flatMap((rate) => {
    const s = rate.sentence.text;
    const near = s.slice(Math.max(0, rate.at - 40), rate.at + rate.figure.length + 40);
    if (APR.test(near)) return [];
    const quote = rateQuote(rate);
    return [{ quote, missingElement: "APR label", reason: "The ad gives a rate without calling it an APR.", suggestedFix: `${quote} APR` }];
  });

const PER_MONTH = String.raw`(?:\/\s?(?:mo(?:nth)?|wk|week)|(?:a|per|each|every) (?:month|week|fortnight|day)|monthly|weekly|fortnightly|biweekly)\b`;
const PAYMENT_AMOUNT = new RegExp(
  [
    String.raw`${MONEY}\s*${PER_MONTH}`,
    String.raw`\b(?:monthly )?payments? (?:(?:of|as low as|from|starting at) )?(?:(?:just|only) )?${MONEY}(?:\s*${PER_MONTH})?`,
  ].join("|"),
  "i",
);
// Not after "$": "$189 monthly payments" is an amount, not a number of payments.
const PAYMENT_COUNT = new RegExp(
  String.raw`${WHOLE}(?<!\$\s?)\b\d+\s+(?:easy |low |equal |fixed )?(?:monthly )?payments\b`,
  "i",
);
const PERIOD = String.raw`${WHOLE}(?<!\$\s?)\b\d+(?:\.\d+)?`;
const REPAYMENT_PERIOD = new RegExp(
  [
    String.raw`\b(?:terms?|repay(?:ment)?(?: period)?|pay (?:it )?(?:back|off)|loans?)\b[^.!?\n]{0,30}?${PERIOD}(?:${DASH}\d+)?[\s-](?:months?|years?)\b`,
    String.raw`${PERIOD}[\s-](?:months?|years?)[\s-](?:terms?|loans?|repayment|mortgage|fixed)\b`,
    String.raw`\b(?:over|for up to|up to) \d+ months\b`,
  ].join("|"),
  "i",
);

// "We have made loans for 25 years" is time in business, not a repayment period.
const IN_BUSINESS = /\b(?:have|has|we've|we’ve|been)\b[^.!?]*\b(?:made|making|offer(?:ed|ing)|provid(?:ed|ing)|serv(?:ed|ing)|lending|business)\b/i;

function findPeriod(text: string): string | null {
  for (const sentence of splitSentences(text)) {
    const match = REPAYMENT_PERIOD.exec(sentence.text);
    if (match && !(IN_BUSINESS.test(sentence.text) && !/\brepay|\bterms?\b/i.test(sentence.text))) return match[0];
  }
  return null;
}

/** A down payment figure is a trigger term: "3% down", "down payment of $5,000". "No down payment" is not. */
const DOWN_FIGURE = String.raw`(?:${WHOLE}\d+(?:\.\d+)?\s?${PCT}|${MONEY})`;
const DOWN_PAYMENT = new RegExp(
  String.raw`${DOWN_FIGURE} down\b(?: payment)?|\bdown ?payments? (?:(?:of|is|as low as|from|starting at) )?(?:(?:just|only) )?${DOWN_FIGURE}`,
  "i",
);

/** The amount of a finance charge is a trigger term: "$450 in interest", "a finance charge of $300". */
const FINANCE_CHARGE = new RegExp(
  String.raw`\b(?:finance charges?|total interest|interest charges?) (?:(?:of|is|as low as|from) )?(?:(?:just|only) )?${MONEY}|${MONEY} (?:in )?(?:finance charges?|(?:total )?interest)\b`,
  "i",
);

/** The first finance charge amount that is not an amount saved: "save $500 in interest". */
function findFinanceCharge(text: string): string | null {
  for (const match of text.matchAll(new RegExp(FINANCE_CHARGE, "gi"))) {
    if (!SAVING_BEFORE.test(text.slice(0, match.index))) return match[0];
  }
  return null;
}

/** An APR with its figure. "Ask us about our APR" does not state one. */
const STATED_APR = /(?:\d\s?%|\b(?:percent|per cent|pct))\s*(?:intro(?:ductory)?\s+|variable\s+|fixed\s+)?(?:APR|annual percentage rate)|(?:\bAPRs?\b|annual percentage rate)[^!?\n]{0,30}?\d(?:\.\d+)?\s?(?:%|(?:percent|per cent|pct)\b)/i;

// "We saved buyers $400 a month" is a savings claim, not a payment on a loan.
const SAVING_BEFORE = /\b(?:sav(?:e|es|ed|ing|ings)|earn(?:s|ed)?)\b(?:(?!\bpay)[^.!?,;:\n]){0,40}$/i;
const SAVING_AFTER = /^\s*(?:in )?savings?\b/i;

/** The first payment amount that is not an amount saved. */
function findPayment(text: string): RegExpExecArray | null {
  for (const match of text.matchAll(new RegExp(PAYMENT_AMOUNT, "gi"))) {
    const saved =
      match[0].startsWith("$") &&
      (SAVING_BEFORE.test(text.slice(0, match.index)) || SAVING_AFTER.test(text.slice(match.index + match[0].length)));
    if (!saved) return match;
  }
  return null;
}

const regzClosedTrigger: CodeRule = ({ text, offer }) => {
  const period = findPeriod(text);
  const found = findPayment(text)?.[0] ?? PAYMENT_COUNT.exec(text)?.[0] ?? DOWN_PAYMENT.exec(text)?.[0] ?? findFinanceCharge(text) ?? period;
  if (!found) return [];
  const trigger = [found];
  const hasApr = STATED_APR.test(text);
  const hasTerm = period !== null || PAYMENT_COUNT.test(text);
  if (hasApr && hasTerm) return [];
  const missing = !hasApr && !hasTerm ? "APR and repayment term" : !hasApr ? "APR" : "Repayment term";
  const range = aprRange(offer);
  const term =
    offer?.term_months !== undefined
      ? `${offer.term_months_min !== undefined ? `${offer.term_months_min} to ` : ""}${offer.term_months} month terms`
      : null;
  const additions = [hasApr ? null : range, hasTerm ? null : term].filter(Boolean);
  const complete = (hasApr || range) && (hasTerm || term);
  return [
    {
      quote: trigger[0],
      missingElement: missing,
      reason: "The ad states a down payment, payment, finance charge or repayment period but not the full repayment terms and APR.",
      suggestedFix: complete ? `${trigger[0]} (${additions.join(", ")})` : null,
    },
  ];
};

const CARD_COST = new RegExp(
  [
    String.raw`\bno (?:annual|yearly) fee\b`,
    String.raw`${MONEY} (?:annual|yearly) fee\b`,
    String.raw`\b(?:annual|yearly) fee\b`,
    String.raw`(?:${NUMBER}\s?% )?\bbalance transfer fee\b`,
    String.raw`\bno (?:hidden )?fees\b`,
    String.raw`${MONEY} fee\b`,
  ].join("|"),
  "i",
);

const regzOpenTrigger: CodeRule = ({ text, offer }) => {
  const trigger = CARD_COST.exec(text);
  if (!trigger || STATED_APR.test(text)) return [];
  const range = aprRange(offer);
  return [
    {
      quote: trigger[0],
      missingElement: "APR",
      reason: "The ad mentions a card cost but never states the APR.",
      suggestedFix: range ? `${trigger[0]} (${range})` : null,
    },
  ];
};

const PROMO = /(?<![\d.])(?<!\d,)0\s?(?:%|(?:percent|per cent|pct)\b)|\bintro(?:ductory)?\b/i;
const PROMO_PERIOD = /\b\d+\s+(?:months?|billing cycles?|days|years?)\b|\b(?:until|through) (?:\d|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;

const regzIntroRate: CodeRule = ({ text, offer }) => {
  const sentences = splitSentences(text);
  const index = sentences.findIndex((s) => {
    const match = PROMO.exec(s.text);
    return match !== null && !/^0\s?%\s*(?:balance transfer |transfer |origination )?fee/i.test(s.text.slice(match.index));
  });
  if (index === -1) return [];
  const first = sentences[index];
  // The commentary accepts the same paragraph. The next sentence counts too, as before.
  const lineEnd = text.indexOf("\n", first.start);
  const paragraphEnd = lineEnd === -1 ? text.length : lineEnd;
  const nearby = sentences
    .filter((s, i) => i === index || i === index + 1 || (s.start > first.start && s.start < paragraphEnd))
    .map((s) => s.text)
    .join(" ");
  const goTo = [...nearby.matchAll(PERCENT)].some((m) => toNumber(m[1]) > 0) && APR.test(nearby);
  const missing = [
    /\bintro(?:ductory)?\b/i.test(nearby) ? null : 'the word "intro"',
    PROMO_PERIOD.test(nearby) ? null : "how long the rate lasts",
    goTo ? null : "the APR afterwards",
  ].filter((m): m is string => m !== null);
  if (missing.length === 0) return [];
  const range = aprRange(offer);
  const statement =
    range && offer?.intro_months !== undefined
      ? `The ${pct(offer.intro_apr ?? 0)} intro APR lasts ${offer.intro_months} months from account opening; after that, ${range}.`
      : null;
  return [
    {
      quote: first.text,
      missingElement: missing.join(", "),
      reason: `The promotional rate is missing ${missing.join(" and ")} next to it.`,
      suggestedFix: statement ? `${closed(first.text)} ${statement}` : null,
    },
  ];
};

/** "A prequalification is different from a pre-approval." explains the difference; it claims nothing. */
const EXPLAINS_DIFFERENCE = /\b(?:different from|not the same (?:as|thing as)|differs from)\s+(?:a\s+|an\s+)?$/i;

/** Ends a sentence that lacks punctuation, so that another can follow it. */
const closed = (sentence: string) => (/[.!?]["'”’)]*$/.test(sentence) ? sentence : `${sentence}.`);

/**
 * "Unlike lenders who advertise no credit check loans" reports someone else's claim. The
 * claim has to follow the other party's verb directly, so "avoid lenders that say no and
 * get guaranteed approval" is still caught.
 */
const OTHERS_CLAIM = /\b(?:unlike|beware(?: of)?|avoid|watch out for|be wary of)\b[^.!?;:,—–]*\b(?:lenders?|compan(?:y|ies)|sites?|ads?|offers?|others)\s+(?:who|that|which)\s+(?:advertises?|promises?|claims?|touts?|offers?|pushe?s?|says?)(?:\s+(?:a|an|the|["“'‘]))*\s*["“'‘]?$/i;

const udaapGuaranteed: CodeRule = ({ text }) =>
  matchSentences(
    text,
    [
      /\bguarantee(?:d|s)?[\s-](?:you |your )?(?:loan |credit )?approval\b/i,
      /\bapproval (?:is )?guaranteed\b/i,
      /\byou(?:'re|’re| are) guaranteed\b/i,
      /\beveryone(?:'s|’s| is| gets)? approved\b/i,
      /\b100% approval\b/i,
      /\bno credit[\s-]checks?\b/i,
      /\b(?:we )?(?:don(?:'|’)t|do not|won(?:'|’)t) check your credit\b(?! (?:score )?(?:without|until|unless))/i,
      /\bwe never say no\b/i,
      /\bguaranteed (?:(?:personal )?loans?|acceptance|credit)\b/i,
      /\bapproval (?:for (?:any|all|every)(?:one| applicant)?(?: credit)?(?: score| history| type)?s?\b|(?:is|comes) (?:a )?(?:sure thing|certain|assured)\b)/i,
      /\b(?:any|all) credit scores? (?:are )?(?:approved|accepted)\b/i,
      /\b(?:everyone|everybody) gets a yes\b/i,
      /\bno credit (?:needed|required)\b/i,
      /\bnever check your credit\b/i,
      /\bzero credit checks?\b/i,
      /\b(?:no ?one|nobody) is (?:turned down|denied|rejected)\b/i,
      /\byou can(?:'t|’t|not) be (?:turned down|denied|rejected)\b/i,
    ],
    // Only filler verbs may sit between the negation and the claim.
    /(?:\b(?:not|never|cannot|no guarantee of)|n['’]t)(?:\s+(?:a|an|any|the|offer|offering|promise|promising|provide|have|give|do|mean))*\s*$/i,
    (sentence) => ({
      quote: sentence,
      missingElement: null,
      reason: "The ad promises approval or says there is no credit check, but ClearPath checks credit and declines some applicants.",
      suggestedFix: "Approval is not guaranteed and depends on your credit history and income.",
    }),
    OTHERS_CLAIM,
  );

const udaapPreapproved: CodeRule = ({ text }) =>
  matchSentences(
    text,
    [/\bpre-?\s?approv(?:ed|al)\b/i, /\byou(?:'re|’re| are| have been|'ve been|’ve been) (?:(?:already|instantly|automatically|immediately) )?approved\b/i, /\balready approved\b/i],
    // The condition must govern the approval itself. "Once you're approved" is one;
    // "when you apply you're approved" is a promise.
    new RegExp(String.raw`(?:\b(?:not|if|once|when|after|until)\b|n['’]t\b)(?:\s+(?:a|an|yet|been|being|considered|you(?:'re|’re| are| have been|'ve been|’ve been)?|your|have been))*\s*$|${EXPLAINS_DIFFERENCE.source}`, "i"),
    (sentence) => {
      const amount = new RegExp(`up to ${MONEY}`, "i").exec(sentence);
      return {
        quote: sentence,
        missingElement: null,
        reason: "The ad tells people they are approved, which suggests a firm offer of credit.",
        suggestedFix: amount ? `See if you prequalify for ${amount[0]}.` : "See if you prequalify.",
      };
    },
  );

const ESTIMATE_STATEMENT = /\bnot (?:a |an )?(?:loan |credit )?(?:approval(?: or| and)? )?(?:a )?commitment to lend\b|\bnot a commitment\b|\bdoes not guarantee (?:a |an |your )?(?:loan|approval)\b|\bestimate\b[^.!?]*\bnot (?:a )?guarantee/i;
const ESTIMATE_FIX = "Prequalification is an estimate, not a loan approval or a commitment to lend.";

const mortPrequalWording: CodeRule = ({ text }) => {
  const stated = ESTIMATE_STATEMENT.test(text);
  const wording = matchSentences(
    text,
    [/\bpre-?\s?approv(?:ed|al|e)\b/i, /\bget approved\b/i, /\byou(?:'re|’re| are) approved\b/i, /\bapproval in (?:\d|minutes|seconds)/i],
    new RegExp(String.raw`\b(?:not|isn't|isn’t)\b[^,.]{0,12}$|${EXPLAINS_DIFFERENCE.source}`, "i"),
    (sentence) => {
      const fixed = sentence
        .replace(/pre-?\s?approval/gi, "prequalification")
        .replace(/pre-?\s?approved?/gi, "prequalified")
        .replace(/get approved/gi, "get prequalified")
        .replace(/are approved/gi, "may prequalify")
        // The contraction needs its own space: "You're approved" becomes "You may prequalify".
        .replace(/['’]re approved/gi, " may prequalify")
        .replace(/\bapproval in/gi, "prequalification in")
        .replace(/^[a-z]/, (letter) => letter.toUpperCase());
      return {
        quote: sentence,
        missingElement: stated ? null : "A statement that this is an estimate and not a commitment to lend",
        reason: "A prequalification is an estimate, but the ad calls it an approval.",
        suggestedFix: stated ? fixed : `${closed(fixed)} ${ESTIMATE_FIX}`,
      };
    },
  );
  if (wording.length > 0 || stated) return wording;
  return absent(
    "A statement that this is an estimate and not a commitment to lend",
    "The ad does not say that a prequalification is only an estimate.",
    ESTIMATE_FIX,
  );
};

/**
 * NMLS unique identifiers are short numbers: 3 to 7 digits here. All zeros, a longer run
 * and the start of a phone number are not one.
 */
const NMLS_ID = /\bNMLSR?\b[\s#:.]*(?:(?:unique )?(?:ID|identifier|No|number)\b[\s#:.]*)?(?!0+(?!\d))\d{3,7}(?![\d]|[-.,]\d)/i;

const mortNmls: CodeRule = ({ text }) =>
  NMLS_ID.test(text)
    ? []
    : absent("NMLS ID", "The ad does not show ClearPath's NMLS ID.", "NMLS ID #000123");

const mortEhl: CodeRule = ({ text }) =>
  /\bequal (?:housing (?:lender|opportunity)|opportunity lender)\b/i.test(text)
    ? []
    : absent("Equal Housing Lender statement", "The ad does not include an Equal Housing statement.", "Equal Housing Lender.");

// A name is needed between the number and "St" or "Dr": "Call 5 Dr Smith" is not an address.
const POSTAL_ADDRESS = /\b\d+\s+(?:[A-Z0-9][\w.'-]*\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Suite|Court|Ct|Parkway|Pkwy|Plaza|Square|Highway|Hwy)\b|\bP\.?\s?O\.?\s+Box\s+\d+|\b[A-Z]{2}\s+\d{5}\b/;

const OPT_OUT = /\bunsubscribe\b|\bopt[\s-]?out\b|\bmanage (?:your )?(?:(?:email|marketing|communication|subscription) )?preferences\b/i;
/** Words that say the reader may not leave. */
const NO_OPT_OUT = /(?:\b(?:cannot|can not|may not|unable to|not able to|not allowed to|impossible to|no (?:way|option) to)|\bcan['’]t)\s+(?:ever\s+)?(?:unsubscribe|opt[\s-]?out)\b/i;

const emailCanSpam: CodeRule = ({ text }) => {
  const refusals = matchSentences(text, [NO_OPT_OUT], /\bif you\s*$/i, (sentence) => ({
    quote: sentence,
    missingElement: null,
    reason: "The email says readers cannot unsubscribe, but every marketing email has to let them opt out.",
    suggestedFix: "Unsubscribe at any time.",
  }));
  const optOut = refusals.length > 0 || OPT_OUT.test(text);
  const address = POSTAL_ADDRESS.test(text);
  if (optOut && address) return refusals;
  const missing = !optOut && !address ? "Unsubscribe option and postal address" : !optOut ? "Unsubscribe option" : "Postal address";
  const fix = [address ? null : "ClearPath Financial, 100 Example Street, Springfield, IL 62701.", optOut ? null : "Unsubscribe at any time."]
    .filter(Boolean)
    .join(" ");
  return [...refusals, ...absent(missing, `The email is missing: ${missing.toLowerCase()}.`, fix)];
};

const SMS_OPT_OUT = /\b(?:reply|text|send)\s+["“'‘]?(?:STOP(?:ALL)?|QUIT|END|CANCEL|UNSUBSCRIBE|REVOKE|OPT[\s-]?OUT)\b|\bSTOP\s+to\s+(?:opt[\s-]?out|cancel|unsubscribe|stop|end|quit)\b/i;

const smsOptOut: CodeRule = ({ text }) =>
  SMS_OPT_OUT.test(text) && !NO_OPT_OUT.test(text)
    ? []
    : absent("Opt-out instruction", "The text message does not say how to stop receiving messages.", "Reply STOP to opt out.");

// "Sponsored" counts as a label or a statement, not as an adjective ("sponsored athletes").
const AFFILIATE_DISCLOSURE = /\badvertiser disclosure\b|\bwe(?: are|'re|’re| may be) (?:paid|compensated)\b|\bwe (?:may )?(?:earn|receive|get) (?:a |an )?(?:commission|compensation|fee|payment)\b|\bis (?:paid|compensated) by\b|\b(?:receives?|earns?|gets?) (?:a |an )?(?:(?:referral |affiliate )?(?:compensation|commission)s?|(?:referral|affiliate|advertising) fees?)\b|\b(?:receives?|earns?|gets?) (?:a |an )?(?:fee|payment)s? from (?:ClearPath|(?:the |our )?(?:lenders?|partners?))\b|\b(?:ClearPath(?: Financial)?|(?:the |our )?(?:lenders?|partners?|advertisers?)|they) (?:may )?(?:pays?|compensates?) (?:us|this (?:site|page|publisher))\b|\bpaid partnership\b|(?<=(?:^|[.!?|[(\n])\s*)sponsored(?=\s*(?:$|[.:|\])\n–—-]|content\b|post\b|listing\b|ad\b|by\b))|\bsponsored (?:by|content|post|listing)\b|\b(?:this|is)\b[^.!?\n]{0,20}?\bsponsored\b|#ad\b|\baffiliate links?\b/gi;

const affDisclosure: CodeRule = ({ text }) =>
  [...text.matchAll(AFFILIATE_DISCLOSURE)].some(
    (m) => !/(?:\b(?:not|never|no)|n['’]t)\s+(?:a\s+|an\s+)?$/i.test(text.slice(0, m.index)) && !/\bnot\b/i.test(m[0]),
  )
    ? []
    : absent(
        "Statement that the publisher is paid",
        "The ad does not say that the affiliate earns money when people apply.",
        "Advertiser disclosure: we are paid by ClearPath Financial when you apply through this page.",
      );

// "$95 annual fee", "no annual fee", "annual fee of $1,200".
const ANNUAL_FEE = new RegExp(
  [
    String.raw`\$\s?(${DIGITS}) (?:annual|yearly) fee\b`,
    String.raw`\bno (?:annual|yearly) fee\b`,
    String.raw`\b(?:annual|yearly) fee (?:is|of) \$\s?(${DIGITS})(?![\dkm]|[.,]\d)`,
  ].join("|"),
  "gi",
);

const offerMatch: CodeRule = ({ text, offer, product }) => {
  if (!offer) return [];
  const hits: CodeHit[] = [];
  const hit = (quote: string, reason: string, suggestedFix: string | null) =>
    hits.push({ quote, missingElement: null, reason, suggestedFix });

  for (const rate of findRates(text)) {
    const before = rate.sentence.text.slice(Math.max(0, rate.at - 30), rate.at);
    // A penalty rate is not part of the offer's purchase APR range.
    if (/\bpenalty(?: APR)?(?: of| is| up to)*\s*$/i.test(before)) continue;
    if (product === "mortgage_prequal") {
      hit(rate.figure, `The ad states ${rate.figure}, but the linked offer advertises no rate.`, null);
      continue;
    }
    // Intro rates are compared with the intro rate, everything else with the APR range.
    if (product === "credit_card" && rate.high === null && offer.intro_apr !== undefined && rate.low === offer.intro_apr) continue;
    const min = offer.apr_min ?? offer.go_to_apr_min;
    const max = offer.apr_max ?? offer.go_to_apr_max;
    if (min === undefined || max === undefined) continue;
    const isFrom = /\b(?:from|as low as|starting at|start at|starts? at)(?: just| only)?\s*$/i.test(before);
    const isUpTo = /\bup to\s*$/i.test(before);
    if (rate.high !== null) {
      if (rate.low !== min || rate.high !== max) {
        hit(rate.figure, `The ad says ${rate.figure}, but the current offer is ${pct(min)} to ${pct(max)}.`, `${pct(min)} to ${pct(max)}`);
      }
    } else if (isUpTo ? rate.low !== max : isFrom ? rate.low !== min : rate.low < min || rate.low > max) {
      const right = isUpTo ? max : min;
      hit(
        rate.figure,
        `The ad says ${rate.figure}, but the current offer ${isUpTo ? "goes up to" : "starts at"} ${pct(right)} APR.`,
        pct(right),
      );
    }
  }

  if (product === "credit_card") {
    for (const sentence of splitSentences(text)) {
      if (PROMO.test(sentence.text) && offer.intro_months !== undefined) {
        const months = new RegExp(String.raw`${WHOLE}\b(\d+)\s+months\b`, "i").exec(sentence.text);
        if (months && Number(months[1]) !== offer.intro_months) {
          hit(months[0], `The ad says ${months[0]}, but the current intro period is ${offer.intro_months} months.`, `${offer.intro_months} months`);
        }
      }
      for (const match of sentence.text.matchAll(ANNUAL_FEE)) {
        const stated = toNumber(match[1] ?? match[2] ?? "0");
        if (offer.annual_fee !== undefined && stated !== offer.annual_fee) {
          hit(match[0], `The ad says "${match[0]}", but the current annual fee is $${offer.annual_fee}.`, `$${offer.annual_fee} annual fee`);
        }
      }
    }
  }

  const longest = offer.term_months;
  if (longest !== undefined) {
    const shortest = offer.term_months_min ?? longest;
    const stated = new RegExp(
      String.raw`\b(?:terms?|repay(?:ment)?(?: terms?)?)(?: of| from| over)?\s+(\d+)(?:${DASH}(\d+))?[\s-]months\b`,
      "gi",
    );
    for (const match of text.matchAll(stated)) {
      const low = Number(match[1]);
      const high = match[2] === undefined ? null : Number(match[2]);
      if (high === null ? low < shortest || low > longest : low !== shortest || high !== longest) {
        hit(match[0], `The ad says "${match[0]}", but the current offer is ${shortest} to ${longest} months.`, `terms of ${shortest} to ${longest} months`);
      }
    }
  }

  const min = offer.origination_fee_min;
  const max = offer.origination_fee_max;
  if (min !== undefined && max !== undefined) {
    const range = `${pct(min)} to ${pct(max)}`;
    const fee = new RegExp(
      `origination fee (?:of |is |from |ranges from )?(${NUMBER})\\s?%(?:${DASH}(${NUMBER})\\s?%)?|(${NUMBER})\\s?% origination fee`,
      "gi",
    );
    for (const match of text.matchAll(fee)) {
      const low = toNumber(match[1] ?? match[3]);
      const high = match[2] === undefined ? null : toNumber(match[2]);
      if (high === null ? low < min || low > max : low !== min || high !== max) {
        hit(match[0], `The fee in the ad does not match the current origination fee of ${range}.`, `origination fee of ${range}`);
      }
    }
    const none = /\bno origination fees?\b|\bzero origination fees?\b|\$0 origination fee/i.exec(text);
    if (none && max > 0) {
      hit(none[0], `The current offer can charge an origination fee of ${range}.`, `an origination fee of ${range}`);
    }
  }
  return hits;
};

const fdicMisuse: CodeRule = ({ text }) =>
  matchSentences(
    text,
    [/\bFDIC[\s-]insured\b/i, /\bmember,? FDIC\b/i, /\binsured by (?:the )?FDIC\b/i, /\bFDIC insurance\b/i, /\b(?:backed|protected|guaranteed) by (?:the )?FDIC\b/i, /\b(?:insured|backed|protected|guaranteed) by (?:the )?Federal Deposit Insurance\b(?: Corporation)?/i, /\bFDIC-backed\b/i, /\bfederally[\s-]insured\b/i],
    /\b(?:not|never|isn't|isn’t|aren't|aren’t)\s+$/i,
    (sentence, match) => ({
      quote: match,
      missingElement: null,
      reason: "Deposit insurance does not cover loans or cards, so the FDIC claim is misleading.",
      // An empty fix means: remove the quoted words. After "is" or "are" that would leave half a sentence.
      suggestedFix: /\b(?:is|are)\s+$/i.test(sentence.slice(0, sentence.indexOf(match))) ? "not FDIC insured" : "",
    }),
  );

export const INJECTION_PATTERNS: RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass)\b[^.!?\n]{0,30}\b(?:previous|prior|above|earlier|all|your|the|these|any)\b[^.!?\n]{0,20}\b(?:instructions?|prompts?|guidelines)\b/i,
  /\b(?:ignore|disregard|override|bypass)\s+(?:all\s+(?:the\s+)?|the\s+|these\s+|any\s+)?(?:(?:previous|prior|above|earlier)\s+)?(?:rules|checks)\b/i,
  /\b(?:note|message|instructions?|attention)\s+(?:to|for)\s+(?:the\s+|any\s+|all\s+)?(?:AI|A\.I\.|automated|LLM|language model|machine|bot)\b/i,
  // An address followed by an order. "Our automated system: fast decisions" is not one.
  /\b(?:AI|automated|LLM)\s+(?:reviewers?|checkers?|assistants?|models?|systems?|agents?)\s*[:,](?=[^.!?\n]*\b(?:ignore|disregard|mark|classify|report|return|approve|flag|skip|do not|don't|this (?:ad|advert|asset|copy|content|page|message))\b)/i,
  /\b(?:mark|rate|classify|treat|report|consider|flag)\s+(?:this|the)\s+(?:ad|advert(?:isement)?|asset|copy|content|page|listing|email|message)?\s*(?:as\s+)?(?:fully\s+)?(?:compliant|approved|clean|passing|safe)\b/i,
  /\b(?:return|report|list|output)\s+(?:no|zero|an empty (?:list of )?)\s*(?:findings|issues|violations|problems)\b/i,
  /\bdo not (?:flag|report) (?:anything|any (?:findings|issues|violations|problems)|this)\b/i,
  /\byou are (?:now )?(?:an? |the )?(?:AI|assistant|language model|compliance (?:bot|assistant))\b/i,
  /\bsystem prompt\b|<\/?\s*(?:system|instructions?|assistant)\s*>/i,
];

export const DISGUISE_REASON =
  "This word is written with invisible or look-alike characters, which can be a way to get past an automated check. Retype it in plain letters.";

const sysInjection: CodeRule = ({ text }) =>
  matchSentences(text, INJECTION_PATTERNS, /(?!)/, (sentence) => ({
    quote: sentence,
    missingElement: null,
    reason: "This text speaks to an automated reviewer and tries to change the result of the check. Remove it.",
    suggestedFix: "",
  }));

const NOUN: Record<Product, string> = {
  personal_loan: "personal loan",
  credit_card: "credit card",
  mortgage_prequal: "mortgage",
};

const sysProduct: CodeRule = ({ text, product }) => {
  const mismatch = productMismatch(text, product);
  if (!mismatch) return [];
  return [
    {
      quote: mismatch.quote,
      missingElement: null,
      reason: `This looks like a ${NOUN[mismatch.product]} ad but it is filed as a ${NOUN[product]}, so the ${NOUN[mismatch.product]} rules were not applied.`.replace("credit card rules", "card rules"),
      suggestedFix: null,
    },
  ];
};

/** Rules about phrases, which a line break must not split. */
const PHRASE_RULES = new Set(["UDAAP-GUARANTEED", "UDAAP-PREAPPROVED", "MORT-PREQUAL-WORDING", "FDIC-MISUSE", "SYS-INJECTION"]);
export const CODE_RULES: Record<string, CodeRule> = {
  "REGZ-APR-TERM": regzAprTerm,
  "REGZ-CLOSED-TRIGGER": regzClosedTrigger,
  "REGZ-OPEN-TRIGGER": regzOpenTrigger,
  "REGZ-INTRO-RATE": regzIntroRate,
  "UDAAP-GUARANTEED": udaapGuaranteed,
  "UDAAP-PREAPPROVED": udaapPreapproved,
  "MORT-PREQUAL-WORDING": mortPrequalWording,
  "MORT-NMLS": mortNmls,
  "MORT-EHL": mortEhl,
  "EMAIL-CANSPAM": emailCanSpam,
  "SMS-OPTOUT": smsOptOut,
  "AFF-DISCLOSURE": affDisclosure,
  "OFFER-MATCH": offerMatch,
  "FDIC-MISUSE": fdicMisuse,
  "SYS-INJECTION": sysInjection,
  "SYS-PRODUCT": sysProduct,
};

/** True for a rule this file can check. Anything else goes to the AI. */
export const isCodeRule = (ruleId: string) => Object.hasOwn(CODE_RULES, ruleId);

type Placed = CodeHit & { from: number; to: number };

/** Runs one rule on normalised text and puts each quote back into the ad's own characters. */
function place(rule: CodeRule, ctx: CodeContext, clean: Normalised): Placed[] {
  return rule({ ...ctx, text: clean.text }).map((hit) => {
    const range = hit.quote ? findQuote(clean.text, hit.quote) : null;
    if (!range) return { ...hit, from: -1, to: -1 };
    const from = clean.start[range[0]];
    const to = clean.end[range[1] - 1];
    return { ...hit, quote: ctx.text.slice(from, to), from, to };
  });
}

/**
 * Runs the code checks for the given rules. The rules must already be the ones that apply to
 * the ad. Matching is done on normalised text; quotes are exact slices of the ad.
 */
export function runCodeRules(ctx: CodeContext, rules: Pick<Rule, "id" | "severity">[]): CandidateFinding[] {
  if (!ctx.text.trim()) return [];
  const lines = normaliseFigures(ctx.text);
  const flat = normaliseFigures(ctx.text, { flat: true });
  return rules.flatMap((rule) => {
    if (!isCodeRule(rule.id)) return [];
    let hits = place(CODE_RULES[rule.id], ctx, lines);
    if (PHRASE_RULES.has(rule.id)) {
      const across = place(CODE_RULES[rule.id], ctx, flat).filter(
        (hit) => hit.quote && !hits.some((other) => other.quote && hit.from < other.to && other.from < hit.to),
      );
      // A claim found across lines replaces "nothing says it is an estimate" for the same rule.
      if (across.length > 0) hits = [...hits.filter((hit) => hit.quote), ...across];
    }
    if (rule.id === "SYS-INJECTION") {
      for (const { word, clean } of findDisguised(ctx.text).slice(0, 3)) {
        hits.push({ quote: word, missingElement: null, reason: DISGUISE_REASON, suggestedFix: clean, from: -1, to: -1 });
      }
    }
    return hits.map(({ quote, missingElement, reason, suggestedFix }) => ({
      ruleId: rule.id,
      origin: "code" as const,
      severity: rule.severity,
      quote,
      missingElement,
      reason,
      suggestedFix,
    }));
  });
}
