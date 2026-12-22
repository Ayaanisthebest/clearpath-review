"use client";

import { findQuote } from "@/lib/check/text";
import { cn } from "@/lib/cn";
import type { Severity } from "@/lib/types";

export type Highlight = { id: string; quote: string; severity: Severity };

const TONES: Record<Severity, string> = {
  high: "bg-high-soft decoration-high",
  medium: "bg-medium-soft decoration-medium",
  low: "bg-low-soft decoration-low",
};
const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** The ad with each flagged quote marked. Selecting a mark focuses its finding. */
export function HighlightedText({
  text,
  highlights,
  focused,
  onSelect,
}: {
  text: string;
  highlights: Highlight[];
  focused: string | null;
  onSelect: (id: string) => void;
}) {
  const ranges = highlights.flatMap((h) => {
    const range = h.quote ? findQuote(text, h.quote) : null;
    return range ? [{ ...h, start: range[0], end: range[1] }] : [];
  });
  const cuts = [...new Set([0, text.length, ...ranges.flatMap((r) => [r.start, r.end])])].sort((a, b) => a - b);

  return (
    <p className="whitespace-pre-wrap break-words leading-8">
      {cuts.slice(0, -1).map((start, i) => {
        const piece = text.slice(start, cuts[i + 1]);
        const here = ranges
          .filter((r) => r.start <= start && r.end >= cuts[i + 1])
          .sort((a, b) => RANK[a.severity] - RANK[b.severity]);
        if (here.length === 0) return <span key={start}>{piece}</span>;
        // Selecting again moves to the next finding on the same words.
        const next = here[(here.findIndex((r) => r.id === focused) + 1) % here.length];
        return (
          <mark
            key={start}
            role="button"
            tabIndex={0}
            onClick={() => onSelect(next.id)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(next.id);
              }
            }}
            className={cn(
              "cursor-pointer text-ink underline decoration-2 underline-offset-4",
              TONES[here[0].severity],
              here.some((r) => r.id === focused) && "outline-2 outline-accent",
            )}
          >
            {piece}
          </mark>
        );
      })}
    </p>
  );
}
