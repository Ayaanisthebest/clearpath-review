/** Claude. Request shapes follow the Claude API docs for structured outputs, vision and PDF support. */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ProviderError, TOO_SLOW, type AiProvider, type ProviderRequest } from "./types";

export const ANTHROPIC_DEFAULT_MODEL = "claude-sonnet-5-6";

export type AiResponse = {
  model: string;
  stop_reason: string | null;
  content: { type: string; text?: string }[];
};

/** The one SDK call the provider needs, so tests can pass a fake. */
export type AiClient = {
  create(params: Record<string, unknown>, options: { timeout: number }): Promise<AiResponse>;
};

export function anthropicClient(apiKey: string): AiClient {
  // Retries are handled in callAi, so that there is exactly one.
  const sdk = new Anthropic({ apiKey, maxRetries: 0 });
  return {
    async create(params, options) {
      const body = params as unknown as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
      const response = params.fallbacks
        ? await sdk.beta.messages.create(body, options)
        : await sdk.messages.create(body as unknown as Anthropic.Messages.MessageCreateParamsNonStreaming, options);
      return response as unknown as AiResponse;
    },
  };
}

function buildParams(request: ProviderRequest, model: string): Record<string, unknown> {
  const content: Record<string, unknown>[] = [];
  if (request.file) {
    content.push({
      type: request.file.mime === "application/pdf" ? "document" : "image",
      source: { type: "base64", media_type: request.file.mime, data: request.file.data },
    });
  }
  content.push({ type: "text", text: request.text });

  // Older models reject the effort setting.
  const takesEffort = !/haiku-4|sonnet-4-5/.test(model);
  return {
    model,
    max_tokens: 16000,
    system: request.system,
    messages: [{ role: "user", content }],
    output_config: { format: zodOutputFormat(request.schema), ...(takesEffort ? { effort: "medium" } : {}) },
    // A refused request is retried on another model by the API itself.
    ...(model === ANTHROPIC_DEFAULT_MODEL
      ? { fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] }
      : {}),
  };
}

export function anthropicProvider(client: AiClient, model: string): AiProvider {
  let withoutFallback = false;
  return {
    name: "anthropic",
    model,
    async generate(request, options) {
      const params = buildParams(request, model);
      if (withoutFallback) {
        delete params.fallbacks;
        delete params.betas;
      }
      let response: AiResponse;
      try {
        response = await client.create(params, options);
      } catch (error) {
        // A timeout is not retried: the person is waiting.
        if (error instanceof Anthropic.APIConnectionTimeoutError) {
          throw new ProviderError(TOO_SLOW, "never", error.message);
        }
        // If the request itself was rejected, the retry drops the optional fallback beta.
        if (error instanceof Anthropic.BadRequestError) withoutFallback = true;
        throw error;
      }
      // Anything but a completed turn (refusal, max_tokens, schema_enforcement_failed) may not match the schema.
      if (response.stop_reason !== "end_turn") throw new Error(`stop_reason ${response.stop_reason}`);
      const text = response.content.findLast((block) => block.type === "text")?.text;
      return { json: JSON.parse(text ?? ""), model: response.model };
    },
  };
}
