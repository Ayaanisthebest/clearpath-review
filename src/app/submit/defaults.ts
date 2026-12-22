/** What is stored when the optional fields on "Check an ad" are left blank. */
export const DEFAULT_AUDIENCE = "General audience";
export const DEFAULT_PLACEMENT = "Not specified";
export const UNTITLED = "Untitled ad";

const TITLE_WORDS = 6;
const TITLE_CHARS = 80;

/** A title from the ad's first few words, or "Untitled ad" when there is no text (an image). */
export function deriveTitle(text: string): string {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return UNTITLED;
  const first = words.slice(0, TITLE_WORDS).join(" ");
  const cut = first.length > TITLE_CHARS;
  const title = first.slice(0, TITLE_CHARS).replace(/[\s.,;:!?\-–—]+$/, "");
  if (!title) return UNTITLED;
  return words.length > TITLE_WORDS || cut ? `${title}…` : title;
}
