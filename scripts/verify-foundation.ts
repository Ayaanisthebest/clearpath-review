/**
 * Checks the seed data and walks every state transition against a throwaway database.
 * Run with `npm run verify:foundation`. DATABASE_URL is ignored on purpose, because
 * this resets the database it runs on. To test real Postgres, set TEST_DATABASE_URL.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "clearpath-"));
process.env.PGLITE_DIR = path.join(dir, "db");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";
// No AI here, whatever the shell has: approval depends on whether a provider is configured.
for (const name of ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"]) process.env[name] = "";

async function main() {
  const { eq } = await import("drizzle-orm");
  const { db, ensureDb } = await import("../src/db");
  const { resetDatabase } = await import("../src/db/seed");
  const t = await import("../src/db/schema");
  const q = await import("../src/lib/queries");
  const { markCheckRunning } = await import("../src/lib/check/fix-check");
  const w = await import("../src/lib/workflow");
  const { formatDate, getExpiryNotice } = await import("../src/lib/labels");

  await ensureDb();
  await resetDatabase(db);

  // Seed data
  const versions = await db.select().from(t.assetVersions);
  const findings = await db.select().from(t.findings);
  const assets = await db.select().from(t.assets);
  const events = await db.select().from(t.events);
  for (const v of versions) {
    const words = v.contentText.split(/\s+/).length;
    assert(words >= 40 && words <= 150, `${v.id} has ${words} words`);
  }
  for (const f of findings) {
    const version = versions.find((v) => v.id === f.versionId);
    assert(version?.contentText.includes(f.quote), `${f.id}: quote not in text`);
    assert(f.quote || f.missingElement, `${f.id}: no quote and no missing element`);
  }
  const findingIds = new Set(findings.map((f) => f.id));
  for (const row of [...(await db.select().from(t.rules)), ...(await db.select().from(t.ruleGuidance))]) {
    assert(!row.createdFromFindingId || findingIds.has(row.createdFromFindingId), `${row.id}: unknown source finding`);
  }
  assert(events.every((e) => e.createdAt <= new Date()), "an event is in the future");
  const byState: Record<string, number> = {};
  for (const a of assets) byState[a.state] = (byState[a.state] ?? 0) + 1;
  const lanes = await q.getQueueLanes();
  const laneSizes = Object.fromEntries(Object.entries(lanes).map(([k, v]) => [k, v.length]));
  console.log("assets", assets.length, byState);
  console.log("lanes", laneSizes);
  console.log("codes", assets.flatMap((a) => a.approvalCode ?? []).sort().join(" "));
  assert(lanes.needs_review.length >= 3 && lanes.re_reviews.length >= 2 && lanes.fast_track.length >= 2);
  assert.equal(lanes.needs_review[0].asset.risk, "high");
  assert((await q.getApprovedAssetsForOffer("o_personal_loan")).length >= 2);

  // Workflow
  const fails = (promise: Promise<unknown>, text: RegExp) =>
    assert.rejects(promise, (error) => error instanceof w.WorkflowError && text.test(error.message));
  const maya = "u_maya";
  const priya = "u_priya";
  const { asset } = await w.createAsset({
    actorId: maya,
    title: "Test ad",
    product: "personal_loan",
    channel: "email",
    audience: "Anyone",
    placement: "Test",
    launchDate: "2027-01-31",
    offerId: "o_personal_loan",
    contentText: "First text",
    fileMime: "image/png",
    fileData: "AAAA",
  });
  const assetId = asset.id;
  const as = (actorId: string) => ({ assetId, actorId });

  await fails(w.approve(as(priya)), /not waiting for a review/);
  await fails(w.submitAsset(as("u_leo")), /Only the person/);
  await fails(w.submitAsset(as(priya)), /Only the person/);
  assert.equal((await w.submitAsset(as(maya))).state, "with_compliance");
  await fails(w.submitAsset(as(maya)), /already been submitted/);
  await fails(w.approve(as(maya)), /Only a reviewer/);
  await fails(w.createVersion({ ...as(maya), contentText: "x" }), /can't be edited/);
  await fails(w.requestChanges(as(priya)), /Say what needs to change/);
  assert.equal((await w.requestChanges({ ...as(priya), note: "Fix it" })).state, "changes_requested");
  await fails(w.resubmit(as(maya)), /Edit the ad/);
  assert.equal((await w.createVersion({ ...as(maya), contentText: "First  text " })).created, false);
  const v2 = await w.createVersion({ ...as(maya), contentText: "Second text" });
  assert.equal(v2.version.number, 2);
  assert.equal(v2.version.fileData, "AAAA");
  assert.equal((await w.resubmit(as(maya))).state, "with_compliance");
  assert((await q.getQueueLanes()).re_reviews.some((i) => i.asset.id === assetId), "resubmitted ad is a re-review");

  // A check must have finished on the current version before it can be approved.
  const checked = async (id: string) => {
    const [row] = await db.select().from(t.assets).where(eq(t.assets.id, id));
    await db.insert(t.checkRuns).values({ id: `run_${Math.random()}`, versionId: row.currentVersionId, status: "ok", ruleIdsChecked: [], passedRuleIds: [] });
  };
  await fails(w.approve(as(priya)), /not been checked/);
  await fails(w.approveWithFix({ ...as(priya), fixText: "Priya's text" }), /unchanged/);
  await w.requestChanges({ ...as(priya), note: "Drop the artwork" });
  await w.createVersion({ ...as(maya), contentText: "Second text", fileMime: null, fileData: null });
  await w.resubmit(as(maya));
  await fails(w.approveWithFix({ ...as(priya), fixText: "Priya's text" }), /not been checked/);
  await checked(assetId);
  const done = await markCheckRunning((await q.getAssetDetail(assetId))!.currentVersion.id);
  await fails(w.approve(as(priya)), /still running/);
  await fails(w.approveWithFix({ ...as(priya), fixText: "Priya's text" }), /still running/);
  await done();
  await fails(w.approveWithFix({ ...as(priya), fixText: "Guaranteed approval for all." }), /still breaks a rule/);

  await fails(w.approveWithFix({ ...as(priya), fixText: "Second text" }), /same as the current/);
  assert.equal((await w.approveWithFix({ ...as(priya), fixText: "Priya's text" })).state, "fix_offered");
  await fails(w.declineFix(as(maya)), /Save your own edit/);
  await w.createVersion({ ...as(maya), contentText: "Maya's own text" });
  assert.equal((await w.declineFix(as(maya))).state, "with_compliance");
  await checked(assetId);

  await w.approveWithFix({ ...as(priya), fixText: "Priya's second text" });
  const accepted = await w.acceptFix(as(maya));
  assert.equal(accepted.asset.state, "approved");
  assert.equal(accepted.version.authorId, priya);
  assert.equal(accepted.version.contentText, "Priya's second text");
  const record = await q.getApprovalRecord(assetId);
  assert.equal(record?.versionId, accepted.version.id);
  assert.match(record?.approvalCode ?? "", /^CP-\d{4}-\d{4}$/);

  const edited = await w.createVersion({ ...as(maya), contentText: "Edited after approval" });
  assert.equal(edited.asset.state, "needs_re_review");
  assert.equal(edited.asset.approvalCode, null);
  assert.equal(await q.getApprovalRecord(assetId), null);

  const [rule] = await db.select().from(t.rules).limit(1);
  const addFinding = () =>
    db.insert(t.findings).values({
      id: "f_test",
      assetId,
      versionId: edited.version.id,
      ruleId: rule.id,
      origin: "reviewer",
      quote: "Edited",
      reason: "Test",
      severity: "low",
    });
  await addFinding();
  await checked(assetId);
  await fails(w.approve(as(priya)), /open finding/);
  await db.update(t.findings).set({ status: "agreed" }).where(eq(t.findings.id, "f_test"));
  await fails(w.approve(as(priya)), /You agreed/);
  await db.update(t.findings).set({ status: "dismissed" }).where(eq(t.findings.id, "f_test"));
  const [first, second] = await Promise.allSettled([w.approve(as(priya)), w.approve(as(priya))]);
  assert.deepEqual([first.status, second.status].sort(), ["fulfilled", "rejected"], "only one approval wins");

  assert.equal((await w.updateAssetUse({ ...as(maya), channel: "sms" })).state, "needs_re_review");
  await w.approve(as(priya));
  const reopened = await w.reopenForReReview({ assetId, actorId: null, summary: "Offer changed" });
  assert.equal(reopened.state, "needs_re_review");

  const history = await q.getEventsForAsset(assetId);
  const moves = history.filter((e) => e.detail.to).reverse();
  for (let i = 1; i < moves.length; i++) assert.equal(moves[i].detail.from, moves[i - 1].detail.to);
  console.log("transitions", moves.map((e) => e.detail.to).join(" > "));

  // Editing details. Title and launch date never reopen; a change of use does.
  const extra = await w.createAsset({
    actorId: maya, title: "Details ad", product: "personal_loan", channel: "social", audience: "Adults",
    placement: "Feed", launchDate: "2027-03-01", offerId: "o_personal_loan", contentText: "Details text",
  });
  const own = { assetId: extra.asset.id, actorId: maya };
  const byPriya = { assetId: extra.asset.id, actorId: priya };
  await w.submitAsset(own);
  assert.equal((await w.updateAssetDetails({ ...own, title: "Renamed" })).state, "with_compliance");
  await fails(w.updateAssetUse({ ...own, channel: "sms" }), /only its title and launch date/);
  await w.requestChanges({ ...byPriya, note: "Wrong channel" });
  await fails(w.updateAssetUse({ ...own, product: "credit_card" }), /different product/);
  await fails(w.resubmit(own), /Edit the ad/);
  await w.updateAssetUse({ ...own, channel: "email" });
  assert.equal((await w.resubmit(own)).state, "with_compliance");
  await checked(extra.asset.id);
  await w.approveWithFix({ ...byPriya, fixText: "Details text, fixed" });
  const withdrawn = await w.updateAssetUse({ ...own, offerId: null });
  assert.deepEqual([withdrawn.state, withdrawn.offerId], ["needs_re_review", null]);
  assert.equal((await q.getDecisionsForAsset(extra.asset.id))[0].fixStatus, "withdrawn");
  await fails(w.acceptFix(own), /no fix to accept/);
  await w.approve(byPriya);
  assert.equal((await w.updateAssetDetails({ ...own, launchDate: "2027-04-01" })).state, "approved");
  assert.equal((await w.updateAssetUse({ ...own, offerId: "o_personal_loan" })).state, "needs_re_review");
  console.log("edit details: ok");

  // Expiry. The seeded ad that lapses soon is still approved.
  const soon = "a_maya_mortgage_page";
  const assetRow = async (id: string) => (await db.select().from(t.assets).where(eq(t.assets.id, id)))[0];
  const daysLeft = ((await assetRow(soon)).approvalExpiresAt!.getTime() - Date.now()) / 86_400_000;
  assert(daysLeft > 8 && daysLeft < 12, `seeded ad expires in ${daysLeft} days`);
  assert.match(getExpiryNotice((await assetRow(soon)).approvalExpiresAt!)!, /^Approval expires in (9|10|11) days$/);
  assert.equal(await w.expireApprovals(), 0);
  // Back-date it, then expire it from several requests at once.
  const past = new Date(Date.now() - 2 * 86_400_000);
  await db.update(t.assets).set({ approvalExpiresAt: past }).where(eq(t.assets.id, soon));
  const counts = await Promise.all([w.expireApprovals(), w.expireApprovals(), w.expireApprovals()]);
  assert.equal(counts.reduce((a, b) => a + b, 0), 1, "expired exactly once");
  assert.equal(await w.expireApprovals(), 0);
  const lapsed = await assetRow(soon);
  assert.deepEqual([lapsed.state, lapsed.approvalCode, lapsed.approvalExpiresAt], ["needs_re_review", null, null]);
  const expiry = (await q.getEventsForAsset(soon)).filter((e) => e.type === "reopened");
  assert.equal(expiry.length, 1);
  assert.equal(expiry[0].summary, `Approval expired on ${formatDate(past)}`);
  assert((await q.getQueueLanes()).re_reviews.some((i) => i.asset.id === soon));
  console.log("expiry: ok");

  await resetDatabase(db);
  assert.equal((await db.select().from(t.assets)).length, assets.length);
  assert.equal(await q.getAssetDetail(assetId), null);
  console.log("All foundation checks passed");
}

main()
  .then(
    () => 0,
    (error) => {
      console.error(error);
      return 1;
    },
  )
  .then((code) => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(code);
  });
