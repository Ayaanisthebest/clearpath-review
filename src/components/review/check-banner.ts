import type { CheckStatus } from "@/lib/types";

/** The reasons `run-check.ts` records when the AI was never called. */
export const ONLY_EXACT_CHECKS = "Only the exact checks have run on this version.";
export const AI_NOT_SET_UP = "The AI check is not set up on this server.";

export type CheckBanner = {
  kind: "not_attempted" | "not_configured" | "failed" | "could_not_assess";
  message: string;
  /** Whether running the full check now could change the answer. */
  canRun: boolean;
};

/** What the reviewer is told when the AI did not check this version. Null when it did. */
export function checkBanner(
  run: { status: CheckStatus; statusReason: string | null },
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
  if (statusReason === ONLY_EXACT_CHECKS) {
    return {
      kind: "not_attempted",
      message:
        "The AI check was not run on this version: an offer change re-runs only the exact code checks. Read the whole ad yourself, or run the full check.",
      canRun: true,
    };
  }
  if (statusReason === AI_NOT_SET_UP) {
    return {
      kind: "not_configured",
      message: "The AI check is not set up on this server. Code checks ran, and this ad needs a full human review.",
      canRun: aiAvailable,
    };
  }
  return {
    kind: "failed",
    message: `The AI check was tried and did not run. Code checks ran, and this ad needs a full human review.${why}`,
    canRun: true,
  };
}
