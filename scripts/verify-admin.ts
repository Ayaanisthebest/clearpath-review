/**
 * Checks the rulebook memory, offer changes and dashboard numbers against a throwaway
 * database. Run with `npm run verify:admin`. DATABASE_URL is ignored on purpose, because
 * this resets the database it runs on.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "clearpath-admin-"));
process.env.PGLITE_DIR = path.join(dir, "db");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";
// No AI here, whatever the shell has: approval depends on whether a provider is configured.
for (const name of ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"]) process.env[name] = "";

async function main() {
  const { eq, and, sql } = await import("drizzle-orm");
  const { db, ensureDb } = await import("../src/db");
  const { resetDatabase } = await import("../src/db/seed");
  const t = await import("../src/db/schema");
  const q = await import("../src/lib/queries");
  const memory = await import("../src/lib/rules/memory");
  const { saveOffer } = await import("../src/app/offers/save-offer");
  const { runCodeChecksOnly } = await import("../src/lib/check/run-check");
  const { getDashboardMetrics } = await import("../src/lib/metrics");
  const w = await import("../src/lib/workflow");
  const { WorkflowError } = w;

  await ensureDb();
  await resetDatabase(db);

  /** One number from a hand-written query, to compare with the dashboard. */
  const scalar = async (query: ReturnType<typeof sql>) => {
    const result = (await db.execute(query)) as unknown as { rows?: { n: unknown }[] } & { n: unknown }[];
    return Number((result.rows ?? result)[0].n);
  };

  // Dashboard numbers against direct SQL
  const now = new Date();
  const m = await getDashboardMetrics(now);
  const queue = await scalar(sql`select count(*) as n from assets where state in ('with_compliance','needs_re_review')`);
  assert.equal(m.queueSize, queue);
  const recent = await scalar(sql`select count(distinct asset_id) as n from events
    where type in ('approved','fix_accepted') and created_at >= ${now.toISOString()}::timestamptz - interval '30 days'`);
  assert.equal(m.approvedLast30Days, recent);
  const median = await scalar(sql`
    with s as (select asset_id, min(created_at) as at from events where type = 'submitted' group by asset_id),
         a as (select asset_id, min(created_at) as at from events where type in ('approved','fix_accepted') group by asset_id)
    select percentile_cont(0.5) within group (order by extract(epoch from a.at - s.at) / 86400) as n
    from s join a using (asset_id)`);
  assert(Math.abs(m.medianDaysToApproval! - median) < 1e-4, `median ${m.medianDaysToApproval} vs ${median}`);
  const firstPass = await scalar(sql`
    select avg((kind = 'approve')::int) as n from
      (select distinct on (asset_id) asset_id, kind from decisions order by asset_id, created_at) f`);
  assert(Math.abs(m.firstPassRate! - firstPass) < 1e-9);
  const fixedEarly = await scalar(sql`select count(*) as n from findings f where f.status = 'fixed_by_submitter'
    and f.resolved_at <= coalesce((select min(created_at) from events e where e.asset_id = f.asset_id and e.type = 'submitted'), 'infinity')`);
  assert.equal(m.fixedBeforeReview, fixedEarly);
  const inState = (states: ReturnType<typeof sql>) =>
    scalar(sql`
      select coalesce(sum(extract(epoch from coalesce(next_at, ${now.toISOString()}::timestamptz) - created_at)), 0) * 1000 as n
      from (select detail->>'to' as state, created_at,
                   lead(created_at) over (partition by asset_id order by created_at, id) as next_at
            from events where detail ? 'to') s
      where state in (${states})`);
  const compliance = await inState(sql`'with_compliance','needs_re_review'`);
  const marketing = await inState(sql`'changes_requested','fix_offered'`);
  assert(Math.abs(m.withComplianceMs - compliance) < 1000, `${m.withComplianceMs} vs ${compliance}`);
  assert(Math.abs(m.withMarketingMs - marketing) < 1000, `${m.withMarketingMs} vs ${marketing}`);
  console.log("dashboard matches SQL:", {
    approvedLast30Days: m.approvedLast30Days,
    medianDays: m.medianDaysToApproval?.toFixed(2),
    roundsPerAd: m.roundsPerAd?.toFixed(2),
    firstPassRate: m.firstPassRate?.toFixed(3),
    fixedBeforeReview: m.fixedBeforeReview,
    queueSize: m.queueSize,
    oldest: m.oldestInQueue?.title,
    complianceDays: (m.withComplianceMs / 864e5).toFixed(1),
    marketingDays: (m.withMarketingMs / 864e5).toFixed(1),
  });

  // Memory
  const input = {
    name: "No emoji in rate claims",
    requirement: "Rates are written without emoji.",
    products: ["credit_card"],
    channels: [],
    appliesToSource: "all" as const,
    severity: "low" as const,
    createdBy: "u_priya",
    createdFromFindingId: "f_a_quickcash_social_1_house-debt-relief",
  };
  const first = await memory.createHouseRule(input);
  const second = await memory.createHouseRule(input);
  assert.equal(first.id, "HOUSE-NO-EMOJI-IN-RATE-CLAIMS");
  assert.equal(second.id, "HOUSE-NO-EMOJI-IN-RATE-CLAIMS-2");
  await assert.rejects(memory.createHouseRule({ ...input, createdBy: "u_maya" }), WorkflowError);
  await assert.rejects(memory.createHouseRule({ ...input, name: " " }), WorkflowError);
  await assert.rejects(memory.createHouseRule({ ...input, products: ["boat"] }), WorkflowError);
  await assert.rejects(memory.updateHouseRule({ ...input, id: "REGZ-APR-TERM" }), WorkflowError);
  const guidance = await memory.addRuleGuidance({ ruleId: first.id, text: "Emoji next to a headline is fine.", createdBy: "u_priya" });
  await memory.updateGuidance({ id: guidance.id, text: "Emoji in a headline is fine." });
  await memory.setGuidanceActive(guidance.id, false);
  await memory.updateHouseRule({ ...input, id: first.id, severity: "high" });
  await memory.setRuleActive("REGZ-APR-TERM", false);
  const rules = await q.getRulesWithUsage();
  const made = rules.find((r) => r.id === first.id)!;
  assert.equal(made.sourceCitation, "ClearPath house rule, added by Priya Shah");
  assert.equal(made.severity, "high");
  assert.equal(made.checkKind, "ai");
  assert.equal(made.fromAsset?.id, "a_quickcash_social");
  assert.deepEqual([made.guidance[0].text, made.guidance[0].active], ["Emoji in a headline is fine.", false]);
  assert.equal(rules.find((r) => r.id === "REGZ-APR-TERM")!.active, false);
  await memory.setRuleActive("REGZ-APR-TERM", true);
  console.log("memory: ok", first.id, second.id);

  // A note on a code-checked rule is shown on findings raised after it, and suppresses nothing.
  const earlierAd = "v_a_quickcash_listing_1";
  const note = await memory.addRuleGuidance({ ruleId: "REGZ-APR-TERM", text: "Say APR next to the number.", createdBy: "u_priya" });
  const guidanceOn = async (versionId: string) =>
    (await q.getFindingsForVersion(versionId)).filter((f) => f.ruleId === "REGZ-APR-TERM").map((f) => f.guidance);
  assert.deepEqual(await guidanceOn(earlierAd), [[]], "findings raised before the note do not show it");
  const later = await w.createAsset({
    actorId: "u_maya", title: "Later ad", product: "personal_loan", channel: "social", audience: "Adults",
    placement: "Feed", launchDate: "2027-03-01", contentText: "Rates from 5.99% for every borrower.",
  });
  await runCodeChecksOnly(later.version.id);
  const [shown] = await guidanceOn(later.version.id);
  assert.match(shown[0], /^Reviewer guidance: Say APR next to the number\. \(added by Priya Shah, .+\)$/);
  await memory.setGuidanceActive(note.id, false);
  assert.deepEqual(await guidanceOn(later.version.id), [[]]);
  console.log("guidance on a code rule: ok");
  const { setRuleActive } = await import("../src/lib/rules/memory");
  await assert.rejects(setRuleActive("SYS-INJECTION", false), /always on/);
  console.log("system rule can't be switched off: ok");

  // Offer change
  await resetDatabase(db);
  const before = await q.getApprovedAssetsForOffer("o_personal_loan");
  assert(before.length >= 2, "expected approved ads on the loan offer");
  const offer = (await q.getOffer("o_personal_loan"))!;
  const typed = (changes: Record<string, string>) => (key: string) => changes[key] ?? String((offer.terms as Record<string, number>)[key]);
  const same = await saveOffer({ offerId: offer.id, actorId: "u_priya", typed: typed({}) });
  assert.deepEqual([same.changes.length, same.reopened.length], [0, 0]);
  assert.equal((await q.getOffer(offer.id))!.version, offer.version);
  await assert.rejects(saveOffer({ offerId: offer.id, actorId: "u_priya", typed: typed({ apr_min: "30" }) }), WorkflowError);

  const inProgress = await q.getAssetsInProgressForOffer(offer.id);
  assert(inProgress.some((a) => a.state === "with_compliance" || a.state === "needs_re_review"));
  const draft = await w.createAsset({
    actorId: "u_maya", title: "Unchecked draft", product: "personal_loan", channel: "social", audience: "Adults",
    placement: "Feed", launchDate: "2027-03-01", offerId: offer.id, contentText: "Loans at 7.99%–24.99% APR.",
  });
  inProgress.push(draft.asset);
  const saved = await saveOffer({ offerId: offer.id, actorId: "u_priya", typed: typed({ apr_min: "8.49" }) });
  assert.deepEqual(saved.rechecked.map((a) => a.id).sort(), inProgress.map((a) => a.id).sort());
  for (const before of inProgress) {
    const [asset] = await db.select().from(t.assets).where(eq(t.assets.id, before.id));
    assert.equal(asset.state, before.state, `${before.id}: state changed`);
    const events = await q.getEventsForAsset(before.id);
    assert(events.some((e) => e.summary === "Offer changed: APR minimum 7.99% → 8.49%. Code checks re-run."));
    const text = (await q.getVersion(asset.currentVersionId))!.contentText;
    const found = await q.getFindingsForVersion(asset.currentVersionId);
    if (text.includes("7.99%")) assert(found.some((f) => f.ruleId === "OFFER-MATCH"), `${before.id}: not re-checked`);
  }
  // A draft the AI never saw must not read as checked.
  assert.equal((await q.getLatestCheckRun(draft.version.id))!.status, "ai_unavailable");
  console.log("offer change: in-progress ads re-checked:", saved.rechecked.length);
  assert.deepEqual(saved.changes, ["APR minimum 7.99% → 8.49%"]);
  assert.deepEqual(saved.reopened.map((a) => a.id).sort(), before.map((a) => a.id).sort());
  const after = (await q.getOffer(offer.id))!;
  assert.equal(after.version, offer.version + 1);
  assert.equal(after.summary, "8.49%–24.99% APR, 36–60 months, origination fee 0%–6%");
  assert.deepEqual(saved.uncheckedIds, []);
  for (const ad of saved.reopened) {
    const [asset] = await db.select().from(t.assets).where(eq(t.assets.id, ad.id));
    assert.deepEqual([asset.state, asset.approvalCode], ["needs_re_review", null]);
    const [event] = await db.select().from(t.events).where(and(eq(t.events.assetId, ad.id), eq(t.events.type, "reopened")));
    assert.equal(event.summary, "Offer changed: APR minimum 7.99% → 8.49%");
    const found = await q.getFindingsForVersion(asset.currentVersionId);
    // Every one of these ads states 7.99% APR, which the offer no longer does.
    assert(found.some((f) => f.ruleId === "OFFER-MATCH" && f.status === "open"), `${ad.id}: no OFFER-MATCH finding`);
    assert.equal(asset.risk, "high");
  }
  console.log("offer change: ok,", saved.reopened.length, "ads reopened and flagged OFFER-MATCH");
  assert.equal((await getDashboardMetrics()).queueSize, queue + saved.reopened.length);

  // Offer change while a fix is waiting to be accepted
  await resetDatabase(db);
  const [waiting] = await q.getFixOfferedAssetsForOffer("o_personal_loan")
    .then(async (found) => (found.length ? found : [await offerAFix()]));
  async function offerAFix() {
    const version = (await q.getVersion((await q.getApprovedAssetsForOffer("o_personal_loan"))[0].currentVersionId))!;
    const { asset } = await w.createAsset({
      actorId: "u_maya", title: "Waiting fix", product: "personal_loan", channel: "social", audience: "Adults",
      placement: "Feed", launchDate: "2027-03-01", offerId: "o_personal_loan", contentText: version.contentText,
    });
    await w.submitAsset({ assetId: asset.id, actorId: "u_maya" });
    await runCodeChecksOnly(asset.currentVersionId);
    return w.approveWithFix({ assetId: asset.id, actorId: "u_priya", fixText: `${version.contentText} Terms apply.` });
  }
  const changed = await saveOffer({ offerId: "o_personal_loan", actorId: "u_priya", typed: typed({ apr_min: "8.99" }) });
  const entry = changed.reopened.find((a) => a.id === waiting.id);
  assert(entry?.fixWithdrawn, "the ad with a waiting fix is in the result");
  const [moved] = await db.select().from(t.assets).where(eq(t.assets.id, waiting.id));
  assert.equal(moved.state, "needs_re_review");
  assert.equal(q.getQueueLane(moved), "re_reviews");
  const decisions = await q.getDecisionsForAsset(waiting.id);
  assert.equal(decisions[0].fixStatus, "withdrawn");
  const events = await q.getEventsForAsset(waiting.id);
  assert(events.some((e) => e.summary === "Offer changed while a fix was waiting: APR minimum 7.99% → 8.99%"));
  await assert.rejects(w.acceptFix({ assetId: waiting.id, actorId: moved.submitterId }), WorkflowError);
  await assert.rejects(w.withdrawOfferedFix({ assetId: waiting.id, actorId: "u_priya", summary: "Again" }), WorkflowError);
  const run = await q.getLatestCheckRun(moved.currentVersionId);
  assert(run && run.model === null, "code checks ran again");
  console.log("offer change with a fix waiting: ok,", waiting.id);

  console.log("verify:admin passed");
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
