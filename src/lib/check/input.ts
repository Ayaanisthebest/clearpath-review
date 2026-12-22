/** Limits on what can be checked (SPEC section 7 step 2). Server only. */
import { inflateSync } from "node:zlib";
import { MAX_FILE_BYTES, MAX_TEXT_CHARS } from "@/lib/labels";

export { MAX_FILE_BYTES, MAX_TEXT_CHARS };

export class InputError extends Error {
  override name = "InputError";
}

/** The type according to the file's first bytes, not what the browser claims. */
function sniff(bytes: Buffer): string | null {
  const start = bytes.subarray(0, 12).toString("latin1");
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (start.startsWith("GIF87a") || start.startsWith("GIF89a")) return "image/gif";
  if (start.startsWith("RIFF") && start.slice(8, 12) === "WEBP") return "image/webp";
  if (start.startsWith("%PDF-")) return "application/pdf";
  return null;
}

/**
 * Number of pages in a PDF, or null if it can't be told. Reads page objects, including
 * the ones packed into compressed object streams.
 */
export function countPdfPages(bytes: Buffer): number | null {
  const raw = bytes.toString("latin1");
  if (/\/Encrypt\b/.test(raw)) return null;
  const parts = [raw];
  const stream = /\/Type\s*\/ObjStm\b[\s\S]*?stream\r?\n/g;
  for (const match of raw.matchAll(stream)) {
    const from = match.index + match[0].length;
    const to = raw.indexOf("endstream", from);
    if (to === -1) return null;
    try {
      parts.push(inflateSync(bytes.subarray(from, to), { maxOutputLength: 16 * 1024 * 1024 }).toString("latin1"));
    } catch {
      return null;
    }
  }
  let pageObjects = 0;
  let declared = 0;
  for (const part of parts) {
    pageObjects += part.match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0;
    for (const match of part.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)) {
      declared = Math.max(declared, Number(match[1] ?? match[2]));
    }
  }
  const pages = Math.max(pageObjects, declared);
  return pages > 0 ? pages : null;
}

export function checkText(text: string): string {
  const clean = text.replace(/\r\n?/g, "\n").trim();
  if (clean.length > MAX_TEXT_CHARS) {
    throw new InputError(`The ad text is too long. The limit is ${MAX_TEXT_CHARS.toLocaleString("en-US")} characters.`);
  }
  return clean;
}

/** An uploaded file as stored on a version, or null when nothing was chosen. */
export async function readUpload(value: FormDataEntryValue | null): Promise<{ mime: string; data: string } | null> {
  if (!value || typeof value === "string" || value.size === 0) return null;
  if (value.size > MAX_FILE_BYTES) throw new InputError("The file is over 4 MB. Upload a smaller one.");
  const bytes = Buffer.from(await value.arrayBuffer());
  const mime = sniff(bytes);
  if (!mime) throw new InputError("Upload a PNG, JPEG, WebP or GIF image, or a single-page PDF.");
  if (mime === "application/pdf") {
    const pages = countPdfPages(bytes);
    if (pages === null) throw new InputError("We couldn't read this PDF's page count. Upload an image of the ad instead.");
    if (pages > 1) throw new InputError(`This PDF has ${pages} pages. Upload a single-page PDF, or an image of the ad.`);
  }
  return { mime, data: bytes.toString("base64") };
}
