"use client";

import { useState } from "react";
import { textDiff } from "@/components/ad/text-diff";
import { cn } from "@/lib/cn";
import { segmentText } from "./text";
import type { DiffPart, FindingView } from "./types";

/** The ad with flagged words highlighted. Text only: ad content is never rendered as HTML. */
export function HighlightedText({
  text,
  findings,
  selectedId,
  onSelect,
}: {
  text: string;
  findings: FindingView[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const live = findings.filter((finding) => finding.status !== "dismissed" && finding.quote);
  return (
    <div className="whitespace-pre-wrap break-words leading-relaxed">
      {segmentText(text, live).map((segment, index) =>
        segment.ids.length === 0 ? (
          <span key={index}>{segment.text}</span>
        ) : (
          <mark
            key={index}
            onClick={() => onSelect(segment.ids[0])}
            className={cn(
              "cursor-pointer rounded-sm border-b-2 text-ink",
              selectedId && segment.ids.includes(selectedId)
                ? "border-accent bg-accent-line"
                : "border-medium bg-medium-soft",
            )}
          >
            {segment.text}
          </mark>
        ),
      )}
    </div>
  );
}

const CONTEXT = 90;

/** Word diff between two versions, with long unchanged stretches folded away. */
export function DiffText({ parts: raw }: { parts: DiffPart[] }) {
  // Rebuild both versions from the parts and compare them again, readably.
  const side = (skip: "added" | "removed") => raw.filter((part) => !part[skip]).map((part) => part.value).join("");
  const parts = textDiff(side("added"), side("removed"));
  return (
    <div className="whitespace-pre-wrap break-words leading-relaxed">
      {parts.map((part, index) => {
        if (part.added) {
          return (
            <ins key={index} className="rounded-sm bg-positive-soft text-positive no-underline">
              {part.value}
            </ins>
          );
        }
        if (part.removed) {
          return (
            <del key={index} className="rounded-sm bg-high-soft text-high">
              {part.value}
            </del>
          );
        }
        return <Unchanged key={index} text={part.value} first={index === 0} last={index === parts.length - 1} />;
      })}
    </div>
  );
}

function Unchanged({ text, first, last }: { text: string; first: boolean; last: boolean }) {
  const [open, setOpen] = useState(false);
  if (open || text.length <= CONTEXT * 3) return <span>{text}</span>;
  // Keep a little context next to each change, cut at word boundaries.
  const head = first ? "" : text.slice(0, text.indexOf(" ", CONTEXT) + 1 || CONTEXT);
  const tail = last ? "" : text.slice(text.lastIndexOf(" ", text.length - CONTEXT));
  return (
    <span>
      {head}
      <button type="button" onClick={() => setOpen(true)} className="rounded bg-subtle px-2 text-sm text-muted underline">
        Show unchanged text
      </button>
      {tail}
    </span>
  );
}
