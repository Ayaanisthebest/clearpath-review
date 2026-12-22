/** Word-level text differences that a person can read. Pure, so it runs anywhere. */
import { diffArrays } from "diff";

export type TextPart = { value: string; added?: boolean; removed?: boolean };

/** A sentence with more separate changes than this is shown as old, then new. */
const MAX_CHANGES = 3;
/** So is one with a run of changed words longer than this. */
const MAX_RUN = 8;
/** Sentences sharing less than this share of their words are not the same sentence. */
const MIN_ALIKE = 0.4;

// A figure with its currency sign, separators and unit is one token: $40,000, 5.99%, $10k.
const TOKEN = /\s+|[$€£]?\d+(?:[.,]\d+)*(?:%|[kKmM]\b)?|[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*|[\s\S]/gu;

export function tokenize(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

type Sentence = { body: string; space: string };

/** Splits after ".", "!" or "?" followed by a space, and at line breaks. "5.99%" stays whole. */
function sentences(text: string): Sentence[] {
  const pieces = text.match(/[^\n]*?(?:[.!?]+["'”’)\]]*(?=\s)|(?=\n)|$)\s*/g) ?? [];
  return pieces
    .filter((piece) => piece !== "")
    .map((piece) => ({ body: piece.trimEnd(), space: piece.slice(piece.trimEnd().length) }));
}

const words = (text: string) => tokenize(text).filter((token) => !/^\s+$/.test(token));

function alike(a: string, b: string): number {
  const first = words(a);
  const second = words(b);
  const common = diffArrays(first, second).reduce((sum, c) => sum + (c.added || c.removed ? 0 : c.value.length), 0);
  return common / Math.max(first.length, second.length, 1);
}

/** The changes inside one sentence, or null when they would be hard to follow. */
function inline(before: string, after: string): TextPart[] | null {
  type Run = { same: string } | { old: string; new: string };
  const runs: Run[] = [];
  for (const change of diffArrays(tokenize(before), tokenize(after))) {
    const value = change.value.join("");
    const last = runs.at(-1);
    if (change.added || change.removed) {
      const run = last && "old" in last ? last : { old: "", new: "" };
      if (run !== last) runs.push(run);
      if (change.added) run.new += value;
      else run.old += value;
    } else runs.push({ same: value });
  }
  // A space or comma between two changes belongs to them: one change reads better than three.
  for (let i = 1; i < runs.length - 1; i++) {
    const [left, middle, right] = [runs[i - 1], runs[i], runs[i + 1]];
    if ("old" in left && "old" in right && "same" in middle && !/[\p{L}\d]/u.test(middle.same)) {
      runs.splice(i - 1, 3, {
        old: left.old + middle.same + right.old,
        new: left.new + middle.same + right.new,
      });
      i--;
    }
  }
  const changed = runs.filter((run) => "old" in run);
  const long = (text: string) => words(text).length > MAX_RUN;
  if (changed.length > MAX_CHANGES || changed.some((run) => long(run.old) || long(run.new))) return null;
  return runs.flatMap((run): TextPart[] =>
    "same" in run
      ? [{ value: run.same }]
      : [
          ...(run.old ? [{ value: run.old, removed: true }] : []),
          // "7.99%" straight after a struck "5.99%" reads as one figure without a gap.
          ...(run.old && run.new && !/^\s|\s$/.test(run.old) ? [{ value: " ", added: true }] : []),
          ...(run.new ? [{ value: run.new, added: true }] : []),
        ],
  );
}

/**
 * The changes from one text to another. Small edits are marked word by word. A sentence
 * that was largely rewritten is shown whole: the old one removed, then the new one added.
 */
export function textDiff(before: string, after: string): TextPart[] {
  const parts: TextPart[] = [];
  const push = (part: TextPart) => {
    if (part.value) parts.push(part);
  };
  const old = sentences(before);
  const next = sentences(after);
  let removed: Sentence[] = [];
  let added: Sentence[] = [];
  /** Keeps a new sentence off the end of the one before, when that one ended its text. */
  const gap = () => {
    const last = parts.at(-1);
    if (last && !/\s$/.test(last.value)) parts.push({ value: " " });
  };

  /** Writes out a block of sentences that differ, pairing each with its closest rewrite. */
  function flush() {
    let from = 0;
    const plain = (list: Sentence[], kind: "added" | "removed") => {
      for (const sentence of list) {
        gap();
        push({ value: sentence.body, [kind]: true });
        push({ value: sentence.space, [kind]: true });
      }
    };
    for (const sentence of removed) {
      const scores = added.slice(from).map((other) => alike(sentence.body, other.body));
      const best = Math.max(0, ...scores);
      if (best < MIN_ALIKE) {
        plain([sentence], "removed");
        continue;
      }
      const at = from + scores.indexOf(best);
      const match = added[at];
      plain(added.slice(from, at), "added");
      from = at + 1;
      const marked = inline(sentence.body, match.body);
      if (marked) {
        gap();
        marked.forEach(push);
        push({ value: match.space });
      } else {
        plain([sentence], "removed");
        plain([match], "added");
      }
    }
    plain(added.slice(from), "added");
    removed = [];
    added = [];
  }

  // Compared without the space after them, so re-wrapping a line is not a change.
  const changes = diffArrays(old, next, { comparator: (a, b) => a.body === b.body });
  let i = 0;
  let j = 0;
  for (const change of changes) {
    if (change.removed) removed.push(...old.slice(i, (i += change.value.length)));
    else if (change.added) added.push(...next.slice(j, (j += change.value.length)));
    else {
      flush();
      gap();
      for (const sentence of next.slice(j, j + change.value.length)) push({ value: sentence.body + sentence.space });
      i += change.value.length;
      j += change.value.length;
    }
  }
  flush();

  return parts.reduce<TextPart[]>((merged, part) => {
    const last = merged.at(-1);
    if (last && last.added === part.added && last.removed === part.removed) last.value += part.value;
    else merged.push({ ...part });
    return merged;
  }, []);
}
