/**
 * Drives the reviewer's real server actions over HTTP against a production build, on a
 * throwaway database. Build first, then run:
 *
 *   NEXT_DIST_DIR=.next-review npm run build && npm run verify:review
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const distDir = process.env.NEXT_DIST_DIR || ".next-review";
const port = Number(process.env.PORT || 3102);
const base = `http://localhost:${port}`;
const dir = mkdtempSync(path.join(tmpdir(), "clearpath-review-"));
const env = { ...process.env, PGLITE_DIR: path.join(dir, "db"), NEXT_DIST_DIR: distDir, DATABASE_URL: "" };
Object.assign(process.env, env);

const manifest = JSON.parse(readFileSync(path.join(distDir, "server/server-reference-manifest.json"), "utf8")) as {
  node: Record<string, { exportedName: string; filename: string }>;
};

function actionId(name: string): string {
  const id = Object.keys(manifest.node).find((key) => manifest.node[key].exportedName === name);
  assert(id, `no server action ${name} in the build`);
  return id;
}

type Result = { error?: string; nextHref?: string; approvalCode?: string; warnings?: string[] };

async function call(name: string, input: object, user = "u_priya"): Promise<Result> {
  const page = name === "approveFastTrackAction" ? "/queue" : `/review/${(input as { assetId: string }).assetId}`;
  const response = await fetch(base + (user === "u_priya" ? page : "/queue"), {
    method: "POST",
    redirect: "manual",
    headers: {
      "Next-Action": actionId(name),
      Accept: "text/x-component",
      "Content-Type": "text/plain;charset=UTF-8",
      Cookie: `cp_user=${user}`,
    },
    body: JSON.stringify([input]),
  });
  const body = await response.text();
  assert.equal(response.status, 200, `${name}: HTTP ${response.status}\n${body.slice(0, 500)}`);
  const ref = body.match(/^0:\{.*?"a":"\$@([0-9a-f]+)"/m)?.[1];
  const row = body.match(new RegExp(`^${ref}:(\\{.*\\})$`, "m"))?.[1];
  assert(row, `${name}: no result in the response\n${body.slice(0, 1500)}`);
  return JSON.parse(row) as Result;
}

async function page(url: string, user = "u_priya") {
  const response = await fetch(base + url, { headers: { Cookie: `cp_user=${user}` }, redirect: "manual" });
  const html = await response.text();
  const text = html
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  return { status: response.status, location: response.headers.get("location"), html, text };
}

const laneCounts = (text: string) =>
  ["Needs review", "Re-reviews", "Fast-track", "Waiting on marketing"].map((label) => {
    const match = text.match(new RegExp(`${label} \\( ?(\\d+) ?\\)`));
    assert(match, `no count for the ${label} lane`);
    return Number(match[1]);
  });

async function main() {
  const { buildSeedData } = await import("../src/db/seed");
  const { applyFixes } = await import("../src/components/review/text");
  const seed = buildSeedData();
  const version = (assetId: string) => seed.assets.find((a) => a.id === assetId)!.currentVersionId!;
  const at = (assetId: string) => ({ assetId, versionId: version(assetId) });
  const findingsOn = (assetId: string) => seed.findings.filter((f) => f.versionId === version(assetId));
  const findingId = (assetId: string, rule: string) => findingsOn(assetId).find((f) => f.ruleId === rule)!.id;

  const server = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env, stdio: "pipe" });
  let log = "";
  server.stdout.on("data", (chunk) => (log += chunk));
  server.stderr.on("data", (chunk) => (log += chunk));
  const results: Record<string, string> = {};

  try {
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(base)).ok) break;
      } catch {
        if (i > 60) throw new Error(`Server did not start\n${log}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert(!log.includes("EADDRINUSE"), `port ${port} is in use`);

    // Queue
    let queue = await page("/queue");
    const before = laneCounts(queue.text);
    console.log("lanes [needs, re-reviews, fast-track, waiting]", before);
    assert.equal(queue.html.match(/Start reviewing</g)?.length, 1);
    assert.equal(queue.html.match(/aria-label="Approve /g)?.length, before[2], "every clean fast-track row has Approve");
    assert(queue.text.includes("Affiliate: RateCompare"));

    // A submitter is sent to the ad page, and cannot use the actions
    const sent = await page("/review/a_maya_card_landing", "u_maya");
    assert(
      sent.location?.endsWith("/ads/a_maya_card_landing") || sent.html.includes("url=/ads/a_maya_card_landing"),
      `submitter not redirected: ${sent.status} ${sent.location}`,
    );
    assert.match((await call("approveAction", at("a_maya_loan_search"), "u_maya")).error ?? "", /Only a reviewer/);

    // Re-reviews: diff and grouping
    for (const id of ["a_ratecompare_email", "a_maya_card_landing", "a_loanscout_card"]) {
      const review = await page(`/review/${id}`);
      for (const heading of ["Show only what changed", "Changes from version", "Fixed since last review", "Still open ("]) {
        assert(review.text.includes(heading), `${id}: missing "${heading}"`);
      }
      assert(review.html.includes("<ins") || review.html.includes("<del"), `${id}: no diff`);
      const counts = ["Fixed since last review", "New", "Still open"].map(
        (title) => review.text.match(new RegExp(`${title} \\((\\d+)\\)`))?.[1],
      );
      console.log(id, "fixed/new/still open", counts.join("/"));
    }

    // Approve refused while findings are open
    const card = "a_maya_card_landing";
    assert.match((await call("approveAction", at(card))).error ?? "", /open finding/);
    assert.match((await call("approveFastTrackAction", at(card))).error ?? "", /no longer in Fast-track/);
    results.refused = "ok";

    // Agree, dismiss with a reason, remember as guidance
    const urgency = findingId(card, "UDAAP-URGENCY");
    const savings = findingId(card, "UDAAP-MISLEADING-SAVINGS");
    assert.deepEqual(await call("agreeFindingAction", { ...at(card), findingId: urgency }), {});
    const dismissal = { ...at(card), findingId: savings, reason: "Acceptable in context" };
    assert.match((await call("dismissFindingAction", { ...dismissal, reason: "" })).error ?? "", /Choose a reason/);
    assert.match((await call("dismissFindingAction", { ...dismissal, remember: true })).error ?? "", /Write a note/);
    assert.deepEqual(
      await call("dismissFindingAction", { ...dismissal, note: "Verify-note: fine with a basis", remember: true }),
      {},
    );
    assert.match((await call("approveAction", at(card))).error ?? "", /You agreed/);

    // Approve with this fix
    const fixText = applyFixes(
      seed.versions.find((v) => v.id === version(card))!.contentText!,
      findingsOn(card)
        .filter((f) => f.id === urgency)
        .map((f) => ({ id: f.id, quote: f.quote!, suggestedFix: f.suggestedFix ?? null })),
    ).text;
    // Without a key the AI can't check the wording, so the reviewer has to acknowledge that.
    const unread = await call("approveWithFixAction", { ...at(card), fixText, note: "Verify fix" });
    assert.match(unread.warnings?.join(" ") ?? "", /AI did not check/, JSON.stringify(unread));
    const offered = await call("approveWithFixAction", { ...at(card), fixText, note: "Verify fix", acknowledged: true });
    assert(offered.nextHref, JSON.stringify(offered));
    assert.match((await call("approveWithFixAction", { ...at(card), fixText })).error ?? "", /not waiting/);
    assert((await page(offered.nextHref)).text.includes("Approved with a fix:"));

    // Add findings: new house rule (remembered), one-off rule, existing rule, bad quote
    const display = "a_loanscout_display";
    const text = seed.versions.find((v) => v.id === version(display))!.contentText!;
    const words = text.split(/\s+/).slice(0, 4).join(" ");
    const newRule = { name: "Verify remembered rule", requirement: "Say it plainly.", severity: "high", allProducts: false, remember: true };
    const finding = { ...at(display), quote: words.toUpperCase(), reason: "Verify reason", newRule };
    assert.match((await call("addFindingAction", { ...finding, quote: "not in this ad at all" })).error ?? "", /not in the ad/);
    assert.match((await call("addFindingAction", { ...finding, quote: "" })).error ?? "", /what is missing/);
    assert.deepEqual(await call("addFindingAction", finding), {});
    assert.deepEqual(
      await call("addFindingAction", {
        ...at(display),
        quote: "",
        missingElement: "A verify disclosure",
        reason: "Verify one-off",
        newRule: { ...newRule, name: "Verify one-off rule", remember: false },
      }),
      {},
    );
    assert.deepEqual(
      await call("addFindingAction", { ...at(display), quote: words, reason: "Verify existing", ruleId: "UDAAP-URGENCY" }),
      {},
    );

    // Request changes
    assert(
      (await call("requestChangesAction", { ...at(display), note: "Please apply the suggested fixes." })).nextHref,
    );

    // Approve from Fast-track, and approve a clean ad from the review screen
    const fast = await call("approveFastTrackAction", at("a_ratecompare_mortgage"));
    assert.match(fast.approvalCode ?? "", /^CP-\d{4}-\d{4}$/, JSON.stringify(fast));
    const clean = await call("approveAction", at("a_maya_loan_search"));
    assert(clean.nextHref);
    assert((await page(clean.nextHref)).text.match(/Approved: .*\(CP-\d{4}-\d{4}\)/));

    // Empty the queue
    queue = await page("/queue");
    const remaining = [...new Set([...queue.html.matchAll(/href="\/review\/(a_[a-z_]+)"/g)].map((m) => m[1]))];
    let last: Result = {};
    for (const id of remaining) {
      const html = (await page(`/review/${id}`)).text;
      if (html.includes("Who has the ball: You")) {
        last = await call("requestChangesAction", { ...at(id), note: "Verify: clear the queue" });
        assert(last.nextHref, `${id}: ${last.error}`);
      }
    }
    assert(last.nextHref?.startsWith("/queue?done="), last.nextHref);
    const cleared = await page(last.nextHref!);
    assert(cleared.text.includes("Queue clear"));
    assert.equal(cleared.html.match(/Start reviewing</g), null);
    console.log("lanes after", laneCounts(cleared.text));
    const readOnly = await page(`/review/${card}`);
    assert(readOnly.text.includes("Waiting on marketing") && !readOnly.text.includes("Request changes"));
    assert(!/Error:/.test(log), log);
  } finally {
    server.kill();
    await new Promise((resolve) => server.once("exit", resolve));
  }

  // What was written
  const { eq, like } = await import("drizzle-orm");
  const { db, ensureDb } = await import("../src/db");
  const t = await import("../src/db/schema");
  await ensureDb();
  const asset = async (id: string) => (await db.select().from(t.assets).where(eq(t.assets.id, id)))[0];

  assert.equal((await asset("a_maya_card_landing")).state, "fix_offered");
  const [offer] = await db.select().from(t.decisions).where(eq(t.decisions.note, "Verify fix"));
  assert(offer.kind === "approve_with_fix" && offer.fixStatus === "offered" && offer.fixText);
  assert.equal((await asset("a_loanscout_display")).state, "changes_requested");
  for (const id of ["a_maya_loan_search", "a_ratecompare_mortgage"]) {
    const row = await asset(id);
    assert.equal(row.state, "approved");
    assert(row.approvalCode && row.approvalExpiresAt && row.approvedVersionId === row.currentVersionId);
    const months = (row.approvalExpiresAt.getTime() - Date.now()) / (30.4 * 86_400_000);
    assert(months > 11.5 && months < 12.5);
    console.log(id, row.approvalCode, "expires", row.approvalExpiresAt.toISOString().slice(0, 10));
  }
  const added = await db.select().from(t.rules).where(like(t.rules.name, "Verify %"));
  const remembered = added.find((r) => r.name === "Verify remembered rule")!;
  assert(remembered.active && remembered.type === "house" && remembered.createdFromFindingId);
  assert.equal(added.find((r) => r.name === "Verify one-off rule")!.active, false);
  const [linked] = await db.select().from(t.findings).where(eq(t.findings.id, remembered.createdFromFindingId!));
  assert(linked.status === "agreed" && linked.origin === "reviewer" && linked.quote);
  const guidance = await db.select().from(t.ruleGuidance).where(like(t.ruleGuidance.text, "Verify-note%"));
  assert.equal(guidance.length, 1);
  const types = new Set((await db.select().from(t.events)).map((e) => e.type));
  for (const type of ["finding_agreed", "finding_dismissed", "finding_added", "rule_added", "guidance_added"] as const) {
    assert(types.has(type), `no ${type} event`);
  }
  console.log("All reviewer checks passed");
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
