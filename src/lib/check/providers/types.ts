/**
 * What a provider does, and nothing more: turn a system text, the user content, an
 * optional file and an output schema into parsed JSON. Every safeguard stays in the
 * shared code (ai-check.ts, run-check.ts, verify.ts), so no provider can skip one.
 */
import type { z } from "zod";

export type ProviderName = "anthropic" | "gemini";

export type ProviderRequest = {
  system: string;
  /** The user turn. The ad inside it is already JSON-encoded and marked untrusted. */
  text: string;
  file: { mime: string; data: string } | null;
  schema: z.ZodType;
};

export type AiProvider = {
  name: ProviderName;
  /** The model asked for. */
  model: string;
  /**
   * One attempt, with no retry of its own. `json` is not yet validated; `model` is the one
   * that answered. A failure worth describing is thrown as a ProviderError.
   */
  generate(request: ProviderRequest, options: { timeout: number }): Promise<{ json: unknown; model: string }>;
};

/** "now" retries at once, "wait" after `waitMs` if there is time, "never" gives up. */
export type Retry = "now" | "wait" | "never";

export class ProviderError extends Error {
  override name = "ProviderError";
  constructor(
    /** Shown to the person who asked for the check, so it carries no API detail. */
    readonly reason: string,
    readonly retry: Retry,
    /** For the server log only. */
    detail: string,
    readonly waitMs = 0,
  ) {
    super(detail);
  }
}

export const NO_ANSWER = "The AI service did not return a usable answer.";
export const TOO_SLOW = "The AI check took too long to answer.";
