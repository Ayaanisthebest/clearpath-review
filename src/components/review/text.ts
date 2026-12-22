/** Pure text helpers for the review screen. Safe on the server and in the browser. */
import { findQuote, wordsKey } from "@/lib/check/text";

/** Where a quote sits in the text, matched as the checks match it. Null if it is not there. */
export const locateQuote = findQuote;

export function sameQuote(a: string, b: string): boolean {
  return wordsKey(a) === wordsKey(b);
}

export type Segment = { text: string; ids: string[] };

/** Splits the text so that each piece knows which quotes cover it. */
export function segmentText(text: string, quotes: { id: string; quote: string }[]): Segment[] {
  const ranges = quotes.flatMap(({ id, quote }) => {
    const range = locateQuote(text, quote);
    return range ? [{ id, start: range[0], end: range[1] }] : [];
  });
  const cuts = [...new Set([0, text.length, ...ranges.flatMap((r) => [r.start, r.end])])].sort((a, b) => a - b);
  return cuts.slice(0, -1).map((start, i) => ({
    text: text.slice(start, cuts[i + 1]),
    ids: ranges.filter((r) => r.start <= start && r.end >= cuts[i + 1]).map((r) => r.id),
  }));
}

/**
 * The ad with the suggested fixes of agreed findings applied. A fix replaces its quote,
 * or is added at the end when something was missing. An empty string means "remove the
 * quoted words". `manual` lists the ids of findings that need an edit by hand: no
 * suggested fix (null), or the quoted words are already gone.
 */
export function applyFixes(
  text: string,
  findings: { id: string; quote: string; suggestedFix: string | null }[],
): { text: string; manual: string[] } {
  let result = text;
  const manual: string[] = [];
  const additions = new Set<string>();
  for (const finding of findings) {
    const fix = finding.suggestedFix?.trim();
    if (fix === "" && finding.quote) {
      const range = locateQuote(result, finding.quote);
      if (range) {
        result = (result.slice(0, range[0]) + result.slice(range[1]))
          .replace(/[ \t]{2,}/g, " ")
          .replace(/ +([.,;!?])/g, "$1");
      }
    } else if (!fix) {
      manual.push(finding.id);
    } else if (!finding.quote) {
      additions.add(fix);
    } else {
      const range = locateQuote(result, finding.quote);
      if (range) result = result.slice(0, range[0]) + fix + result.slice(range[1]);
      // Two findings on the same words with the same fix are already handled.
      else if (!result.includes(fix)) manual.push(finding.id);
    }
  }
  if (additions.size > 0) result = `${result.trimEnd()}\n\n${[...additions].join("\n\n")}`;
  return { text: result, manual };
}
