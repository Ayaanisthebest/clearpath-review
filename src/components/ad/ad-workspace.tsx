"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { acceptFixAction, changeProductAction, leaveFindingAction, saveAction, type ActionResult } from "@/app/ads/[id]/actions";
import { CheckNotice } from "@/components/findings/check-notice";
import { FindingCard } from "@/components/findings/finding-card";
import { PassedChecks, type PassedRule } from "@/components/findings/passed-checks";
import type { AiState } from "@/lib/check/ai-state";
import type { FindingCardData } from "@/components/findings/types";
import { StatusBanner } from "@/components/layout/status-banner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { applyFix } from "@/lib/check/text";
import { getNextStep, getPrimaryAction, MAX_FILE_BYTES, MAX_TEXT_CHARS, overLimitMessage, PRODUCT_LABELS } from "@/lib/labels";
import type { AssetState, CheckStatus, Role, Product } from "@/lib/types";
import { CheckProgress } from "./check-progress";
import { DiffView } from "./diff-view";
import { HighlightedText } from "./highlighted-text";

export type WorkspaceProps = {
  assetId: string;
  state: AssetState;
  role: Role;
  /** The text of the current version. */
  text: string;
  /** The uploaded image or PDF as a data URL. */
  file: { mime: string; url: string } | null;
  findings: FindingCardData[];
  passed: PassedRule[];
  /** The product the words advertise, when the ad is filed under another. */
  productSwitch: Product | null;
  notFullyChecked: PassedRule[];
  check: { status: CheckStatus; ai: AiState | null; reason: string | null; ruleCount: number } | null;
  /** How many rules a new check would run. */
  ruleCount: number;
  fixedCount: number;
  /** True while the current version is the one the reviewer last decided on. */
  sentBackAsIs: boolean;
  /** The reviewer's offered fix, while the state is fix_offered. */
  offer: { fixText: string; note: string | null; reviewer: string; editedSince: boolean } | null;
  /** The note that came with "Request changes". */
  changesNote: { note: string; reviewer: string } | null;
  /** The approval record, shown while approved. */
  approval: ReactNode;
  /** "Approval expires in n days", when that is close. */
  expiryNotice: string | null;
  /** Changes whenever "Edit details" saves something. */
  detailsKey: string;
};

export function AdWorkspace(props: WorkspaceProps) {
  const { assetId, state, role, text, file, findings, offer } = props;
  const [draft, setDraft] = useState(text);
  const [editing, setEditing] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [applied, setApplied] = useState<string[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  const [newFile, setNewFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [warnEdit, setWarnEdit] = useState(false);
  // An error belongs to the details it happened under: changing them in "Edit details" clears it.
  const [failure, setFailure] = useState<{ message: string; detailsKey: string } | null>(null);
  const error = failure?.detailsKey === props.detailsKey ? failure.message : null;
  const [busy, setBusy] = useState<"check" | "other" | null>(null);
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  const editorCard = useRef<HTMLDivElement>(null);
  const [showMe, setShowMe] = useState(false);
  // "Edit this ad" and "Edit it myself" sit far above the editor on a phone, so go to it.
  useEffect(() => {
    if (showMe) editorCard.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [showMe]);

  // Draft and changes requested are editable at once; the others ask first.
  const editable = state === "draft" || state === "changes_requested" || ((state === "fix_offered" || state === "approved") && editing);
  const dirty = draft !== text || removeFile || newFile;
  const unresolved = findings.filter((f) => f.status === "open" || f.status === "agreed");
  const dismissed = findings.filter((f) => f.status === "dismissed");
  const showEditor = editable && editing;
  // Findings stay listed until a new check, so say which ones the draft has already dealt with.
  const appliedCount = unresolved.filter((f) => applied.includes(f.id)).length;
  const openCount = unresolved.length - appliedCount;
  const appliedText = `${appliedCount} ${appliedCount === 1 ? "fix" : "fixes"} applied to your draft, not yet re-checked.`;

  function run(kind: "check" | "other", action: () => Promise<ActionResult>) {
    setFailure(null);
    setBusy(kind);
    startTransition(async () => {
      const result = await action();
      setFailure(result.error ? { message: result.error, detailsKey: props.detailsKey } : null);
      setBusy(null);
    });
  }

  function save(intent: "check" | "submit") {
    // The editor already says how far over the limit the text is.
    if (draft.length > MAX_TEXT_CHARS) return;
    const data = new FormData();
    data.set("text", draft);
    data.set("intent", intent);
    const upload = fileInput.current?.files?.[0];
    if (upload) data.set("file", upload);
    else if (removeFile) data.set("removeFile", "1");
    run("check", () => saveAction(assetId, data));
  }

  function select(id: string) {
    setFocused(id);
    const card = document.getElementById(`finding-${id}`);
    card?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    card?.focus({ preventScroll: true });
  }

  function apply(finding: FindingCardData) {
    const next = applyFix(draft, finding.quote, finding.suggestedFix ?? "");
    setFocused(finding.id);
    if (next === null) return setFailed(finding.id);
    setFailed(null);
    setDraft(next);
    setApplied((ids) => [...ids, finding.id]);
    setEditing(true);
  }

  // While editing an approved ad or one with a fix waiting, the next step is to send the edit.
  const sendingOwn = editing && (state === "approved" || state === "fix_offered");
  const primaryLabel = getPrimaryAction(state, role);
  const primary = sendingOwn ? (
    <Button type="button" disabled={pending || (state === "approved" && !dirty)} onClick={() => save(state === "approved" ? "check" : "submit")}>
      {state === "approved" ? "Save and send for re-review" : "Submit my edit to Compliance"}
    </Button>
  ) : state === "draft" || state === "changes_requested" ? (
      <Button type="button" disabled={pending} onClick={() => save("submit")}>
        {primaryLabel}
      </Button>
    ) : state === "fix_offered" ? (
      <Button type="button" disabled={pending} onClick={() => run("other", () => acceptFixAction(assetId))}>
        {primaryLabel}
      </Button>
    ) : null;

  const warning =
    (state === "draft" || state === "changes_requested") && openCount > 0
      ? ` ${openCount} ${openCount === 1 ? "finding is" : "findings are"} still open. You can submit anyway, and the reviewer will see ${openCount === 1 ? "it" : "them"}.`
      : "";

  const nextStep =
    state === "draft" && props.check
      ? "Fix what you can, then submit to Compliance."
      : state === "changes_requested" && props.sentBackAsIs && !dirty
        ? "Change the ad to deal with the reviewer's note, then resubmit. An unchanged ad can't be sent back."
        : getNextStep(state, role);
  const asIs = state === "changes_requested" && props.sentBackAsIs && !dirty;

  return (
    <div className="space-y-5">
      <StatusBanner
        state={state}
        role={role}
        detail={
          sendingOwn
            ? state === "approved"
              ? `You are editing an approved ad. Change the text, then save. Saving withdraws the approval.${props.expiryNotice ? ` ${props.expiryNotice}.` : ""}`
              : "You are writing your own version. Submit it to Compliance, or accept the reviewer's wording below."
            : appliedCount > 0 && (state === "draft" || state === "changes_requested")
            ? `${appliedText} ${primaryLabel} checks your draft again first.${warning}`
            : !text.trim() && state === "draft" && !dirty
            ? "No checks ran, because no text was read from your file. Type the ad's words and re-check, or submit it for a full human review."
            : dirty
            ? `${nextStep} Your edits are saved and checked when you submit.`
            : props.expiryNotice
              ? `${nextStep} ${props.expiryNotice}.`
              : `${nextStep}${asIs ? "" : warning}`
        }
      >
        {primary}
      </StatusBanner>

      {error ? (
        <p role="alert" className="rounded-lg border border-high-line bg-high-soft px-4 py-3 text-sm text-high">
          {error}
        </p>
      ) : null}
      {busy === "check" ? <CheckProgress ruleCount={props.ruleCount} hasFile={newFile || (Boolean(file) && !removeFile)} /> : null}

      {props.approval ? (
        <>
          {props.approval}
          {!editing ? (
            <Button type="button" variant="secondary" onClick={() => setWarnEdit(true)}>
              Edit this ad
            </Button>
          ) : null}
          <Dialog open={warnEdit} onClose={() => setWarnEdit(false)} title="Edit an approved ad?">
            <p className="text-sm text-muted">
              The approval covers this exact text. If you save a change, the approval is withdrawn and the ad goes back to
              Compliance for re-review.
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-3">
              <Button type="button" variant="secondary" onClick={() => setWarnEdit(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setWarnEdit(false);
                  setEditing(true);
                  setShowMe(true);
                }}
              >
                Edit this ad
              </Button>
            </div>
          </Dialog>
        </>
      ) : null}

      {props.changesNote ? (
        <div className="rounded-lg border border-accent-line bg-surface px-5 py-4">
          <p className="font-medium text-ink">{props.changesNote.reviewer} asked for changes</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{props.changesNote.note}</p>
        </div>
      ) : null}

      {offer ? (
        <Card>
          <CardHeader>
            <CardTitle>{offer.reviewer}&apos;s proposed wording</CardTitle>
          </CardHeader>
          <CardBody className="space-y-4">
            {offer.note ? <p className="whitespace-pre-wrap text-sm text-ink">Note: {offer.note}</p> : null}
            <DiffView before={text} after={offer.fixText} />
            <p className="text-sm text-muted">Green words are added. Red, struck-through words are removed.</p>
            {offer.editedSince ? (
              <p className="text-sm text-medium">
                You have saved your own edit. Accepting replaces it with the reviewer&apos;s wording.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-3">
              <Button type="button" disabled={pending} onClick={() => run("other", () => acceptFixAction(assetId))}>
                Accept fix and approve
              </Button>
              {!editing ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setEditing(true);
                    setShowMe(true);
                  }}
                >
                  Edit it myself instead
                </Button>
              ) : null}
            </div>
          </CardBody>
        </Card>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
        <div ref={editorCard} className="min-w-0 scroll-mt-4 space-y-4">
          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle>{showEditor ? "Edit the ad" : "Your ad"}</CardTitle>
              {editable ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(!editing)}>
                  {showEditor ? "Show highlights" : "Edit text"}
                </Button>
              ) : null}
            </CardHeader>
            <CardBody>
              {showEditor ? (
                <>
                  <Textarea aria-label="Ad text" rows={14} value={draft} onChange={(e) => setDraft(e.target.value)} />
                  {draft.length > MAX_TEXT_CHARS ? (
                    <p role="alert" className="mt-2 text-sm text-high">
                      {overLimitMessage(draft.length)}
                    </p>
                  ) : null}
                </>
              ) : draft ? (
                <HighlightedText text={draft} highlights={unresolved} focused={focused} onSelect={select} />
              ) : (
                <p className="text-muted">
                  No text was read from the file.{editable ? " Choose Edit text to type the ad's words." : ""}
                </p>
              )}
            </CardBody>
          </Card>

          {file ? (
            <Card>
              <CardHeader>
                <CardTitle>Uploaded {file.mime === "application/pdf" ? "PDF" : "image"}</CardTitle>
              </CardHeader>
              <CardBody className="space-y-3">
                {file.mime === "application/pdf" ? (
                  <a href={file.url} download="ad.pdf" className="text-accent underline">
                    Download the PDF
                  </a>
                ) : (
                  // A data URL from the database: there is nothing for next/image to optimise.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={file.url} alt="The uploaded ad" className="max-w-full rounded border border-line" />
                )}
                {text ? <p className="text-sm text-muted">The text shown above was read from this file or typed with it.</p> : null}
              </CardBody>
            </Card>
          ) : null}

          {editable ? (
            <Card>
              <CardBody className="space-y-3">
                <label className="block text-sm font-medium text-ink">
                  {file ? "Replace the file" : "Add an image or single-page PDF"}
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
                    onChange={(e) => {
                      // A larger file would be refused by the server before the app could say why.
                      const tooBig = (e.target.files?.[0]?.size ?? 0) > MAX_FILE_BYTES;
                      if (tooBig) e.target.value = "";
                      setFileError(tooBig ? "That file is over 4 MB. Choose a smaller one." : null);
                      setNewFile(Boolean(e.target.files?.length));
                    }}
                    className="mt-1.5 block w-full text-sm"
                  />
                </label>
                {fileError ? (
                  <p role="alert" className="text-sm text-high">
                    {fileError}
                  </p>
                ) : null}
                {file ? (
                  <>
                    <label className="flex items-center gap-2 text-sm text-ink">
                      <input type="checkbox" checked={removeFile} onChange={(e) => setRemoveFile(e.target.checked)} />
                      Remove the file and keep only the text
                    </label>
                    <p className="text-sm text-muted">
                      Editing the text does not change the artwork. If the artwork has the problem, replace or remove it.
                    </p>
                  </>
                ) : null}
                <div className="flex flex-wrap gap-3">
                  <Button type="button" variant="secondary" disabled={pending} onClick={() => save("check")}>
                    {state === "approved" ? "Save and send for re-review" : "Re-check"}
                  </Button>
                  {state === "fix_offered" ? (
                    <Button type="button" disabled={pending} onClick={() => save("submit")}>
                      Submit my edit to Compliance
                    </Button>
                  ) : null}
                  {dirty ? (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={pending}
                      onClick={() => {
                        setDraft(text);
                        setApplied([]);
                        setRemoveFile(false);
                        setNewFile(false);
                        if (fileInput.current) fileInput.current.value = "";
                      }}
                    >
                      Undo my edits
                    </Button>
                  ) : null}
                </div>
              </CardBody>
            </Card>
          ) : null}
        </div>

        <div className="min-w-0 space-y-4">
          <h2 className="text-lg font-semibold text-ink">Findings ({unresolved.length})</h2>
          {appliedCount > 0 ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-medium-line bg-medium-soft px-4 py-3"
            >
              <p className="text-sm text-ink">{appliedText} The list below is from before your changes.</p>
              <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={() => save("check")}>
                {state === "approved" ? "Save and send for re-review" : "Re-check"}
              </Button>
            </div>
          ) : null}
          {state !== "approved" || props.check ? (
            <CheckNotice
              status={props.check?.status ?? null}
              ai={props.check?.ai ?? null}
              reason={props.check?.reason ?? null}
              findingCount={unresolved.length}
              ruleCount={props.check?.ruleCount ?? 0}
              hasText={text.trim() !== ""}
              editable={editable}
            />
          ) : (
            <p className="text-sm text-muted">This version is the reviewer&apos;s wording, approved as it stands.</p>
          )}
          {props.fixedCount > 0 ? (
            <p className="text-sm font-medium text-positive">
              This version fixed {props.fixedCount} {props.fixedCount === 1 ? "finding" : "findings"}.
            </p>
          ) : null}
          {props.productSwitch && (state === "draft" || state === "changes_requested") ? (
            <Button
              type="button"
              disabled={pending || dirty}
              onClick={() => run("check", () => changeProductAction(assetId, props.productSwitch!))}
            >
              Change to {PRODUCT_LABELS[props.productSwitch].toLowerCase()} and check again
            </Button>
          ) : null}
          <ul className="space-y-3">
            {unresolved.map((finding) => (
              <FindingCard
                key={finding.id}
                finding={finding}
                focused={focused === finding.id}
                applied={applied.includes(finding.id)}
                cantApply={failed === finding.id}
                // In fix_offered the cards only take fixes once the submitter chooses to edit.
                onApply={editable ? () => apply(finding) : undefined}
                onLeave={editable ? () => run("other", () => leaveFindingAction(assetId, finding.id)) : undefined}
              />
            ))}
          </ul>
          {dismissed.length > 0 ? (
            <details className="rounded-lg border border-line bg-surface px-4 py-3">
              <summary className="font-medium text-ink">Dismissed by the reviewer ({dismissed.length})</summary>
              <ul className="mt-3 space-y-3">
                {dismissed.map((finding) => (
                  <FindingCard key={finding.id} finding={finding} focused={false} applied={false} cantApply={false} />
                ))}
              </ul>
            </details>
          ) : null}
          <PassedChecks rules={props.passed} notFullyChecked={props.notFullyChecked} />
        </div>
      </div>
    </div>
  );
}
