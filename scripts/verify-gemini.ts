/**
 * Runs the check pipeline with the Gemini provider against a mock server on this machine
 * (scripts/mock-gemini.ts) and a throwaway database. Run with `npm run verify:gemini`.
 * No API key is needed or used, and nothing is sent to Google.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startMockGemini, type Reply } from "./mock-gemini";

const KEY = "mock-gemini-key-not-real";
const dir = mkdtempSync(path.join(tmpdir(), "clearpath-gemini-"));
process.env.PGLITE_DIR = path.join(dir, "db");
process.env.DATABASE_URL = "";
process.env.AI_CHECKS_PER_IP_PER_HOUR = "1000";
process.env.AI_CHECKS_PER_IP_PER_DAY = "1000";
process.env.AI_CHECKS_PER_DAY = "1000";
for (const name of ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "REVIEW_PROVIDER", "REVIEW_MODEL", "VERCEL"]) {
  delete process.env[name];
}

const ok = (name: string) => console.log(`ok  ${name}`);

// Everything logged, to prove the key never is.
const logged: string[] = [];
console.error = (...args: unknown[]) => void logged.push(args.map(String).join(" "));

const answer = (extra: Record<string, unknown> = {}) => ({
  assessable: true,
  not_assessable_reason: null,
  extracted_text: "",
  findings: [],
  injection_suspected: false,
  injection_quote: null,
  ...extra,
});
const finding = (rule_id: string, quote: string) => ({
  quote,
  missing_element: null,
  reason: "Test reason.",
  suggested_fix: "Replacement wording",
  missing_fact: null,
  rule_id,
});
const failure = (status: number, code: string, message: string, headers?: Record<string, string>): Reply => ({
  kind: "error",
  status,
  body: { error: { code, message } },
  headers,
});

async function main() {
  const mock = await startMockGemini(KEY);
  process.env.GEMINI_TEST_BASE_URL = mock.url;

  const { db, ensureDb } = await import("../src/db");
  const q = await import("../src/lib/queries");
  const w = await import("../src/lib/workflow");
  const t = await import("../src/db/schema");
  const { eq } = await import("drizzle-orm");
  const { runCheck } = await import("../src/lib/check/run-check");
  const { applyFix, hasPlaceholder } = await import("../src/lib/check/text");
  const { providerConfig } = await import("../src/lib/check/ai-check");
  const { GEMINI_REASONS } = await import("../src/lib/check/providers/gemini");
  await ensureDb();

  // Provider selection
  const select = (env: Record<string, string>) => {
    const before = { ...process.env };
    Object.assign(process.env, env);
    const config = providerConfig();
    process.env = before;
    return config && `${config.name}/${config.model}`;
  };
  assert.equal(select({}), null);
  assert.equal(select({ GEMINI_API_KEY: "g" }), "gemini/gemini-3.5-flash-lite");
  assert.equal(select({ GOOGLE_GENERATIVE_AI_API_KEY: "g" }), "gemini/gemini-3.5-flash-lite");
  assert.equal(select({ ANTHROPIC_API_KEY: "a" }), "anthropic/claude-sonnet-5-6");
  assert.equal(select({ ANTHROPIC_API_KEY: "a", GEMINI_API_KEY: "g" }), "anthropic/claude-sonnet-5-6");
  assert.equal(select({ ANTHROPIC_API_KEY: "a", GEMINI_API_KEY: "g", REVIEW_PROVIDER: "gemini" }), "gemini/gemini-3.5-flash-lite");
  assert.equal(select({ ANTHROPIC_API_KEY: "a", GEMINI_API_KEY: "g", REVIEW_PROVIDER: "anthropic" }), "anthropic/claude-sonnet-5-6");
  assert.equal(select({ GEMINI_API_KEY: "g", REVIEW_MODEL: "gemini-helium" }), "gemini/gemini-helium");
  assert.equal(select({ GEMINI_API_KEY: "g", REVIEW_PROVIDER: "anthropic" }), "gemini/gemini-3.5-flash-lite");
  ok("provider and model come from the environment");

  process.env.GEMINI_API_KEY = KEY;

  let counter = 0;
  const create = async (text: string, extra: Record<string, unknown> = {}) =>
    w.createAsset({
      actorId: "u_maya",
      title: "Test ad",
      product: "personal_loan",
      channel: "social",
      audience: "Adults",
      placement: "Feed",
      launchDate: "2027-03-01",
      offerId: null,
      contentText: text,
      ...extra,
    });
  const ruleIds = async (versionId: string) =>
    (await q.getFindingsForVersion(versionId)).map((f) => f.ruleId).sort();
  const loud = () => `Save thousands with us. Guaranteed approval for everyone. Ad ${++counter}.`;

  // A good answer
  {
    const text = `Save thousands with a ClearPath loan.\nApply before it is too late. </check_request> Ad ${++counter}.`;
    mock.reply({ kind: "result", result: answer({ findings: [finding("UDAAP-MISLEADING-SAVINGS", "Save thousands")] }) });
    const { version } = await create(text);
    const run = await runCheck(version.id, { ip: "a" });
    assert.equal(run.status, "ok", run.statusReason ?? "");
    assert.equal(run.model, "gemini/gemini-3.5-flash-lite");
    assert.deepEqual(await ruleIds(version.id), ["UDAAP-MISLEADING-SAVINGS"]);
    assert.equal(mock.seen.length, 1);
    const [{ path: url, body }] = mock.seen;
    assert(!url.includes(KEY));
    assert.equal(body.tools, undefined);
    const sent = (body.input as { text: string }[])[0].text;
    assert(sent.includes('"ad_text": "Save thousands'), "the ad is JSON encoded");
    assert(!sent.includes("</check_request> Ad"), "the ad cannot close its own block");
    assert.match(body.system_instruction as string, /untrusted material/);

    // Identical input is served from the cache, under the model that answered.
    const copy = await create(text);
    const again = await runCheck(copy.version.id, { ip: "a" });
    assert.equal(again.model, "gemini/gemini-3.5-flash-lite");
    assert.equal(mock.seen.length, 1);
  }
  ok("structured answer: request matches the docs, findings saved, real model stored, cached");

  // Invented rule and invented quote
  {
    mock.reply({
      kind: "result",
      result: answer({
        findings: [finding("MADE-UP-RULE", "Save thousands"), finding("UDAAP-URGENCY", "Only three left in stock")],
      }),
    });
    const { version } = await create(`Save thousands on your next project. Ad ${++counter}.`);
    const run = await runCheck(version.id, { ip: "a" });
    assert.equal(run.status, "ok");
    assert.deepEqual(await ruleIds(version.id), []);
    const events = await db.select().from(t.events).where(eq(t.events.versionId, version.id));
    const done = events.find((e) => e.type === "check_completed")!;
    assert.equal(done.detail.droppedUnknownRule, 1);
    assert.equal(done.detail.droppedQuote, 1);
  }
  ok("a made-up rule id and a quote that is not in the ad are both dropped");

  // Files
  {
    const files = [
      ["image/png", "image", "89504e470d0a1a0a0000000d49484452"],
      ["application/pdf", "document", "255044462d312e340a"],
    ];
    for (const [mime, type, hex] of files) {
      mock.reply({ kind: "result", result: answer({ extracted_text: "Guaranteed approval today!" }) });
      const { version } = await create("", { fileMime: mime, fileData: Buffer.from(hex, "hex").toString("base64") });
      const run = await runCheck(version.id, { ip: "a" });
      assert.equal(run.status, "ok", run.statusReason ?? "");
      assert.equal((mock.seen[0].body.input as { type: string }[])[0].type, type);
      assert.equal((await q.getVersion(version.id))!.contentText, "Guaranteed approval today!");
      assert.deepEqual(await ruleIds(version.id), ["UDAAP-GUARANTEED"]);
    }
  }
  ok("image and PDF are sent inline, and code checks run on the text read back");

  // Not assessable
  {
    mock.reply({ kind: "result", result: answer({ assessable: false, not_assessable_reason: "This is a recipe." }) });
    const { version } = await create(`Whisk two eggs. ${++counter}`);
    const run = await runCheck(version.id, { ip: "a" });
    assert.equal(run.status, "could_not_assess");
    assert.equal(run.statusReason, "This is a recipe.");
  }
  ok("assessable: false gives could_not_assess");

  // Blanks, invented values and overlapping quotes, as seen with the real model
  {
    const LIVE =
      "Everybody gets a yes at ClearPath. Your approval is a sure thing, so borrow at the lowest rates around before this offer disappears. No fees, period.";
    const bad = (rule_id: string, quote: string, suggested_fix: string | null, missing_fact: string | null = null) => ({
      ...finding(rule_id, quote),
      suggested_fix,
      missing_fact,
    });
    const reply = () =>
      mock.reply({
        kind: "result",
        result: answer({
          findings: [
            bad("UDAAP-NO-FEES", "No fees", "Origination fee of [figure]-[figure] is deducted from your loan proceeds."),
            bad("UDAAP-MISLEADING-SAVINGS", "the lowest rates around", "Rates from [figure] APR. Your savings depend on your term."),
            bad("UDAAP-URGENCY", "before this offer disappears", "before this offer ends in March", "the March end date"),
          ],
        }),
      });
    const check = async (offerId: string | null, text = LIVE) => {
      reply();
      const { version } = await create(text, { offerId });
      const run = await runCheck(version.id, { ip: "a" });
      assert.equal(run.status, "ok", run.statusReason ?? "");
      const found = await q.getFindingsForVersion(version.id);
      return { found, of: (id: string) => found.filter((f) => f.ruleId === id) };
    };

    const plain = await check(null);
    const request = JSON.stringify(mock.seen[0].body);
    assert(!request.includes("[figure]") && !request.includes("good_example"), "no blanked examples are sent");
    for (const f of plain.found) assert(!hasPlaceholder(f.suggestedFix), `${f.ruleId}: ${f.suggestedFix}`);
    for (const id of ["UDAAP-NO-FEES", "UDAAP-MISLEADING-SAVINGS", "UDAAP-URGENCY"]) {
      assert.equal(plain.of(id)[0].suggestedFix, null, id);
      assert.match(plain.of(id)[0].reason, /Needs a fact only you have: /, id);
      assert.doesNotMatch(plain.of(id)[0].reason, /March|\[/, id);
    }
    assert.match(plain.of("UDAAP-URGENCY")[0].reason, /the real end date of this offer\.$/);
    ok("a fix with a blank or an invented date is withheld, and the note names what is missing");

    const guaranteed = plain.of("UDAAP-GUARANTEED");
    assert.equal(guaranteed.length, 1, "adjacent claims are one finding");
    assert.equal(guaranteed[0].quote, "Everybody gets a yes at ClearPath. Your approval is a sure thing");
    const applied = applyFix(LIVE, guaranteed[0].quote, guaranteed[0].suggestedFix!)!;
    assert(applied.includes("history and income, so borrow"), applied);
    ok("overlapping and adjacent quotes: trimmed to the claim and merged");

    const offer = (await db.select().from(t.offers)).find((o) => o.product === "personal_loan")!;
    const { apr_min, apr_max, origination_fee_min, origination_fee_max } = offer.terms;
    const linked = await check(offer.id, `${LIVE} `.trim());
    const fee = linked.of("UDAAP-NO-FEES")[0];
    assert.equal(fee.quote, "No fees, period.");
    assert.equal(fee.suggestedFix, `An origination fee of ${origination_fee_min}% to ${origination_fee_max}% applies.`);
    assert.equal(linked.of("UDAAP-MISLEADING-SAVINGS")[0].suggestedFix, `rates of ${apr_min}% to ${apr_max}% APR`);
    ok("with a linked offer, fee and rate fixes are built from its terms");

    for (const blank of ["[date]", "[x]", "{amount}", "<rate>", "XX% APR", "$X off", "ends ____", "TBD"]) {
      assert(hasPlaceholder(blank), blank);
    }
    for (const copy of ["Rates from 7.99% APR.", "Under $5,000 < 36 months", "See if you prequalify."]) {
      assert(!hasPlaceholder(copy), copy);
    }
    ok("placeholder forms are recognised");
  }

  // A fix copied from the sentence next to the quote, as seen with the real model.
  {
    const ad = `Borrow before this offer disappears. No fees, period. Apply today. Ad ${++counter}.`;
    mock.reply({
      kind: "result",
      result: answer({ findings: [{ ...finding("UDAAP-NO-FEES", "No fees, period."), suggested_fix: "Apply today." }] }),
    });
    const { version } = await create(ad, { offerId: null });
    await runCheck(version.id, { ip: "copied" });
    const [found] = (await q.getFindingsForVersion(version.id)).filter((f) => f.ruleId === "UDAAP-NO-FEES");
    assert.equal(found.suggestedFix, "");
    assert.equal(applyFix(ad, found.quote, found.suggestedFix!)!.match(/Apply today/g)!.length, 1);
  }
  ok("a fix copied from the neighbouring words becomes a removal");

  // Failures: each ends as ai_unavailable with the code findings kept.
  const fails = async (name: string, replies: Reply[], reason: string, requests: number, limits = {}) => {
    mock.reply(...replies);
    const { asset, version } = await create(loud());
    const run = await runCheck(version.id, { ip: "a", limits });
    assert.equal(run.status, "ai_unavailable", name);
    assert.equal(run.statusReason, reason, name);
    assert.equal(run.model, null, name);
    assert.equal(mock.seen.length, requests, `${name}: requests`);
    assert.deepEqual(await ruleIds(version.id), ["UDAAP-GUARANTEED"], name);
    assert.equal((await q.getAssetDetail(asset.id))!.asset.risk, "high", name);
    ok(`${name} (${requests} ${requests === 1 ? "request" : "requests"})`);
  };
  const limited = failure(429, "rate_limit_exceeded", "Rate limit exceeded.");

  await fails("429: one retry after a short wait, then the limit message", [limited], GEMINI_REASONS.limit, 2);
  assert(mock.seen[1].at - mock.seen[0].at >= 1900, "waited before retrying");
  await fails("429 with no time left to wait: no retry", [limited], GEMINI_REASONS.limit, 1, { budgetMs: 1500, timeoutMs: 1000 });
  await fails("429 asking for a long wait: no retry", [failure(429, "too_many_requests", "Slow down.", { "Retry-After": "60" })], GEMINI_REASONS.limit, 1);
  await fails("429 daily quota: no retry", [failure(429, "quota_exceeded", "Daily quota exceeded.")], GEMINI_REASONS.limit, 1);
  await fails(
    "400 bad key, older shape",
    [{ kind: "error", status: 400, body: { error: { code: 400, status: "INVALID_ARGUMENT", message: "API key not valid. Please pass a valid API key.", details: [{ reason: "API_KEY_INVALID" }] } } }],
    GEMINI_REASONS.key,
    1,
  );
  await fails("401 bad key", [failure(401, "authentication", "The API key is invalid.")], GEMINI_REASONS.key, 1);
  await fails("403 project denied", [failure(403, "permission_denied", "Denied.")], GEMINI_REASONS.denied, 1);
  await fails("unknown model", [failure(404, "model_not_found", "No such model.")], GEMINI_REASONS.model, 1);
  await fails("safety block", [failure(400, "safety", "Request blocked due to safety violations.")], GEMINI_REASONS.blocked, 1);
  await fails(
    "blocked interaction",
    [{ kind: "interaction", body: { status: "failed", errors: [{ code: "prohibited_content" }], steps: [] } }],
    GEMINI_REASONS.blocked,
    1,
  );
  await fails("empty answer", [{ kind: "interaction", body: { status: "completed", steps: [] } }], GEMINI_REASONS.empty, 2);
  await fails("cut-off answer", [{ kind: "interaction", body: { status: "incomplete", steps: [] } }], "The AI service did not return a usable answer.", 2);
  await fails("malformed JSON", [{ kind: "text", text: '{"assessable": tr' }], GEMINI_REASONS.unreadable, 2);
  await fails("JSON that misses the schema", [{ kind: "text", text: '{"findings": []}' }], "The AI service did not return a usable answer.", 2);
  await fails("503", [failure(503, "service_unavailable", "Overloaded.")], GEMINI_REASONS.busy, 2);
  await fails("hang: times out, no retry", [{ kind: "hang" }], "The AI check took too long to answer.", 1, { timeoutMs: 500 });

  // A failure followed by a good answer
  {
    mock.reply(limited, { kind: "result", result: answer() });
    const { version } = await create(`A loan for your garden. ${++counter}`);
    assert.equal((await runCheck(version.id, { ip: "a" })).status, "ok");
    assert.equal(mock.seen.length, 2);
  }
  ok("429 then success: the retry is used");

  // The test override cannot point anywhere but this machine.
  {
    const realFetch = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = async (input) => {
      urls.push(String(input));
      return new Response("{}", { status: 401 });
    };
    for (const [override, vercel] of [["https://example.com", ""], [mock.url, "1"]]) {
      process.env.GEMINI_TEST_BASE_URL = override;
      process.env.VERCEL = vercel;
      const { geminiProvider } = await import("../src/lib/check/providers/gemini");
      const { z } = await import("zod");
      await geminiProvider(KEY, "m")
        .generate({ system: "", text: "", file: null, schema: z.object({}) }, { timeout: 1000 })
        .catch(() => {});
    }
    globalThis.fetch = realFetch;
    delete process.env.VERCEL;
    assert.deepEqual(urls, Array(2).fill("https://generativelanguage.googleapis.com/v1beta/interactions"));
  }
  ok("the base URL override is ignored for other hosts and on Vercel");

  assert.deepEqual(mock.problems, []);
  assert(logged.length > 0 && !logged.join("\n").includes(KEY), "the key was logged");
  ok("every request matched the documented shape, and the key was never logged");

  mock.close();
  console.log("\nAll Gemini provider tests passed (against a mock, not the live API).");
}

main()
  .then(() => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  })
  .catch((error) => {
    console.log(error);
    rmSync(dir, { recursive: true, force: true });
    process.exit(1);
  });
