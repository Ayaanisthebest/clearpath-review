/** Pure text helpers for the review screen. Safe on the server and in the browser. */

const CURLY: Record<string, string> = { "\u2018": "'", "\u2019": "'", "\u201C": '"', "\u201D": '"' };

/** Lower case, straight quotes, single spaces. `map[i]` is where character i came from. */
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
    for (const unit of (CURLY[char] ?? char).toLowerCase()) {
      folded += unit;
      map.push(i);
    }
  }
  return { folded, map };
}

/** Where a quote sits in the text, ignoring case, spacing and quote style. Null if it is not there. */
export function locateQuote(text: string, quote: string): [number, number] | null {
  const needle = fold(quote).folded.trim();
  if (!needle) return null;
  const { folded, map } = fold(text);
  const at = folded.indexOf(needle);
  if (at === -1) return null;
  return [map[at], map[at + needle.length - 1] + 1];
}

export function sameQuote(a: string, b: string): boolean {
  return fold(a).folded.trim() === fold(b).folded.trim();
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
