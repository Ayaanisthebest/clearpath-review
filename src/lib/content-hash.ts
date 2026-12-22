import { createHash } from "node:crypto";

/** Collapses whitespace so that re-wrapping a paragraph does not count as a new version. */
export function normaliseText(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

/** sha256 of the normalised ad text plus the uploaded file, if any. */
export function contentHash(text: string, fileData?: string | null): string {
  return createHash("sha256")
    .update(normaliseText(text))
    .update("\0")
    .update(fileData ?? "")
    .digest("hex");
}
