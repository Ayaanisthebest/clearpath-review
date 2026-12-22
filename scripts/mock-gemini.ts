/**
 * A stand-in for the Gemini Interactions API on this machine, for tests. It rejects a
 * request that differs from what the API docs describe, and answers as the test asks.
 */
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

export type Reply =
  | { kind: "result"; result: unknown }
  /** The model's text, as is. */
  | { kind: "text"; text: string }
  | { kind: "error"; status: number; body: unknown; headers?: Record<string, string> }
  | { kind: "interaction"; body: Record<string, unknown> }
  | { kind: "hang" };

export type Seen = { at: number; path: string; headers: IncomingMessage["headers"]; body: Record<string, unknown> };

/** Image types the API reference lists. */
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/heic", "image/heif", "image/bmp", "image/tiff"];
const TOP_LEVEL = ["model", "store", "system_instruction", "input", "response_format", "generation_config"];
/** The structured-output docs' supported JSON Schema subset. */
const KEYWORDS = [
  "type", "title", "description", "properties", "required", "additionalProperties", "enum", "format",
  "minimum", "maximum", "items", "prefixItems", "minItems", "maxItems", "anyOf", "oneOf",
];
const TYPES = ["string", "number", "integer", "boolean", "object", "array", "null"];

type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function schemaProblems(node: unknown, at: string): string[] {
  if (!isObject(node)) return [`${at} is not a schema`];
  const out = Object.keys(node)
    .filter((key) => !KEYWORDS.includes(key))
    .map((key) => `${at} uses unsupported keyword ${key}`);
  const types = node.type === undefined ? [] : [node.type].flat();
  if (types.some((type) => !TYPES.includes(type as string))) out.push(`${at} has an unsupported type`);
  if (node.type !== undefined && (node.anyOf || node.oneOf)) out.push(`${at}: anyOf beside type is ignored by the API`);
  for (const [name, child] of Object.entries((node.properties as Obj) ?? {})) {
    out.push(...schemaProblems(child, `${at}.${name}`));
  }
  if (node.items !== undefined) out.push(...schemaProblems(node.items, `${at}[]`));
  return out;
}

function requestProblems(request: IncomingMessage, body: Obj, key: string): string[] {
  const out: string[] = [];
  if (request.method !== "POST") out.push("method is not POST");
  if (request.url !== "/v1beta/interactions") out.push(`unexpected path or query string: ${request.url}`);
  if (request.headers["x-goog-api-key"] !== key) out.push("x-goog-api-key header is missing or wrong");
  if (!request.headers["content-type"]?.startsWith("application/json")) out.push("content type is not JSON");
  if (request.headers["api-revision"] === "2026-05-07") out.push("the legacy Api-Revision is rejected");
  if (JSON.stringify(body).includes(key)) out.push("the key is in the body");
  for (const name of Object.keys(body)) if (!TOP_LEVEL.includes(name)) out.push(`unexpected field ${name}`);
  if (typeof body.model !== "string" || !body.model) out.push("model is missing");
  if (body.store !== false) out.push("store is not false");
  if (typeof body.system_instruction !== "string") out.push("system_instruction is not a string");

  const input = Array.isArray(body.input) ? (body.input as Obj[]) : [];
  if (input.length === 0) out.push("input is not a list of content blocks");
  for (const block of input) {
    if (block.type === "text") {
      if (typeof block.text !== "string") out.push("text block without text");
      continue;
    }
    const data = block.data;
    if (typeof data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) out.push("file data is not base64");
    const mimeOk =
      (block.type === "image" && IMAGE_TYPES.includes(block.mime_type as string)) ||
      (block.type === "document" && block.mime_type === "application/pdf");
    if (!mimeOk) out.push(`bad ${String(block.type)} block with ${String(block.mime_type)}`);
    if (Object.keys(block).some((name) => !["type", "data", "mime_type"].includes(name))) out.push("extra field on file block");
  }

  const format = body.response_format as Obj | undefined;
  if (format?.type !== "text" || format?.mime_type !== "application/json") {
    out.push("response_format is not text with application/json");
  }
  out.push(...schemaProblems(format?.schema, "schema"));
  return out;
}

export async function startMockGemini(key: string) {
  const seen: Seen[] = [];
  const problems: string[] = [];
  let queue: Reply[] = [];
  let last: Reply = { kind: "result", result: {} };

  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    let body: Obj = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Obj;
    } catch {
      problems.push("the body is not JSON");
    }
    seen.push({ at: Date.now(), path: request.url ?? "", headers: request.headers, body });

    const send = (status: number, payload: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "Content-Type": "application/json", ...headers });
      response.end(JSON.stringify(payload));
    };
    const wrong = requestProblems(request, body, key);
    if (wrong.length > 0) {
      problems.push(...wrong);
      return send(400, { error: { code: "invalid_request", message: wrong.join("; ") } });
    }

    // Queued replies go in order; the last one then repeats.
    const reply = queue.shift() ?? last;
    last = reply;
    const interaction = (text: string) => ({
      id: "mock",
      object: "interaction",
      model: body.model,
      status: "completed",
      steps: [
        { type: "thought", signature: "mock" },
        { type: "model_output", content: [{ type: "text", text }] },
      ],
    });
    if (reply.kind === "hang") return;
    if (reply.kind === "error") return send(reply.status, reply.body, reply.headers);
    if (reply.kind === "interaction") return send(200, { id: "mock", model: body.model, ...reply.body });
    send(200, interaction(reply.kind === "text" ? reply.text : JSON.stringify(reply.result)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    problems,
    reply(...replies: Reply[]) {
      queue = replies;
      seen.length = 0;
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
