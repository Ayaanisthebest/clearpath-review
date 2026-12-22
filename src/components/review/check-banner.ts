import type { AiRecord } from "@/lib/check/ai-state";
import type { CheckStatus } from "@/lib/types";

export type CheckBanner = {
  kind: "not_attempted" | "not_configured" | "failed" | "could_not_assess" | "unknown";
  message: string;
  /** Whether running the full check now could change the answer. */
  canRun: boolean;
};

/** What the reviewer is told when the AI did not check this version. Null when it did. */
export function checkBanner(
  run: { status: CheckStatus; statusReason: string | null },
  ai: AiRecord | null,
  aiAvailable: boolean,
): CheckBanner | null {
  const { status, statusReason } = run;
  const why = statusReason ? ` (${statusReason})` : "";
  if (status === "ok") return null;
  if (status === "could_not_assess") {
    return {
      kind: "could_not_assess",
      message: `The AI check could not assess this ad. Code checks ran, and this ad needs a full human review.${why}`,
      canRun: false,
    };
  }
  switch (ai?.state) {
    case "not_attempted":
      return {
        kind: "not_attempted",
        message:
          "The AI check was not run on this version: only the exact code checks have run. Read the whole ad yourself, or run the full check.",
        canRun: aiAvailable,
      };
    case "not_configured":
      return {
        kind: "not_configured",
        message: "The AI check is not set up on this server. Code checks ran, and this ad needs a full human review.",
        canRun: aiAvailable,
      };
    case "failed":
      return {
        kind: "failed",
        message: `The AI check was tried and did not run. Code checks ran, and this ad needs a full human review.${why}`,
        canRun: aiAvailable,
      };
    default:
      return {
        kind: "unknown",
        message: `The AI has not checked this version. Code checks ran, and this ad needs a full human review.${why}`,
        canRun: aiAvailable,
      };
  }
}
