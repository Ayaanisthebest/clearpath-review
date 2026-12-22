import { diffWords } from "diff";

/** Word-by-word changes from one text to another. */
export function DiffView({ before, after }: { before: string; after: string }) {
  return (
    <p className="whitespace-pre-wrap break-words leading-8">
      {diffWords(before, after).map((part, i) =>
        part.added ? (
          <ins key={i} className="bg-positive-soft text-positive underline">
            {part.value}
          </ins>
        ) : part.removed ? (
          <del key={i} className="bg-high-soft text-high">
            {part.value}
          </del>
        ) : (
          <span key={i}>{part.value}</span>
        ),
      )}
    </p>
  );
}
