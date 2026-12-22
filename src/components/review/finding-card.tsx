"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Badge, SeverityBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { isDraftWording } from "@/lib/check/text";
import { cn } from "@/lib/cn";
import { FINDING_ORIGIN_LABELS, FINDING_STATUS_LABELS } from "@/lib/labels";
import { DISMISS_REASONS, type FindingView } from "./types";

const STATUS_TONE = { open: "accent", agreed: "high", dismissed: "neutral", fixed_by_submitter: "positive" } as const;

export type Dismissal = { reason: string; note: string; remember: boolean };

export function FindingCard({
  finding,
  selected = false,
  dismissing = false,
  busy = false,
  onSelect,
  onAgree,
  onStartDismiss,
  onCancelDismiss,
  onDismiss,
  footer,
}: {
  finding: FindingView;
  selected?: boolean;
  dismissing?: boolean;
  busy?: boolean;
  onSelect?: () => void;
  /** Leave the handlers out to show a read-only card. */
  onAgree?: () => void;
  onStartDismiss?: () => void;
  onCancelDismiss?: () => void;
  onDismiss?: (dismissal: Dismissal) => void;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  return (
    <article
      ref={ref}
      onClick={onSelect}
      aria-current={selected || undefined}
      className={cn(
        "scroll-mt-4 scroll-mb-40 rounded-lg border bg-surface px-4 py-4 text-sm",
        selected ? "border-accent ring-2 ring-accent-line" : "border-line",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={finding.severity} />
        {finding.ruleType === "house" ? <Badge tone="accent">House rule</Badge> : null}
        <Badge>{FINDING_ORIGIN_LABELS[finding.origin]}</Badge>
        {onSelect ? <Badge tone={STATUS_TONE[finding.status]}>{FINDING_STATUS_LABELS[finding.status]}</Badge> : null}
      </div>
      <h3 className="mt-2 text-base font-semibold text-ink">{finding.ruleName}</h3>
      {finding.history ? <p className="mt-1 text-medium">{finding.history}</p> : null}
      <dl className="mt-2 space-y-2 break-words">
        {finding.quote ? (
          <Item label="In the ad">
            <q>{finding.quote}</q>
          </Item>
        ) : (
          <Item label="Missing from the ad">{finding.missingElement}</Item>
        )}
        <Item label="Why">{finding.reason}</Item>
        <Item label="Rule">
          {finding.sourceUrl ? (
            <a href={finding.sourceUrl} target="_blank" rel="noreferrer" className="text-accent underline">
              {finding.citation}
            </a>
          ) : (
            finding.citation
          )}
          {finding.statusNote ? <span className="block text-muted">{finding.statusNote}</span> : null}
        </Item>
        {finding.suggestedFix !== null ? (
          <Item label="Suggested fix">
            {finding.suggestedFix || "Remove these words."}
            {isDraftWording(finding) ? (
              <span className="mt-1 block text-xs font-medium text-medium">Draft wording: check the facts</span>
            ) : null}
          </Item>
        ) : null}
        {finding.status === "dismissed" && finding.dismissReason ? (
          <Item label="Dismissed because">{finding.dismissReason}</Item>
        ) : null}
      </dl>
      {finding.guidance.map((line) => (
        <p key={line} className="mt-2 break-words rounded-md bg-subtle px-3 py-2">
          {line}
        </p>
      ))}
      {onAgree && !dismissing ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {finding.status !== "agreed" ? (
            <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onAgree}>
              Agree
            </Button>
          ) : null}
          {finding.status !== "dismissed" ? (
            <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onStartDismiss}>
              Dismiss
            </Button>
          ) : null}
        </div>
      ) : null}
      {dismissing && onDismiss ? (
        <DismissForm finding={finding} busy={busy} onCancel={onCancelDismiss} onDismiss={onDismiss} />
      ) : null}
      {footer}
    </article>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="inline font-medium text-ink">{label}: </dt>
      <dd className="inline text-ink">{children}</dd>
    </div>
  );
}

function DismissForm({
  finding,
  busy,
  onCancel,
  onDismiss,
}: {
  finding: FindingView;
  busy: boolean;
  onCancel?: () => void;
  onDismiss: (dismissal: Dismissal) => void;
}) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [remember, setRemember] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    onDismiss({ reason, note, remember });
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-3 border-t border-line pt-3">
      <Field label="Why are you dismissing it?" htmlFor={`reason-${finding.id}`}>
        <Select
          id={`reason-${finding.id}`}
          autoFocus
          required
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Choose a reason"
          options={DISMISS_REASONS.map((value) => ({ value, label: value }))}
        />
      </Field>
      <Field label="Note" htmlFor={`note-${finding.id}`} optional={!remember}>
        <Textarea
          id={`note-${finding.id}`}
          rows={2}
          maxLength={1000}
          required={remember}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="For example: “Fast funding” is fine when a timeframe is stated"
        />
      </Field>
      {finding.ruleType !== "system" ? (
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          <span>
            Remember this for future reviews
            <span className="block text-muted">
              {finding.checkKind === "code"
                ? "Shows your note on findings this rule raises from now on, to marketing and reviewers. The rule still flags them."
                : "Gives your note to the AI check as guidance on this rule, from the next check."}
            </span>
          </span>
        </label>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? "Saving…" : "Dismiss finding"}
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
