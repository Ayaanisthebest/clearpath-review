"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  approveAction,
  approveWithFixAction,
  requestChangesAction,
  type ActionResult,
} from "@/app/review/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { isDraftWording } from "@/lib/check/text";
import { applyFixes } from "./text";
import { SAVED_REPLIES, type FindingView } from "./types";

export function DecisionBar({
  assetId,
  versionId,
  text,
  findings,
  hasFile,
  approveBlocked,
}: {
  assetId: string;
  versionId: string;
  text: string;
  findings: FindingView[];
  hasFile: boolean;
  approveBlocked: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<"fix" | "changes" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fixText, setFixText] = useState("");
  const [fixNote, setFixNote] = useState("");
  // Warnings about one exact text. Editing the text clears them.
  const [warned, setWarned] = useState<{ text: string; warnings: string[] } | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [changeNote, setChangeNote] = useState("");

  const open = findings.filter((finding) => finding.status === "open").length;
  const agreed = findings.filter((finding) => finding.status === "agreed");
  const dismissed = findings.filter((finding) => finding.status === "dismissed").length;
  const manual = applyFixes(text, agreed).manual;
  /** The pre-filled text holds wording an AI wrote. */
  const draftWording = agreed.some((finding) => isDraftWording(finding) && !manual.includes(finding.id));

  function run(action: () => Promise<ActionResult>) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.error) setError(result.error);
      else if (result.warnings) {
        setWarned({ text: fixText, warnings: result.warnings });
        setAcknowledged(false);
      }
      else if (result.nextHref) router.push(result.nextHref);
    });
  }

  function show(next: "fix" | "changes") {
    setError(null);
    if (next === "fix") setFixText(applyFixes(text, agreed).text);
    setDialog(next);
  }

  const problem = error ? (
    <p role="alert" className="text-sm text-high">
      {error}
    </p>
  ) : null;
  const openWarning =
    open > 0 ? (
      <p className="text-sm text-medium">
        {open} {open === 1 ? "finding is" : "findings are"} still open. Agree or dismiss first, or make sure your decision
        covers {open === 1 ? "it" : "them"}.
      </p>
    ) : null;
  const unchanged = fixText.trim() === text.trim();
  const warnings = warned?.text === fixText ? warned.warnings : null;

  return (
    <div className="sticky bottom-0 z-10 -mx-4 border-t border-line-strong bg-surface px-4 py-3 shadow-[0_-4px_12px_rgba(23,32,44,0.08)] sm:-mx-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div className="text-sm">
          <p className="font-medium text-ink">
            {open} open · {agreed.length} agreed · {dismissed} dismissed
          </p>
          <p className="text-muted">
            {agreed.length > 0
              ? "You agreed there is a problem, so approve with a fix or request changes."
              : open > 0
                ? "Agree or dismiss every open finding to enable Approve."
                : (approveBlocked ?? "Nothing left to decide on. You can approve.")}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 sm:gap-2">
          {agreed.length === 0 ? (
            <Button type="button" size="sm" disabled={open > 0 || approveBlocked !== null || pending} onClick={() => run(() => approveAction({ assetId, versionId }))}>
              {pending && !dialog ? "Approving…" : "Approve"}
            </Button>
          ) : null}
          <Button type="button" size="sm" variant={agreed.length > 0 ? "primary" : "secondary"} disabled={pending || hasFile} onClick={() => show("fix")}>
            Approve with this fix
          </Button>
          <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={() => show("changes")}>
            Request changes
          </Button>
        </div>
      </div>
      {hasFile ? (
        <p className="mt-1.5 text-sm text-muted">
          This ad has an image or PDF, which a text fix would leave unchanged. Use Request changes instead.
        </p>
      ) : null}
      {dialog ? null : problem}
      <p className="mt-1.5 hidden text-xs text-muted md:block">
        Keyboard: <kbd>a</kbd> agree · <kbd>d</kbd> dismiss · <kbd>j</kbd> / <kbd>k</kbd> next / previous finding
      </p>

      <Dialog open={dialog === "fix"} onClose={() => setDialog(null)} title="Approve with this fix" wide>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(() => approveWithFixAction({ assetId, versionId, fixText, note: fixNote, acknowledged: warnings !== null && acknowledged }));
          }}
          className="space-y-4"
        >
          <p className="text-sm text-muted">
            The ad is approved as soon as marketing accepts this wording. Agreed suggested fixes are already applied.
          </p>
          {manual.length > 0 ? (
            <div className="rounded-md border border-medium-line bg-medium-soft px-3 py-2 text-sm">
              <p className="font-medium">Edit these by hand:</p>
              <ul className="list-disc pl-5">
                {agreed
                  .filter((finding) => manual.includes(finding.id))
                  .map((finding) => (
                    <li key={finding.id}>
                      {finding.ruleName}: {finding.reason}
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}
          {openWarning}
          {draftWording ? <p className="text-sm font-medium text-medium">Draft wording: check the facts</p> : null}
          <Field label="Fixed ad text" htmlFor="fix-text">
            <Textarea id="fix-text" rows={12} required value={fixText} onChange={(e) => setFixText(e.target.value)} />
          </Field>
          <Field label="Note to marketing" htmlFor="fix-note" optional>
            <Textarea id="fix-note" rows={2} maxLength={2000} value={fixNote} onChange={(e) => setFixNote(e.target.value)} />
          </Field>
          {warnings ? (
            <div className="rounded-md border border-medium-line bg-medium-soft px-3 py-2 text-sm">
              <p className="font-medium">Check these before you send the fix:</p>
              <ul className="list-disc pl-5">
                {warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
              <label className="mt-2 flex items-center gap-2">
                <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
                I have read these and want to send this wording.
              </label>
            </div>
          ) : null}
          {unchanged ? <p className="text-sm text-muted">Change the text to offer a fix.</p> : null}
          {problem}
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || unchanged || (warnings !== null && !acknowledged)}>
              {pending ? "Sending…" : "Send fix"}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={dialog === "changes"} onClose={() => setDialog(null)} title="Request changes">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(() => requestChangesAction({ assetId, versionId, note: changeNote }));
          }}
          className="space-y-4"
        >
          <div className="flex flex-wrap gap-2" aria-label="Saved replies">
            {SAVED_REPLIES.map((reply) => (
              <button
                key={reply}
                type="button"
                className="rounded-full border border-line-strong bg-surface px-3 py-1 text-sm hover:bg-subtle"
                onClick={() =>
                  setChangeNote((current) =>
                    current.includes(reply) ? current : [current.trim(), `${reply}.`].filter(Boolean).join(" "),
                  )
                }
              >
                {reply}
              </button>
            ))}
          </div>
          <Field
            label="Note to marketing"
            htmlFor="change-note"
            optional={agreed.length > 0}
            hint={agreed.length > 0 ? "They also see the findings you agreed with." : "Say what needs to change."}
          >
            <Textarea
              id="change-note"
              rows={4}
              maxLength={2000}
              required={agreed.length === 0}
              value={changeNote}
              onChange={(e) => setChangeNote(e.target.value)}
            />
          </Field>
          {openWarning}
          {problem}
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Sending…" : "Request changes"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
