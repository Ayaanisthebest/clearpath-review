"use client";

import { Badge, SeverityBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isDraftWording } from "@/lib/check/text";
import { cn } from "@/lib/cn";
import { FINDING_ORIGIN_LABELS } from "@/lib/labels";
import type { FindingCardData } from "./types";

export function FindingCard({
  finding,
  focused,
  applied,
  cantApply,
  onApply,
  onLeave,
}: {
  finding: FindingCardData;
  focused: boolean;
  /** The fix is already in the draft. */
  applied: boolean;
  /** The quoted words are no longer in the draft. */
  cantApply: boolean;
  /** Left out when the ad can't be edited. */
  onApply?: () => void;
  onLeave?: () => void;
}) {
  const fix = finding.suggestedFix;
  const removes = fix === "" && finding.quote !== "";
  // The AI wrote this wording, so its claims still need a person. Exact-check fixes don't.
  const draftWording = isDraftWording(finding);
  return (
    <li
      id={`finding-${finding.id}`}
      tabIndex={-1}
      className={cn("rounded-lg border bg-surface p-4", focused ? "border-accent ring-2 ring-accent-line" : "border-line")}
    >
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={finding.severity} />
        {finding.ruleType === "house" ? <Badge tone="accent">House rule</Badge> : null}
        <Badge tone={finding.origin === "reviewer" ? "accent" : "neutral"}>{FINDING_ORIGIN_LABELS[finding.origin]}</Badge>
        {finding.status === "agreed" ? <Badge tone="high">Reviewer agreed</Badge> : null}
        {finding.status === "dismissed" ? <Badge>Dismissed by the reviewer</Badge> : null}
        {applied ? <Badge tone="medium">Fix applied, not yet re-checked</Badge> : null}
      </div>
      <h3 className="mt-2 font-semibold text-ink">{finding.ruleName}</h3>
      <dl className="mt-2 space-y-2 text-sm">
        {finding.quote ? (
          <Row label="In your ad">
            <q className="break-words">{finding.quote}</q>
          </Row>
        ) : null}
        {finding.missingElement ? <Row label="Missing">{finding.missingElement}</Row> : null}
        <Row label="Why">{finding.reason}</Row>
        <Row label="Rule">
          {finding.sourceUrl ? (
            <a href={finding.sourceUrl} target="_blank" rel="noreferrer" className="text-accent underline">
              {finding.citation}
            </a>
          ) : (
            finding.citation
          )}
          {finding.statusNote ? <span className="mt-1 block text-muted">{finding.statusNote}</span> : null}
        </Row>
        {removes ? <Row label="Suggested fix">Remove these words.</Row> : null}
        {fix ? (
          <Row label="Suggested fix">
            {fix}
            {draftWording ? (
              <span className="mt-1 block text-xs font-medium text-medium">Draft wording: check the facts</span>
            ) : null}
          </Row>
        ) : null}
        {finding.dismissReason ? <Row label="Dismissed because">{finding.dismissReason}</Row> : null}
      </dl>
      {finding.guidance.map((line) => (
        <p key={line} className="mt-2 break-words rounded-md bg-subtle px-3 py-2 text-sm text-ink">
          {line}
        </p>
      ))}
      {onApply || onLeave ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {applied ? (
            <p className="text-sm text-muted">The new wording is in your draft. It is checked when you re-check or submit.</p>
          ) : (
            <>
              {onApply && (fix || removes) ? (
                <Button type="button" size="sm" onClick={onApply}>
                  {removes ? "Remove the words" : "Apply fix"}
                </Button>
              ) : null}
              {finding.leftForReviewer ? (
                <p className="text-sm text-muted">Left for the reviewer.</p>
              ) : onLeave ? (
                <Button type="button" size="sm" variant="secondary" onClick={onLeave}>
                  Leave for reviewer
                </Button>
              ) : null}
            </>
          )}
          {cantApply ? (
            <p className="w-full text-sm text-medium">Your draft no longer has these words. Re-check to update this finding.</p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="inline font-medium text-ink">{label}: </dt>
      <dd className="inline text-ink">{children}</dd>
    </div>
  );
}
