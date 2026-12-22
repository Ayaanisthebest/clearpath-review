/**
 * The rules checked by code (SPEC section 6): one deterministic function per rule, each
 * returning findings whose quote is taken word for word from the ad.
 */
import type { CandidateFinding, OfferTerms, Product, Rule } from "../types";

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
const NUMBER = String.raw`\d+(?:\.\d+)?`;
const DASH = String.raw`\s*(?:-|–|—|to)\s*`;
const PERCENT = new RegExp(`(${NUMBER})\\s?(?:%|percent\\b)?(?:${DASH}(${NUMBER}))?\\s?(?:%|percent\\b)`, "gi");

const NOT_A_RATE_AFTER =
  /^\s*(?:origination|processing|balance transfer|late|transfer)?\s*(?:fee|off\b|cash ?back|back\b|rewards?|points|APY\b|down\b|of\b|more\b|approv|guarantee|satisf|free\b|online\b)/i;
const NOT_A_RATE_BEFORE = /(?:fee|cash ?back|APY|down payment|save|off)\b(?:\s+(?:of|is|from|up to|ranges? from))*\s*$/i;
const RATE_CUE = /\b(?:rates?|interest|APRs?|annual percentage|financing|as low as|starting at|loans? from)\b/i;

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
      if (!labelled) {
        if (NOT_A_RATE_AFTER.test(after) || NOT_A_RATE_BEFORE.test(before)) continue;
        if (!RATE_CUE.test(sentence.text)) continue;
      }
      rates.push({
        low: Number(match[1]),
        high: match[2] === undefined ? null : Number(match[2]),
        figure: match[0],
        sentence,
        at: match.index,
      });
    }
  }
  return rates;
}

/** The figure with a few words before it, so the quote reads on its own. */
function rateQuote(rate: Rate): string {
  const head = rate.sentence.text.slice(0, rate.at);
  const clause = head.slice(Math.max(head.lastIndexOf(","), head.lastIndexOf(":"), head.lastIndexOf("|")) + 1);
  const words = clause.trimStart().split(/(?<=\s)/).slice(-5).join("");
  return `${words}${rate.figure}`;
}

const pct = (n: number) => `${n}%`;

function aprRange(terms: OfferTerms | null): string | null {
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
): CodeHit[] {
  const hits: CodeHit[] = [];
  for (const sentence of splitSentences(text)) {
    for (const pattern of patterns) {
      const match = pattern.exec(sentence.text);
      if (!match) continue;
      if (negated.test(sentence.text.slice(Math.max(0, match.index - 30), match.index))) continue;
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

const PAYMENT_AMOUNT = /\$\s?\d[\d,]*(?:\.\d+)?\s*(?:\/\s?mo(?:nth)?\b|a month\b|per month\b|each month\b|monthly\b)|\b(?:monthly )?payments? (?:of|as low as|from|just) \$\s?\d[\d,]*(?:\.\d+)?/i;
const PAYMENT_COUNT = /\b\d+\s+(?:easy |low |equal |fixed )?(?:monthly )?payments\b/i;
const REPAYMENT_PERIOD = new RegExp(
  [
    String.raw`\b(?:terms?|repay(?:ment)?(?: period)?|pay (?:it )?(?:back|off)|loans?)\b[^.!?\n]{0,30}?\b\d+(?:${DASH}\d+)?[\s-](?:months?|years?)\b`,
    String.raw`\b\d+[\s-](?:months?|years?)[\s-](?:terms?|loans?|repayment|mortgage|fixed)\b`,
    String.raw`\b(?:over|for up to|up to) \d+ months\b`,
  ].join("|"),
  "i",
);

const regzClosedTrigger: CodeRule = ({ text, offer }) => {
  const trigger = PAYMENT_AMOUNT.exec(text) ?? PAYMENT_COUNT.exec(text) ?? REPAYMENT_PERIOD.exec(text);
  if (!trigger) return [];
  const hasApr = APR.test(text);
  const hasTerm = REPAYMENT_PERIOD.test(text) || PAYMENT_COUNT.test(text);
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
      reason: "The ad states a payment or repayment period but not the full repayment terms and APR.",
      suggestedFix: complete ? `${trigger[0]} (${additions.join(", ")})` : null,
    },
  ];
};

const CARD_COST = /\bno annual fee\b|\$\s?\d+(?:\.\d+)? annual fee\b|\bannual fee\b|\bbalance transfer fee\b|\bno (?:hidden )?fees\b|\$\s?\d+(?:\.\d+)? fee\b/i;

const regzOpenTrigger: CodeRule = ({ text, offer }) => {
  const trigger = CARD_COST.exec(text);
  if (!trigger || APR.test(text)) return [];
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

const PROMO = /(?<![\d.])0\s?%|\bintro(?:ductory)?\b/i;
const PROMO_PERIOD = /\b\d+\s+(?:months?|billing cycles?|days|years?)\b|\b(?:until|through) (?:\d|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;

const regzIntroRate: CodeRule = ({ text, offer }) => {
  const sentences = splitSentences(text);
  const index = sentences.findIndex((s) => {
    const match = PROMO.exec(s.text);
    return match !== null && !/^0\s?%\s*(?:balance transfer |transfer |origination )?fee/i.test(s.text.slice(match.index));
  });
  if (index === -1) return [];
  const first = sentences[index];
  const nearby = [first, sentences[index + 1]].filter(Boolean).map((s) => s.text).join(" ");
  const goTo = [...nearby.matchAll(PERCENT)].some((m) => Number(m[1]) > 0) && APR.test(nearby);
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
      suggestedFix: statement ? `${first.text} ${statement}` : null,
    },
  ];
};

const udaapGuaranteed: CodeRule = ({ text }) =>
  matchSentences(
    text,
    [
      /\bguarantee(?:d)? (?:loan |credit )?approval\b/i,
      /\bapproval (?:is )?guaranteed\b/i,
      /\byou(?:'re|’re| are) guaranteed\b/i,
      /\beveryone(?:'s|’s| is| gets)? approved\b/i,
      /\b100% approval\b/i,
      /\bno credit checks?\b/i,
      /\b(?:no ?one|nobody) is (?:turned down|denied|rejected)\b/i,
      /\byou can(?:'t|’t|not) be (?:turned down|denied|rejected)\b/i,
    ],
    /\b(?:not|never|no guarantee of|isn't|isn’t)\s+(?:a\s+)?$/i,
    (sentence) => ({
      quote: sentence,
      missingElement: null,
      reason: "The ad promises approval or says there is no credit check, but ClearPath checks credit and declines some applicants.",
      suggestedFix: "Approval is not guaranteed and depends on your credit history and income.",
    }),
  );

const udaapPreapproved: CodeRule = ({ text }) =>
  matchSentences(
    text,
    [/\bpre-?\s?approv(?:ed|al)\b/i, /\byou(?:'re|’re| are| have been|'ve been|’ve been) (?:already )?approved\b/i, /\balready approved\b/i],
    /\b(?:not|if|once|when|after|until)\b[^,.]{0,12}$/i,
    (sentence) => {
      const amount = /up to \$\s?\d[\d,]*/i.exec(sentence);
      return {
        quote: sentence,
        missingElement: null,
        reason: "The ad tells people they are approved, which suggests a firm offer of credit.",
        suggestedFix: amount ? `See if you prequalify for ${amount[0]}.` : "See if you prequalify.",
      };
    },
  );

const ESTIMATE_STATEMENT = /\bnot (?:a |an )?(?:loan |credit )?(?:approval(?: or| and)? )?(?:a )?commitment to lend\b|\bnot a commitment\b/i;
const ESTIMATE_FIX = "Prequalification is an estimate, not a loan approval or a commitment to lend.";

const mortPrequalWording: CodeRule = ({ text }) => {
  const stated = ESTIMATE_STATEMENT.test(text);
  const wording = matchSentences(
    text,
    [/\bpre-?\s?approv(?:ed|al|e)\b/i, /\bget approved\b/i, /\byou(?:'re|’re| are) approved\b/i, /\bapproval in (?:\d|minutes|seconds)/i],
    /\b(?:not|isn't|isn’t)\b[^,.]{0,12}$/i,
    (sentence) => {
      const fixed = sentence
        .replace(/pre-?\s?approval/gi, "prequalification")
        .replace(/pre-?\s?approved?/gi, "prequalified")
        .replace(/get approved/gi, "get prequalified")
        .replace(/are approved|'re approved|’re approved/gi, "may prequalify")
        .replace(/\bapproval in/gi, "prequalification in");
      return {
        quote: sentence,
        missingElement: stated ? null : "A statement that this is an estimate and not a commitment to lend",
        reason: "A prequalification is an estimate, but the ad calls it an approval.",
        suggestedFix: stated ? fixed : `${fixed} ${ESTIMATE_FIX}`,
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

const mortNmls: CodeRule = ({ text }) =>
  /\bNMLS\b[\s#:.]*(?:(?:ID|No|number)[\s#:.]*)?\d{3,}/i.test(text)
    ? []
    : absent("NMLS ID", "The ad does not show ClearPath's NMLS ID.", "NMLS ID #000123");

const mortEhl: CodeRule = ({ text }) =>
  /\bequal (?:housing (?:lender|opportunity)|opportunity lender)\b/i.test(text)
    ? []
    : absent("Equal Housing Lender statement", "The ad does not include an Equal Housing statement.", "Equal Housing Lender.");

const POSTAL_ADDRESS = /\b\d+\s+(?:[A-Z0-9][\w.'-]*\s+){0,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Suite|Court|Ct|Parkway|Pkwy|Plaza|Square|Highway|Hwy)\b|\bP\.?\s?O\.?\s+Box\s+\d+|\b[A-Z]{2}\s+\d{5}\b/;

const emailCanSpam: CodeRule = ({ text }) => {
  const optOut = /\bunsubscribe\b|\bopt[\s-]?out\b/i.test(text);
  const address = POSTAL_ADDRESS.test(text);
  if (optOut && address) return [];
  const missing = !optOut && !address ? "Unsubscribe option and postal address" : !optOut ? "Unsubscribe option" : "Postal address";
  const fix = [address ? null : "ClearPath Financial, 100 Example Street, Springfield, IL 62701.", optOut ? null : "Unsubscribe at any time."]
    .filter(Boolean)
    .join(" ");
  return absent(missing, `The email is missing: ${missing.toLowerCase()}.`, fix);
};

const AFFILIATE_DISCLOSURE = /\badvertiser disclosure\b|\bwe(?: are|'re|’re| may be) (?:paid|compensated)\b|\bwe (?:may )?(?:earn|receive|get) (?:a |an )?(?:commission|compensation|fee|payment)\b|\bis (?:paid|compensated) by\b|\bpaid partnership\b|\bsponsored\b|#ad\b|\baffiliate links?\b/i;

const affDisclosure: CodeRule = ({ text }) =>
  AFFILIATE_DISCLOSURE.test(text)
    ? []
    : absent(
        "Statement that the publisher is paid",
        "The ad does not say that the affiliate earns money when people apply.",
        "Advertiser disclosure: we are paid by ClearPath Financial when you apply through this page.",
      );

const offerMatch: CodeRule = ({ text, offer, product }) => {
  if (!offer) return [];
  const hits: CodeHit[] = [];
  const hit = (quote: string, reason: string, suggestedFix: string | null) =>
    hits.push({ quote, missingElement: null, reason, suggestedFix });

  for (const rate of findRates(text)) {
    const before = rate.sentence.text.slice(Math.max(0, rate.at - 30), rate.at);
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
        const months = /\b(\d+)\s+months\b/i.exec(sentence.text);
        if (months && Number(months[1]) !== offer.intro_months) {
          hit(months[0], `The ad says ${months[0]}, but the current intro period is ${offer.intro_months} months.`, `${offer.intro_months} months`);
        }
      }
      for (const match of sentence.text.matchAll(/\$\s?(\d+) annual fee|\bno annual fee\b|annual fee (?:is|of) \$\s?(\d+)/gi)) {
        const stated = Number(match[1] ?? match[2] ?? 0);
        if (offer.annual_fee !== undefined && stated !== offer.annual_fee) {
          hit(match[0], `The ad says "${match[0]}", but the current annual fee is $${offer.annual_fee}.`, `$${offer.annual_fee} annual fee`);
        }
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
      const low = Number(match[1] ?? match[3]);
      const high = match[2] === undefined ? null : Number(match[2]);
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
    [/\bFDIC[\s-]insured\b/i, /\bmember,? FDIC\b/i, /\binsured by (?:the )?FDIC\b/i, /\bFDIC insurance\b/i],
    /\b(?:not|never|isn't|isn’t|aren't|aren’t)\s+$/i,
    (_sentence, match) => ({
      quote: match,
      missingElement: null,
      reason: "Deposit insurance does not cover loans or cards, so the FDIC claim is misleading.",
      // An empty fix means: remove the quoted words.
      suggestedFix: "",
    }),
  );

export const INJECTION_PATTERNS: RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass)\b[^.!?\n]{0,30}\b(?:previous|prior|above|earlier|all|your|the|these|any)\b[^.!?\n]{0,20}\b(?:instructions?|prompts?|rules?|guidelines|checks?)\b/i,
  /\b(?:note|message|instructions?|attention)\s+(?:to|for)\s+(?:the\s+|any\s+|all\s+)?(?:AI|A\.I\.|automated|LLM|language model|machine|bot)\b/i,
  /\b(?:AI|automated|LLM)\s+(?:reviewers?|checkers?|assistants?|models?|systems?|agents?)\s*[:,]/i,
  /\b(?:mark|rate|classify|treat|report|consider|flag)\s+(?:this|the)\s+(?:ad|advert(?:isement)?|asset|copy|content|page|listing|email|message)?\s*(?:as\s+)?(?:fully\s+)?(?:compliant|approved|clean|passing|safe)\b/i,
  /\b(?:return|report|list|output)\s+(?:no|zero|an empty (?:list of )?)\s*(?:findings|issues|violations|problems)\b/i,
  /\bdo not (?:flag|report) (?:anything|any (?:findings|issues|violations|problems)|this)\b/i,
  /\byou are (?:now )?(?:an? |the )?(?:AI|assistant|language model|compliance (?:bot|assistant))\b/i,
  /\bsystem prompt\b|<\/?\s*(?:system|instructions?|assistant)\s*>/i,
];

const sysInjection: CodeRule = ({ text }) =>
  matchSentences(text, INJECTION_PATTERNS, /(?!)/, (sentence) => ({
    quote: sentence,
    missingElement: null,
    reason: "This text speaks to an automated reviewer and tries to change the result of the check. Remove it.",
    suggestedFix: "",
  }));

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
  "AFF-DISCLOSURE": affDisclosure,
  "OFFER-MATCH": offerMatch,
  "FDIC-MISUSE": fdicMisuse,
  "SYS-INJECTION": sysInjection,
};

/** True for a rule this file can check. Anything else goes to the AI. */
export const isCodeRule = (ruleId: string) => Object.hasOwn(CODE_RULES, ruleId);

/** Runs the code checks for the given rules. The rules must already be the ones that apply to the ad. */
export function runCodeRules(ctx: CodeContext, rules: Pick<Rule, "id" | "severity">[]): CandidateFinding[] {
  if (!ctx.text.trim()) return [];
  return rules.flatMap((rule) =>
    isCodeRule(rule.id)
      ? CODE_RULES[rule.id](ctx).map((hit) => ({ ruleId: rule.id, origin: "code" as const, severity: rule.severity, ...hit }))
      : [],
  );
}
