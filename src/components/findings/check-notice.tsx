import type { AiState } from "@/lib/check/ai-state";
import type { CheckStatus } from "@/lib/types";

/** Says what the check did and did not do. A check is never shown as an approval. */
export function CheckNotice({
  status,
  ai,
  reason,
  findingCount,
  ruleCount,
  hasText,
  editable,
}: {
  /** Null when this version was never checked. */
  status: CheckStatus | null;
  /** Why the AI did not answer, when it did not. Null if that was not recorded. */
  ai: AiState | null;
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
      <Box tone="medium" title={`${withoutAi(ai)} Code checks ran; the rest is for a human reviewer to read.`}>
        {ai === "failed" ? reason : null}
      </Box>
    );
  }
  if (status === "could_not_assess") {
    return (
      <Box tone="medium" title="The AI could not assess this ad. Code checks ran; the rest is for a human reviewer to read.">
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

function withoutAi(ai: AiState | null): string {
  if (ai === "not_attempted") return "The AI check has not been run on this version.";
  if (ai === "not_configured") return "The AI check is not set up on this server.";
  if (ai === "failed") return "The AI check could not run.";
  return "The AI has not checked this version.";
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
      {children ? <p className="mt-1 text-sm text-ink">{children}</p> : null}
    </div>
  );
}
