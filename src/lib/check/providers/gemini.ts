/**
 * Gemini, over REST. Follows the Interactions API docs as read on 22 December 2026:
 * https://ai.google.dev/gemini-api/docs/interactions-overview (and the structured-output,
 * image-understanding, document-processing, api-errors and safety-settings pages).
 * No tools are declared, and `store: false` stops the API keeping the ad.
 */
import { z } from "zod";
import { NO_ANSWER, ProviderError, TOO_SLOW, type AiProvider, type ProviderRequest } from "./types";

export const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
const API_URL = "https://generativelanguage.googleapis.com";

export const GEMINI_REASONS = {
  limit:
    "The free Gemini limit was reached. Try again in a minute. If it keeps happening, today's limit is used up; it resets at midnight Pacific time.",
  key: "The Gemini API key was rejected. Whoever runs this site needs to check GEMINI_API_KEY.",
  denied: "Google refused this Gemini key or its project. Whoever runs this site needs to check it in Google AI Studio.",
  model: "The Gemini model was not found. Whoever runs this site needs to check REVIEW_MODEL.",
  blocked: "Gemini's safety filter blocked this ad, so the AI did not assess it.",
  empty: "Gemini returned an empty answer. Try the check again in a minute.",
  unreadable: "Gemini's answer could not be read. Try the check again.",
  busy: "Gemini is busy or unavailable. Try again in a minute.",
  rejected: "Gemini did not accept the request. If you uploaded a file, try a PNG or JPEG image.",
  unreachable: "Gemini could not be reached. Try again in a minute.",
} as const;

/** Error codes the docs list for content blocked by policy or safety filters. */
const BLOCKED = /^(safety|jailbreak|recitation|language|prohibited_content|spii|blocklist|content_blocked|image_safety)$/;

/** The override exists for the mock server in tests, and only ever points at this machine. */
function baseUrl(): string {
  const override = process.env.GEMINI_TEST_BASE_URL;
  if (override && !process.env.VERCEL && ["127.0.0.1", "localhost"].includes(new URL(override).hostname)) {
    return override.replace(/\/$/, "");
  }
  return API_URL;
}

/**
 * The docs spell a nullable property `"type": ["string", "null"]`; zod writes it as an
 * `anyOf`, so that is rewritten. `$schema` is not in the supported subset.
 */
function geminiSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(geminiSchema);
  if (!node || typeof node !== "object") return node;
  const source = node as Record<string, unknown>;
  const union = source.anyOf as { type?: string }[] | undefined;
  const plain = union?.find((branch) => branch.type !== "null");
  if (union?.length === 2 && typeof plain?.type === "string" && union.some((branch) => branch.type === "null")) {
    return geminiSchema({ ...plain, type: [plain.type, "null"] });
  }
  return Object.fromEntries(
    Object.entries(source)
      .filter(([key]) => key !== "$schema")
      .map(([key, value]) => [key, geminiSchema(value)]),
  );
}

function buildBody(request: ProviderRequest, model: string) {
  const file = request.file && {
    type: request.file.mime === "application/pdf" ? "document" : "image",
    data: request.file.data,
    mime_type: request.file.mime,
  };
  return {
    model,
    store: false,
    system_instruction: request.system,
    input: [...(file ? [file] : []), { type: "text", text: request.text }],
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: geminiSchema(z.toJSONSchema(request.schema)),
    },
    generation_config: { max_output_tokens: 16000 },
  };
}

type ApiError = { code?: unknown; message?: unknown };

type Interaction = {
  model?: string;
  status?: string;
  errors?: ApiError[];
  steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
};

/** What an HTTP error means for the person waiting. */
function httpError(status: number, body: string, retryAfter: string | null): ProviderError {
  let error: ApiError = {};
  try {
    error = (JSON.parse(body) as { error?: ApiError }).error ?? {};
  } catch {
    // not JSON; the status alone decides
  }
  const code = String(error.code ?? "");
  const message = String(error.message ?? "");
  const detail = `HTTP ${status} ${code} ${message}`.slice(0, 300);
  const fail = (reason: string, retry: "now" | "wait" | "never" = "never", waitMs = 0) =>
    new ProviderError(reason, retry, detail, waitMs);

  if (status === 429) {
    // One short wait, and only for a per-minute style limit the server doesn't ask us to sit out.
    const seconds = retryAfter ? Number(retryAfter) : 2;
    const short = code !== "quota_exceeded" && Number.isFinite(seconds) && seconds <= 10;
    return fail(GEMINI_REASONS.limit, short ? "wait" : "never", short ? seconds * 1000 : 0);
  }
  if (BLOCKED.test(code) || message.startsWith("Input blocked:")) return fail(GEMINI_REASONS.blocked);
  // The older error shape answers a bad key with 400 and API_KEY_INVALID, so read the body too.
  if (status === 401 || code === "authentication" || /API_KEY_INVALID|API key (not valid|expired)/i.test(body)) {
    return fail(GEMINI_REASONS.key);
  }
  if (status === 402 || status === 403 || code === "failed_precondition") return fail(GEMINI_REASONS.denied);
  if (status === 404) return fail(GEMINI_REASONS.model);
  if (status === 408 || status >= 500) return fail(GEMINI_REASONS.busy, "wait", 1000);
  return fail(GEMINI_REASONS.rejected);
}

function readInteraction(interaction: Interaction): unknown {
  const blocked = interaction.errors?.find((e) => BLOCKED.test(String(e.code ?? "").split("/").pop()!));
  if (blocked) throw new ProviderError(GEMINI_REASONS.blocked, "never", `blocked: ${String(blocked.code)}`);
  if (interaction.status !== "completed") {
    throw new ProviderError(NO_ANSWER, "now", `status ${interaction.status}`);
  }
  const text = (interaction.steps ?? [])
    .filter((step) => step.type === "model_output")
    .flatMap((step) => step.content ?? [])
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("");
  if (!text.trim()) throw new ProviderError(GEMINI_REASONS.empty, "now", "no text in the response");
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError(GEMINI_REASONS.unreadable, "now", "the response text is not JSON");
  }
}

export function geminiProvider(apiKey: string, model: string): AiProvider {
  return {
    name: "gemini",
    model,
    async generate(request, { timeout }) {
      let status: number;
      let body: string;
      let retryAfter: string | null;
      try {
        const response = await fetch(`${baseUrl()}/v1beta/interactions`, {
          method: "POST",
          // The key goes in a header, never in the URL, and is not carried to a redirect.
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify(buildBody(request, model)),
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(timeout),
        });
        status = response.status;
        retryAfter = response.headers.get("retry-after");
        body = await response.text();
      } catch (error) {
        const { name, message } = error as Error;
        if (name === "TimeoutError" || name === "AbortError") throw new ProviderError(TOO_SLOW, "never", "timed out");
        // A malformed header value is quoted in the error, so strip the key from it.
        throw new ProviderError(GEMINI_REASONS.unreachable, "wait", message.replaceAll(apiKey, "[key]"), 1000);
      }
      if (status < 200 || status >= 300) {
        const failure = httpError(status, body, retryAfter);
        failure.message = failure.message.replaceAll(apiKey, "[key]");
        throw failure;
      }
      let interaction: Interaction;
      try {
        interaction = JSON.parse(body) as Interaction;
      } catch {
        throw new ProviderError(GEMINI_REASONS.unreadable, "now", "the response body is not JSON");
      }
      return { json: readInteraction(interaction ?? {}), model: interaction?.model || model };
    },
  };
}
