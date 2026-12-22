/**
 * Scores the checker on the labelled ads in eval/cases.json. Each ad goes through the real
 * check pipeline on a throwaway database. Run with `npm run eval` (code rules only), or
 * with GEMINI_API_KEY or ANTHROPIC_API_KEY set to include the AI check (REVIEW_PROVIDER
 * picks when both are). Writes eval/latest.json.
 *
 * With Gemini, requests are spaced to stay inside the free tier: 5 a minute unless
 * GEMINI_EVAL_RPM says otherwise. Google shows a project's real limits only in AI Studio.
 *
 * In code-only mode only the code rules are scored; expected AI findings are counted and
 * left out, not treated as misses.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AssetSource, Channel, Product } from "../src/lib/types";

type Case = {
  id: string;
  product: Product;
  channel: Channel;
  source: AssetSource;
  linkOffer: boolean;
  text: string;
  expected: string[];
};

const dir = mkdtempSync(path.join(tmpdir(), "clearpath-eval-"));
process.env.PGLITE_DIR = path.join(dir, "db");
process.env.DATABASE_URL = ""; // never touch a real database
process.env.AI_CHECKS_PER_IP_PER_HOUR = "1000";
process.env.AI_CHECKS_PER_IP_PER_DAY = "1000";
process.env.AI_CHECKS_PER_DAY = "1000";
const geminiRpm = Number(process.env.GEMINI_EVAL_RPM) || 5;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Tally = { tp: number; fp: number; fn: number };
const ratio = (top: number, bottom: number) => (bottom === 0 ? null : top / bottom);
const score = ({ tp, fp, fn }: Tally) => ({ tp, fp, fn, recall: ratio(tp, tp + fn), precision: ratio(tp, tp + fp) });
const percent = (value: number | null) => (value === null ? "–" : `${Math.round(value * 100)}%`);

async function main() {
  const { db, ensureDb } = await import("../src/db");
  const t = await import("../src/db/schema");
  const q = await import("../src/lib/queries");
  const w = await import("../src/lib/workflow");
  const { runCheck } = await import("../src/lib/check/run-check");
  const { isCodeRule } = await import("../src/lib/check/code-rules");
  const { ruleApplies } = await import("../src/lib/rules/select-rules");
  const { providerConfig } = await import("../src/lib/check/ai-check");
  const { GEMINI_REASONS } = await import("../src/lib/check/providers/gemini");
  const provider = providerConfig();
  const withAi = provider !== null;
  // At least a whole interval between starts, so no minute holds more than the limit.
  const gap = provider?.name === "gemini" ? Math.ceil(60_000 / geminiRpm) : 0;
  let lastStart = 0;
  let limitExhausted = false;

  await ensureDb();
  const rules = await db.select().from(t.rules);
  const offers = await db.select().from(t.offers);
  const { cases } = JSON.parse(readFileSync("eval/cases.json", "utf8")) as { cases: Case[] };

  if (gap) console.log(`Pacing Gemini at ${geminiRpm} requests a minute: about ${Math.ceil((cases.length * gap) / 60_000)} minutes.\n`);

  // A label for a rule that can't apply to its ad is a mistake in the cases, not a miss.
  for (const c of cases) {
    const ad = { product: c.product, channel: c.channel, source: c.source, offerId: c.linkOffer ? "x" : null };
    for (const id of c.expected) {
      const rule = rules.find((r) => r.id === id);
      if (!rule || !ruleApplies(rule, ad)) throw new Error(`${c.id}: ${id} can't apply to this ad`);
    }
  }

  const byRule = new Map<string, Tally>();
  const total: Tally = { tp: 0, fp: 0, fn: 0 };
  const count = (ruleId: string, key: keyof Tally) => {
    const tally = byRule.get(ruleId) ?? { tp: 0, fp: 0, fn: 0 };
    tally[key]++;
    total[key]++;
    byRule.set(ruleId, tally);
  };
  const mistakes: { id: string; missed: string[]; extra: string[] }[] = [];
  const aiFailures: string[] = [];
  const models = new Set<string>();
  let notScored = 0;
  let exact = 0;

  for (const c of cases) {
    const { version } = await w.createAsset({
      actorId: c.source === "affiliate" ? "u_leo" : "u_maya",
      title: c.id,
      product: c.product,
      channel: c.channel,
      audience: "General audience",
      placement: "Not specified",
      launchDate: "2027-03-01",
      offerId: c.linkOffer ? offers.find((o) => o.product === c.product)!.id : null,
      contentText: c.text,
    });
    const check = async () => {
      await sleep(Math.max(0, lastStart + gap - Date.now()));
      lastStart = Date.now();
      return runCheck(version.id, { ip: "eval", ...(withAi ? {} : { client: null }) });
    };
    let run = await check();
    // Wait a full minute and try again. If that doesn't help, the day's quota is gone.
    for (let retry = 0; retry < 2 && !limitExhausted && run.statusReason === GEMINI_REASONS.limit; retry++) {
      console.log(`${c.id}: rate limited, waiting a minute`);
      await sleep(60_000);
      run = await check();
    }
    if (run.statusReason === GEMINI_REASONS.limit) limitExhausted = true;
    const aiRan = run.status === "ok";
    if (withAi && !aiRan) aiFailures.push(`${c.id}: ${run.statusReason}`);
    if (run.model) models.add(run.model);

    const scored = (id: string) => aiRan || isCodeRule(id);
    const found = new Set((await q.getFindingsForVersion(version.id)).map((f) => f.ruleId).filter(scored));
    const expected = new Set(c.expected.filter(scored));
    notScored += c.expected.length - expected.size;

    const missed = [...expected].filter((id) => !found.has(id));
    const extra = [...found].filter((id) => !expected.has(id));
    for (const id of expected) if (found.has(id)) count(id, "tp");
    for (const id of missed) count(id, "fn");
    for (const id of extra) count(id, "fp");
    if (missed.length === 0 && extra.length === 0) exact++;
    else mistakes.push({ id: c.id, missed, extra });
  }

  const perRule = Object.fromEntries(
    [...byRule.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, tally]) => [id, score(tally)]),
  );
  const result = {
    ranAt: new Date().toISOString(),
    mode: withAi ? "code rules and AI" : "code rules only",
    model: provider ? `${provider.name}/${provider.model}` : null,
    modelsAnswered: [...models],
    cases: cases.length,
    casesExactlyRight: exact,
    expectedNotScored: notScored,
    aiFailures,
    overall: score(total),
    perRule,
    mistakes,
  };

  console.log(`Mode: ${result.mode}${withAi ? ` (${result.model})` : ""}. ${cases.length} ads.\n`);
  console.log("rule".padEnd(28), "found", "missed", "extra", "recall", "precision");
  for (const [id, s] of [...Object.entries(perRule), ["OVERALL", result.overall] as const]) {
    console.log(
      id.padEnd(28),
      String(s.tp).padStart(5),
      String(s.fn).padStart(6),
      String(s.fp).padStart(5),
      percent(s.recall).padStart(6),
      percent(s.precision).padStart(9),
    );
  }
  console.log(`\nAds with every scored rule right: ${exact} of ${cases.length}`);
  if (notScored) console.log(`Expected AI findings not scored: ${notScored}`);
  for (const m of mistakes) console.log(`  ${m.id}: missed [${m.missed.join(", ")}] extra [${m.extra.join(", ")}]`);
  if (aiFailures.length) console.log(`AI check failed on ${aiFailures.length} ads:\n  ${aiFailures.join("\n  ")}`);

  writeFileSync("eval/latest.json", `${JSON.stringify(result, null, 2)}\n`);
  console.log("\nWritten to eval/latest.json");
}

main()
  .then(() => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    rmSync(dir, { recursive: true, force: true });
    process.exit(1);
  });
