/** Finding and replacing quoted words in ad text. Safe on the server and in the browser. */

const QUOTES: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201A": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u201E": '"',
};

/** Lower case, straight quotes, single spaces. `map[i]` is where folded character i came from. */
function fold(text: string): { folded: string; map: number[] } {
  let folded = "";
  const map: number[] = [];
  let space = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (/\s/.test(char)) {
      if (space) continue;
      space = true;
      folded += " ";
      map.push(i);
      continue;
    }
    space = false;
    for (const unit of (QUOTES[char] ?? char).toLowerCase()) {
      folded += unit;
      map.push(i);
    }
  }
  return { folded, map };
}

export function foldText(text: string): string {
  return fold(text).folded.trim();
}

/**
 * Where a quote sits in the text, ignoring case, spacing and quote style, as [start, end).
 * A match never cuts a number in half: "5.99%" is not found inside "15.99%", "000" not
 * inside "40,000" and "$40" not at the start of "$40,000". Null if the quote is not there.
 */
export function findQuote(text: string, quote: string): [number, number] | null {
  const needle = foldText(quote);
  if (!needle) return null;
  const { folded, map } = fold(text);
  const startsWithDigit = /^\d/.test(needle);
  const endsWithDigit = /\d$/.test(needle);
  const cutsNumber = (from: number) =>
    (startsWithDigit && /(?:[\d.]|\d,)$/.test(folded.slice(Math.max(0, from - 2), from))) ||
    (endsWithDigit && /^(?:\d|[.,]\d)/.test(folded.slice(from + needle.length, from + needle.length + 2)));
  let at = folded.indexOf(needle);
  while (at !== -1 && cutsNumber(at)) at = folded.indexOf(needle, at + 1);
  if (at === -1) return null;
  return [map[at], map[at + needle.length - 1] + 1];
}

/** True when two quotes are the same words, or one contains the other. */
export function quotesOverlap(a: string, b: string): boolean {
  const x = foldText(a);
  const y = foldText(b);
  if (!x || !y) return x === y;
  return x.includes(y) || y.includes(x);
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
  } else if (/[.!?]$/.test(replacement) && /[.!?]/.test(text[end] ?? "")) {
    replacement = replacement.slice(0, -1);
  }
  return text.slice(0, start) + replacement + text.slice(end);
}
