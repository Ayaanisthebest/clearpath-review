import type { CheckStatus } from "@/lib/types";

/** Says what the check did and did not do. A check is never shown as an approval. */
export function CheckNotice({
  status,
  reason,
  findingCount,
  ruleCount,
  hasText,
  editable,
}: {
  /** Null when this version was never checked. */
  status: CheckStatus | null;
  reason: string | null;
  findingCount: number;
  ruleCount: number;
  /** False for an upload whose words nobody has read, so no rule has looked at anything. */
  hasText: boolean;
  /** Whether the person reading can change the ad now. */
  editable: boolean;
}) {
  if (status === null) {
    return (
      <Box tone="medium" title="This version has not been checked">
        Choose Re-check to check it against the rules.
      </Box>
    );
  }
  if (!hasText) {
    return (
      <Box tone="medium" title="The check could not run: no text was read from this file.">
        {reason ? `${reason} ` : ""}
        {editable
          ? "To check it, choose Edit text, type the ad's words and choose Re-check. You can also submit it as it is, and a reviewer will read the file."
          : "A reviewer will read the file."}
      </Box>
    );
  }
  if (status === "ai_unavailable") {
    return (
      <Box tone="medium" title="The AI check could not run. Code checks ran, and this ad will get a full human review.">
        {reason}
      </Box>
    );
  }
  if (status === "could_not_assess") {
    return (
      <Box tone="medium" title="The AI could not assess this ad. Code checks ran, and this ad will get a full human review.">
        {reason}
      </Box>
    );
  }
  if (findingCount === 0) {
    return (
      <Box tone="neutral" title="No known-rule matches. A reviewer still decides.">
        Checked against {ruleCount} rules.
      </Box>
    );
  }
  return (
    <p className="text-sm text-muted">
      Checked against {ruleCount} rules. {findingCount} {findingCount === 1 ? "needs" : "need"} attention.
    </p>
  );
}

function Box({ tone, title, children }: { tone: "medium" | "neutral"; title: string; children: React.ReactNode }) {
  return (
    <div
      className={
        tone === "medium"
          ? "rounded-lg border border-medium-line bg-medium-soft px-4 py-3"
          : "rounded-lg border border-line bg-surface px-4 py-3"
      }
    >
      <p className="font-medium text-ink">{title}</p>
      <p className="mt-1 text-sm text-ink">{children}</p>
    </div>
  );
}
