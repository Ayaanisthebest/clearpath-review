/** Finding and replacing quoted words in ad text. Safe on the server and in the browser. */

const QUOTES: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201A": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u201E": '"',
};

// Cyrillic and Greek letters that look like Latin ones.
const LOOKALIKE_FROM = "\u0430\u0432\u0435\u043a\u043c\u043d\u043e\u0440\u0441\u0442\u0443\u0445\u0456\u0458\u0455\u0501\u0261\u0410\u0412\u0415\u041a\u041c\u041d\u041e\u0420\u0421\u0422\u0425\u0406\u0408\u0405\u03bf\u03b1\u03b9\u03bd\u0391\u0392\u0395\u0397\u0399\u039a\u039c\u039d\u039f\u03a1\u03a4\u03a7\u03a5\u0396";
const LOOKALIKE_TO = "abekmhopctyxijsdgABEKMHOPCTXIJSoaivABEHIKMNOPTXYZ";
const LOOKALIKES = new Map([...LOOKALIKE_FROM].map((char, i) => [char, LOOKALIKE_TO[i]]));
const ZERO_WIDTH = /[\u00ad\u034f\u180e\u200b-\u200f\u2060-\u2064\ufeff]/;

/** Text ready for matching. Character i came from [start[i], end[i]) of the original. */
export type Normalised = { text: string; start: number[]; end: number[] };

/**
 * Unicode NFKC, look-alike letters folded to Latin, zero-width characters removed, and any
 * run of spaces made one space. Line breaks are kept unless `flat`.
 */
export function normalise(input: string, { flat = false } = {}): Normalised {
  const out: string[] = [];
  const start: number[] = [];
  const end: number[] = [];
  let at = 0;
  for (const point of input) {
    const from = at;
    at += point.length;
    if (ZERO_WIDTH.test(point)) continue;
    for (const unit of point.normalize("NFKC").split("")) {
      let char = LOOKALIKES.get(unit) ?? unit;
      if (/\s/.test(char)) {
        char = !flat && /[\n\r\u2028\u2029]/.test(char) ? "\n" : " ";
        const last = out[out.length - 1];
        if (last === " " || last === "\n") {
          if (char === "\n" && last === " ") out[out.length - 1] = "\n";
          continue;
        }
      }
      out.push(char);
      start.push(from);
      end.push(at);
    }
  }
  return { text: out.join(""), start, end };
}

/** Replaces matches, keeping the way back to the original text. */
function replaceMapped(input: Normalised, pattern: RegExp, replacement: (match: RegExpMatchArray) => string): Normalised {
  let text = "";
  const start: number[] = [];
  const end: number[] = [];
  let done = 0;
  const copy = (to: number) => {
    text += input.text.slice(done, to);
    for (let i = done; i < to; i++) {
      start.push(input.start[i]);
      end.push(input.end[i]);
    }
    done = to;
  };
  for (const match of input.text.matchAll(pattern)) {
    copy(match.index);
    const next = replacement(match);
    for (let i = 0; i < next.length; i++) {
      start.push(input.start[match.index]);
      end.push(input.end[match.index + match[0].length - 1]);
    }
    text += next;
    done = match.index + match[0].length;
  }
  copy(input.text.length);
  return { text, start, end };
}

const UNITS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const WORD = `(?:${[...TENS, ...UNITS, "hundred", "thousand"].sort((a, b) => b.length - a.length).join("|")})`;
const NUMBER_WORDS = new RegExp(
  String.raw`\b${WORD}(?:[\s-]${WORD})*(?:\s+point(?:\s+(?:${UNITS.slice(0, 10).join("|")}))+)?(?=[\s-]*(?:%|(?:percent|per cent|pct|months?|years?|dollars?|weeks?|days?|payments?|monthly|weekly|a month|a week)\b))`,
  "gi",
);

function wordsToNumber(words: string): string {
  const [whole, decimals] = words.toLowerCase().split(/\s+point\s+/);
  let total = 0;
  let group = 0;
  for (const word of whole.split(/[\s-]+/)) {
    if (word === "hundred") group = (group || 1) * 100;
    else if (word === "thousand") {
      total += (group || 1) * 1000;
      group = 0;
    } else group += TENS.includes(word) ? (TENS.indexOf(word) + 2) * 10 : UNITS.indexOf(word);
  }
  const tail = decimals ? `.${decimals.split(/\s+/).map((d) => UNITS.indexOf(d)).join("")}` : "";
  return `${total + group}${tail}`;
}

/** Words a reader still sees when a claim is spelled out as "g u a r a n t e e d" or "F.D.I.C.". */
const SPELLED_WORDS = "guaranteed guarantees guarantee approval approved approve acceptance everyone insured federally fdic credit checks check loans loan instant apply your you are free pre now is no a".split(" ");
/** Words worth rejoining when split by a hyphen or dot: "guaran-teed". "pre-approved" is left alone. */
const REJOINED = new Set(["guaranteed", "guarantee", "guarantees", "approval", "approved", "insured", "acceptance"]);

/** The letters as known words with spaces between them, or null if they don't spell any. */
function segment(letters: string): string[] | null {
  const lower = letters.toLowerCase();
  const best: (string[] | null)[] = [[]];
  for (let end = 1; end <= lower.length; end++) {
    best[end] = null;
    for (const word of SPELLED_WORDS) {
      const from = end - word.length;
      if (from < 0 || !best[from] || lower.slice(from, end) !== word) continue;
      const words = [...best[from], letters.slice(from, end)];
      if (!best[end] || words.length < best[end]!.length) best[end] = words;
    }
  }
  return best[lower.length];
}

/** Closes up matches that spell known words, keeping each letter's place in the original. */
function closeUp(input: Normalised, pattern: RegExp, words: (letters: string) => string[] | null): Normalised {
  let text = "";
  const start: number[] = [];
  const end: number[] = [];
  let done = 0;
  const push = (char: string, from: number, to: number) => {
    text += char;
    start.push(from);
    end.push(to);
  };
  const copy = (to: number) => {
    for (; done < to; done++) push(input.text[done], input.start[done], input.end[done]);
  };
  for (const match of input.text.matchAll(pattern)) {
    const at = [...match[0].matchAll(/\p{L}/gu)].map((letter) => match.index + letter.index);
    const spelled = words(at.map((i) => input.text[i]).join(""));
    if (!spelled) continue;
    copy(match.index);
    let used = 0;
    spelled.forEach((word, n) => {
      if (n > 0) push(" ", input.end[at[used - 1]], input.start[at[used]]);
      for (let i = 0; i < word.length; i++, used++) push(input.text[at[used]], input.start[at[used]], input.end[at[used]]);
    });
    done = match.index + match[0].length;
  }
  copy(input.text.length);
  return { text, start, end };
}

/** Single letters set apart by spaces or dots. The last dot of "F.D.I.C. insured" goes with them. */
const SPELLED_OUT = /(?<![\p{L}\p{N}])\p{L}(?:[ .\-·*_]{1,2}\p{L}(?![\p{L}\p{N}])){3,}(?:\.(?=[\s-]?\p{Ll}))?/gu;
const BROKEN_WORD = /(?<![\p{L}\p{N}])\p{L}+(?:[-.·*_]\p{L}+)+(?![\p{L}\p{N}])/gu;

function joinSplitWords(input: Normalised): Normalised {
  const spelled = closeUp(input, SPELLED_OUT, segment);
  return closeUp(spelled, BROKEN_WORD, (letters) => (REJOINED.has(letters.toLowerCase()) ? [letters] : null));
}

/** `normalise`, then words split apart are closed up, numbers written in words become digits, and "313 dollars" becomes "$313". */
export function normaliseFigures(input: string, options: { flat?: boolean } = {}): Normalised {
  const numbers = replaceMapped(joinSplitWords(normalise(input, options)), NUMBER_WORDS, (m) => wordsToNumber(m[0]));
  return replaceMapped(numbers, /(?<![\d.,$])(\d[\d,]*(?:\.\d+)?) dollars\b/gi, (m) => `$${m[1]}`);
}

/** Words disguised with invisible characters, look-alike letters or full-width forms. */
export function findDisguised(input: string): { word: string; clean: string }[] {
  const found: { word: string; clean: string }[] = [];
  for (const [word] of input.matchAll(/\S+/g)) {
    const chars = [...word];
    const hidden = /[\p{L}\p{N}][\u00ad\u034f\u180e\u200b-\u200f\u2060-\u2064\ufeff]+(?=[\p{L}\p{N}])/u.test(word);
    const mixed = /[A-Za-z]/.test(word) && chars.some((c) => LOOKALIKES.has(c));
    const wide = /[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/.test(word);
    if (hidden || mixed || wide) found.push({ word, clean: normalise(word).text });
  }
  return found;
}

/** Lower case, straight quotes, single spaces, on top of `normalise`. */
function fold(text: string): { folded: string; start: number[]; end: number[] } {
  const clean = normalise(text, { flat: true });
  let folded = "";
  const start: number[] = [];
  const end: number[] = [];
  for (let i = 0; i < clean.text.length; i++) {
    const char = clean.text[i];
    for (const unit of (QUOTES[char] ?? char).toLowerCase()) {
      folded += unit;
      start.push(clean.start[i]);
      end.push(clean.end[i]);
    }
  }
  return { folded, start, end };
}

export function foldText(text: string): string {
  return fold(text).folded.trim();
}

/**
 * Where a quote sits in the text, ignoring case, spacing, quote style and disguised
 * characters, as [start, end). A match never cuts a number in half: "5.99%" is not found
 * inside "15.99%", "000" not inside "40,000" and "$40" not at the start of "$40,000". Null
 * if the quote is not there.
 */
export function findQuote(text: string, quote: string): [number, number] | null {
  const needle = foldText(quote);
  if (!needle) return null;
  const { folded, start, end } = fold(text);
  const startsWithDigit = /^\d/.test(needle);
  const endsWithDigit = /\d$/.test(needle);
  const cutsNumber = (from: number) =>
    (startsWithDigit && /(?:[\d.]|\d,)$/.test(folded.slice(Math.max(0, from - 2), from))) ||
    (endsWithDigit && /^(?:\d|[.,]\d)/.test(folded.slice(from + needle.length, from + needle.length + 2)));
  let at = folded.indexOf(needle);
  while (at !== -1 && cutsNumber(at)) at = folded.indexOf(needle, at + 1);
  if (at === -1) return null;
  return [start[at], end[at + needle.length - 1]];
}

/** The words and figures alone: punctuation that is not part of a number is dropped. */
export function wordsKey(text: string): string {
  return foldText(text)
    .replace(/(?<!\d)[.,]|[.,](?!\d)/g, " ")
    .replace(/[!?;:"'()[\]\u2013\u2014-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when the quoted words are still in the text, however they are now punctuated. */
export function stillContains(text: string, quote: string): boolean {
  return findQuote(wordsKey(text), wordsKey(quote)) !== null;
}

/** True when two quotes are the same words, or one contains the other. */
export function quotesOverlap(a: string, b: string): boolean {
  const x = foldText(a);
  const y = foldText(b);
  if (!x || !y) return x === y;
  return findQuote(x, y) !== null || findQuote(y, x) !== null;
}

/**
 * The text with one suggested fix applied. With a quote, the fix replaces it (an empty
 * fix removes it). Without one, the fix is added at the end. Null if it can't be applied
 * because the quoted words are no longer there.
 */
export function applyFix(text: string, quote: string, fix: string): string | null {
  if (!quote) {
    if (!fix.trim() || text.includes(fix)) return text;
    return `${text.trimEnd()}\n\n${fix}`;
  }
  const range = findQuote(text, quote);
  if (!range) return null;
  let [start, end] = range;
  let replacement = fix;
  if (!replacement) {
    // Removing words: take the punctuation and spare space that belonged to them.
    while (/[.!?,;:]/.test(text[end] ?? "")) end++;
    while (text[end] === " ") end++;
    while (start > 0 && text[start - 1] === " " && (end >= text.length || text[end] === "\n")) start--;
  } else if (/[.!?]$/.test(replacement) && /[.!?,;:]/.test(text[end] ?? "")) {
    replacement = replacement.slice(0, -1);
  }
  return text.slice(0, start) + replacement + text.slice(end);
}

export const NOT_REDETECTED = "Not re-detected, words still present: reviewer to confirm.";

/** The same words, figure for figure. With no words quoted, the same thing missing. */
export function identicalFinding(
  a: { quote: string; missingElement?: string | null },
  b: { quote: string; missingElement?: string | null },
): boolean {
  if (wordsKey(a.quote) !== wordsKey(b.quote)) return false;
  return a.quote !== "" || (a.missingElement ?? "") === (b.missingElement ?? "");
}

/** A blank left to be filled in: "[figure]", "{date}", "<amount>", "XX%", "$X", "___", "TBD". */
const PLACEHOLDER = /\[[^\]\n]*\]|\{[^}\n]*\}|<\s*[A-Za-z_…][^<>\n]{0,60}>|_{2,}|\$\s?X+\b|\bX(?:\.X+)?\s?%|\b[Xx]{2,}\b|\b(?:TBD|TBA)\b/;

export const hasPlaceholder = (text: string | null) => text !== null && PLACEHOLDER.test(text);

/**
 * True when the fix is wording an AI wrote, which the screen should label
 * "Draft wording: check the facts". Removing words adds no facts, so it is not one.
 */
export const isDraftWording = (finding: { origin: string; suggestedFix: string | null }) =>
  finding.origin === "ai" && !!offeredFix(finding)?.trim();

/** The fix to show. Findings saved before the check refused blanks may still hold one. */
export const offeredFix = (finding: { origin: string; suggestedFix: string | null }) =>
  finding.origin !== "reviewer" && hasPlaceholder(finding.suggestedFix) ? null : finding.suggestedFix;
