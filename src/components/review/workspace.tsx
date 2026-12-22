"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { agreeFindingAction, dismissFindingAction, type ActionResult } from "@/app/review/actions";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { AddFindingForm } from "./add-finding";
import { DiffText, HighlightedText } from "./ad-text";
import { DecisionBar } from "./decision-bar";
import { FindingCard } from "./finding-card";
import type { FindingView, ReReview, RuleOption } from "./types";

export function ReviewWorkspace({
  assetId,
  versionId,
  text,
  file,
  findings,
  reReview,
  rules,
  passed,
  notFullyChecked,
  reviewable,
  approveBlocked,
}: {
  assetId: string;
  versionId: string;
  text: string;
  file: { mime: string; data: string } | null;
  findings: FindingView[];
  reReview: ReReview | null;
  rules: RuleOption[];
  passed: string[];
  notFullyChecked: string[];
  reviewable: boolean;
  /** Why plain Approve is not available, apart from the findings. */
  approveBlocked: string | null;
}) {
  const [changesOnly, setChangesOnly] = useState(true);
  const grouped = reReview !== null && changesOnly;
  const byId = new Map(findings.map((finding) => [finding.id, finding]));
  const pick = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const groups = grouped
    ? [
        { title: "New", list: pick(reReview.added), empty: "Nothing new was flagged." },
        { title: "Still open", list: pick(reReview.stillOpen), empty: "Nothing is left over from the last review." },
        { title: "Dismissed earlier", list: pick(reReview.dismissedEarlier), empty: "" },
      ]
    : [
        {
          title: "Findings",
          list: findings,
          empty: text
            ? "No known-rule matches. A reviewer still decides."
            : "No rule has checked this ad, because no text was read from it.",
        },
      ];
  const order = groups.flatMap((group) => group.list.map((finding) => finding.id));

  const [chosenId, setChosenId] = useState<string | null>(null);
  const selectedId =
    chosenId && order.includes(chosenId)
      ? chosenId
      : (order.find((id) => byId.get(id)?.status === "open") ?? order[0] ?? null);
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState("");
  const [adding, setAdding] = useState<{ quote: string } | null>(null);
  const textRef = useRef<HTMLDivElement>(null);

  function save(findingId: string, action: () => Promise<ActionResult>) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.error) return setError(result.error);
      setDismissingId(null);
      // Move on to the next finding that still needs a decision.
      const after = [...order.slice(order.indexOf(findingId) + 1), ...order];
      setChosenId(after.find((id) => id !== findingId && byId.get(id)?.status === "open") ?? findingId);
    });
  }

  const agree = (findingId: string) => save(findingId, () => agreeFindingAction({ assetId, versionId, findingId }));

  // Remember the words selected in the ad, so "Add a finding" can start from them.
  useEffect(() => {
    function onSelectionChange() {
      const current = window.getSelection();
      const pane = textRef.current;
      if (!pane || !current || current.rangeCount === 0 || !pane.contains(current.anchorNode)) return;
      const fragment = current.getRangeAt(0).cloneContents();
      fragment.querySelectorAll("del, button").forEach((node) => node.remove());
      setSelection((fragment.textContent ?? "").trim());
    }
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  useEffect(() => {
    if (!reviewable) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if ((event.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return;
      if (document.querySelector("dialog[open]")) return;
      const key = event.key.toLowerCase();
      if (key === "j" || key === "k") {
        if (!selectedId) return;
        const index = order.indexOf(selectedId) + (key === "j" ? 1 : -1);
        setChosenId(order[Math.max(0, Math.min(order.length - 1, index))]);
        setDismissingId(null);
      } else if (key === "a" && selectedId && !busy && byId.get(selectedId)?.status !== "agreed") {
        agree(selectedId);
      } else if (key === "d" && selectedId && byId.get(selectedId)?.status !== "dismissed") {
        setChosenId(selectedId);
        setDismissingId(selectedId);
      } else {
        return;
      }
      event.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function card(finding: FindingView) {
    return (
      <FindingCard
        key={finding.id}
        finding={finding}
        selected={finding.id === selectedId}
        busy={busy}
        dismissing={dismissingId === finding.id}
        onSelect={() => setChosenId(finding.id)}
        {...(reviewable
          ? {
              onAgree: () => agree(finding.id),
              onStartDismiss: () => setDismissingId(finding.id),
              onCancelDismiss: () => setDismissingId(null),
              onDismiss: (dismissal) =>
                save(finding.id, () =>
                  dismissFindingAction({ assetId, versionId, findingId: finding.id, ...dismissal }),
                ),
            }
          : {})}
      />
    );
  }

  return (
    <>
      {reReview ? (
        <label className="flex w-fit items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={changesOnly} onChange={(event) => setChangesOnly(event.target.checked)} />
          Show only what changed
        </label>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="space-y-3 lg:sticky lg:top-4">
          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>
                {!grouped
                  ? "The ad"
                  : reReview.diff.length > 0
                    ? `Changes from version ${reReview.fromVersion} to ${reReview.toVersion}`
                    : `Version ${reReview.toVersion}: no text change`}
              </CardTitle>
              {reviewable ? (
                <Button type="button" size="sm" variant="secondary" onClick={() => setAdding({ quote: selection })}>
                  {selection ? "Add a finding on the selected text" : "Add a finding"}
                </Button>
              ) : null}
            </CardHeader>
            <CardBody className="max-h-[60dvh] overflow-y-auto">
              {file ? (
                <div className="mb-4 space-y-2">
                  {file.mime.startsWith("image/") ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a data URL from the database
                    <img
                      src={`data:${file.mime};base64,${file.data}`}
                      alt="The uploaded ad"
                      className="max-w-full rounded border border-line"
                    />
                  ) : (
                    <a
                      href={`data:${file.mime};base64,${file.data}`}
                      download="ad.pdf"
                      className="text-sm text-accent underline"
                    >
                      Download the uploaded PDF
                    </a>
                  )}
                  <p className="text-sm text-muted">
                    {text ? "Text read from the upload:" : "No text could be read from the upload. Read the file itself."}
                  </p>
                </div>
              ) : null}
              <div ref={textRef}>
                {grouped && reReview.diff.length > 0 ? (
                  <DiffText parts={reReview.diff} />
                ) : (
                  <HighlightedText text={text} findings={findings} selectedId={selectedId} onSelect={setChosenId} />
                )}
              </div>
            </CardBody>
          </Card>
          {reviewable ? <p className="text-sm text-muted">Select words in the ad to add a finding about them.</p> : null}
        </div>

        <div className="space-y-6">
          {error ? (
            <p role="alert" className="rounded-lg border border-high-line bg-high-soft px-4 py-3 text-sm text-high">
              {error}
            </p>
          ) : null}
          {/* With the same version there is nothing the submitter could have fixed. */}
          {grouped && reReview.fromVersion !== reReview.toVersion ? (
            <Group title="Fixed since last review" count={reReview.fixed.length} empty="Nothing was fixed.">
              {reReview.fixed.map((finding) => (
                <FindingCard key={finding.id} finding={{ ...finding, history: null }} />
              ))}
            </Group>
          ) : null}
          {groups.map((group) => {
            const extra = grouped && group.title === "Still open" ? reReview.unconfirmed : [];
            if (group.title === "Dismissed earlier" && group.list.length === 0) return null;
            return (
              <Group
                key={group.title}
                title={group.title}
                count={group.list.length + extra.length}
                empty={group.empty}
              >
                {group.list.map(card)}
                {extra.map((finding) => (
                  <FindingCard
                    key={finding.id}
                    finding={finding}
                    footer={
                      <div className="mt-3 space-y-2 border-t border-line pt-3">
                        <p className="text-medium">
                          {finding.quote
                            ? "Not re-detected, words still present: reviewer to confirm. Add it again if it still applies."
                            : "Not checked again: reviewer to confirm. Add it again if it still applies."}
                        </p>
                        {reviewable ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setAdding({ quote: finding.quote })}
                          >
                            Add it again
                          </Button>
                        ) : null}
                      </div>
                    }
                  />
                ))}
              </Group>
            );
          })}
          {notFullyChecked.length > 0 ? (
            <details className="rounded-lg border border-medium-line bg-medium-soft px-4 py-3 text-sm">
              <summary className="font-medium">Not fully checked ({notFullyChecked.length})</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {notFullyChecked.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </details>
          ) : null}
          {passed.length > 0 ? (
            <details className="rounded-lg border border-line bg-surface px-4 py-3 text-sm">
              <summary className="font-medium">No match found ({passed.length})</summary>
              <p className="mt-2 text-sm text-muted">These rules were checked and nothing matched. A reviewer still decides.</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
                {passed.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      </div>

      {reviewable ? <DecisionBar assetId={assetId} versionId={versionId} text={text} findings={findings} hasFile={file !== null} approveBlocked={approveBlocked} /> : null}

      <Dialog open={adding !== null} onClose={() => setAdding(null)} title="Add a finding" wide>
        <AddFindingForm
          assetId={assetId}
          versionId={versionId}
          initialQuote={adding?.quote ?? ""}
          rules={rules}
          onDone={() => {
            setAdding(null);
            setSelection("");
          }}
        />
      </Dialog>
    </>
  );
}

function Group({ title, count, empty, children }: { title: string; count: number; empty: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold">
        {title} ({count})
      </h2>
      {count === 0 ? <p className="text-sm text-muted">{empty}</p> : children}
    </section>
  );
}
