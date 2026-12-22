/**
 * Checks probation, the approved-ads library and the CSV exports, first against the
 * functions on a throwaway database, then over HTTP against a production build (for who
 * may see what). Build first, then run:
 *
 *   NEXT_DIST_DIR=.next-partners npm run build && npm run verify:partners
 *
 * DATABASE_URL is ignored on purpose, because this resets the database it runs on.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const distDir = process.env.NEXT_DIST_DIR || ".next-partners";
const port = Number(process.env.PORT || 3124);
const base = `http://localhost:${port}`;
const dir = mkdtempSync(path.join(tmpdir(), "clearpath-partners-"));
process.env.PGLITE_DIR = path.join(dir, "db");
process.env.DATABASE_URL = "";

/** Enough of a CSV reader for quoted cells with commas, quotes and line breaks in them. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const body = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (body[i + 1] === '"') cell += body[i++];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\r" && body[i + 1] === "\n") {
      rows.push([...row, cell]);
      row = [];
      cell = "";
      i++;
    } else cell += c;
  }
  assert(!quoted && !cell && row.length === 0, "the CSV ends part way through a row");
  return rows;
}

async function collect(chunks: AsyncGenerator<string>): Promise<string> {
  let text = "";
  for await (const chunk of chunks) text += chunk;
  return text;
}

async function checkFunctions() {
  const { and, eq, ne } = await import("drizzle-orm");
  const { db, ensureDb } = await import("../src/db");
  const { resetDatabase } = await import("../src/db/seed");
  const t = await import("../src/db/schema");
  const q = await import("../src/lib/queries");
  const partners = await import("../src/lib/partners");
  const library = await import("../src/lib/library");
  const { runCodeChecksOnly } = await import("../src/lib/check/run-check");
  const w = await import("../src/lib/workflow");

  await ensureDb();
  await resetDatabase(db);
  const user = async (id: string) => (await q.getUser(id))!;
  const adsOf = (partnerId: string) => db.select().from(t.assets).where(eq(t.assets.partnerId, partnerId));
  const byId = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));

  // Probation
  const change = { partnerId: "p_loanscout", status: "probation" as const, actorId: "u_priya", reason: "Two missed disclosures" };
  await assert.rejects(partners.setPartnerStatus({ ...change, reason: "  " }), w.WorkflowError);
  await assert.rejects(partners.setPartnerStatus({ ...change, actorId: "u_nina" }), w.WorkflowError);
  await assert.rejects(partners.setPartnerStatus({ ...change, status: "active" }), w.WorkflowError);
  const before = byId(await adsOf("p_loanscout"));
  const stateSince = async () => (await q.getAssetsForSubmitter(await user("u_nina"))).map((a) => [a.asset.id, +a.stateSince]);
  const since = byId((await stateSince()).map(([id, at]) => ({ id: String(id), at })));

  await partners.setPartnerStatus(change);
  const during = await adsOf("p_loanscout");
  for (const ad of during) {
    if (ad.state === "approved") continue;
    assert.equal(ad.risk, "high", `${ad.id}: not high risk on probation`);
    assert.notEqual(q.getQueueLane(ad), "fast_track", `${ad.id}: still fast-tracked`);
  }
  for (const ad of during) {
    const [event] = (await q.getEventsForAsset(ad.id)).filter((e) => e.detail.reason === "partner_status");
    assert.equal(event.summary, "Priya Shah put LoanScout on probation: Two missed disclosures");
    assert.deepEqual([event.detail.from, event.detail.to], [undefined, undefined]);
  }
  assert.deepEqual(byId((await stateSince()).map(([id, at]) => ({ id: String(id), at }))), since, "time in state moved");
  await assert.rejects(partners.setPartnerStatus(change), /already on probation/);
  let overview = (await partners.getPartnerOverviews()).find((o) => o.partner.id === "p_loanscout")!;
  assert.equal(overview.partner.status, "probation");
  assert.match(overview.lastChange!.summary, /Two missed disclosures/);
  assert.equal(overview.openAds.length + overview.approvedAds.length, overview.adsSent);
  assert(overview.topRules.length > 0);

  // A check run while on probation keeps the ad high risk (SPEC: never fast-track).
  const fresh = await w.createAsset({
    actorId: "u_nina", title: "Sent on probation", product: "personal_loan", channel: "social", audience: "Adults",
    placement: "Feed", launchDate: "2027-03-01", contentText: "Talk to us about a loan.",
  });
  await runCodeChecksOnly(fresh.version.id);
  assert.equal((await db.select().from(t.assets).where(eq(t.assets.id, fresh.asset.id)))[0].risk, "high");
  await db.delete(t.assets).where(eq(t.assets.id, fresh.asset.id));

  await partners.setPartnerStatus({ ...change, status: "active", reason: "Retrained" });
  assert.deepEqual(
    byId(await adsOf("p_loanscout")).map((a) => [a.id, a.risk, a.state]),
    before.map((a) => [a.id, a.risk, a.state]),
    "taking probation off should give back the risk from the findings",
  );
  overview = (await partners.getPartnerOverviews()).find((o) => o.partner.id === "p_loanscout")!;
  assert.match(overview.lastChange!.summary, /took LoanScout off probation: Retrained/);
  console.log("probation: ok");

  // Library search and access
  await resetDatabase(db);
  const approved = await db.select().from(t.assets).where(eq(t.assets.state, "approved"));
  const priya = await user("u_priya");
  const all = await library.getApprovedLibrary(priya);
  assert.equal(all.length, approved.length);
  assert(all.every((e) => e.approval && e.approval.approvalCode === e.asset.approvalCode), "approval record missing");
  const ids = async (filter: Parameters<typeof library.getApprovedLibrary>[1], who = priya) =>
    (await library.getApprovedLibrary(who, filter)).map((e) => e.asset.id);
  const sample = all.find((e) => e.partnerName) ?? all[0];
  assert.deepEqual(await ids({ q: sample.asset.approvalCode!.toLowerCase() }), [sample.asset.id]);
  const words = sample.text.split(/\s+/).slice(0, 3).join("  ").toUpperCase();
  assert((await ids({ q: words })).includes(sample.asset.id), "search by words in the ad");
  if (sample.partnerName) {
    const found = await library.getApprovedLibrary(priya, { q: sample.partnerName });
    assert(found.length && found.every((e) => e.partnerName === sample.partnerName), "search by partner");
  }
  const loans = await library.getApprovedLibrary(priya, { product: "personal_loan" });
  assert(loans.length && loans.every((e) => e.asset.product === "personal_loan"));
  assert((await ids({ q: "personal loan" })).length >= loans.length, "search by product name");
  const channel = sample.asset.channel;
  assert((await ids({ channel })).includes(sample.asset.id));
  assert.deepEqual(await ids({ q: "zzzz-not-in-any-ad" }), []);
  for (const id of ["u_maya", "u_leo", "u_nina"]) {
    const who = await user(id);
    const seen = await library.getApprovedLibrary(who);
    const own = approved.filter((a) => (who.partnerId ? a.partnerId === who.partnerId : a.submitterId === who.id));
    assert.deepEqual(seen.map((e) => e.asset.id).sort(), own.map((a) => a.id).sort(), `${id} sees the wrong ads`);
    // Searching for someone else's approval code finds nothing.
    const other = approved.find((a) => !own.some((o) => o.id === a.id))!;
    assert.deepEqual(await ids({ q: other.approvalCode! }, who), []);
  }
  console.log("library search and access: ok,", all.length, "approved ads");

  // CSV
  for (const [given, cell] of [
    ["=1+1", `"'=1+1"`],
    ["+44 20", `"'+44 20"`],
    ["-2", `"'-2"`],
    ["@SUM(A1)", `"'@SUM(A1)"`],
    ["  =cmd", `"'  =cmd"`],
    ['He said "yes", then\nleft', '"He said ""yes"", then\nleft"'],
    ["APR 7.99%-24.99%", '"APR 7.99%-24.99%"'],
  ]) {
    assert.equal(library.csvCell(given), cell, given);
  }
  assert.equal(library.csvCell(null), '""');

  const nasty = '=HYPERLINK("http://example.test","click"), then\nmore';
  await db.update(t.assets).set({ title: nasty }).where(eq(t.assets.id, sample.asset.id));
  const libraryRows = parseCsv(await collect(library.libraryCsv(priya)));
  assert.deepEqual(libraryRows[0], library.LIBRARY_HEADER);
  assert.equal(libraryRows.length, 1 + approved.length);
  assert(libraryRows.every((row) => row.length === library.LIBRARY_HEADER.length));
  assert.equal(libraryRows.find((row) => row[1] === sample.asset.id)![2], `'${nasty}`);

  const log = parseCsv(await collect(library.reviewLogCsv()));
  const column = (name: string) => library.REVIEW_LOG_HEADER.indexOf(name);
  assert.deepEqual(log[0], library.REVIEW_LOG_HEADER);
  assert(log.every((row) => row.length === library.REVIEW_LOG_HEADER.length));
  assert(log.slice(1).every((row) => row.every((cell) => !/^\s*[=+\-@]/.test(cell))), "a formula got through");
  const assets = await db.select().from(t.assets);
  const decisions = await db.select().from(t.decisions);
  const undecided = assets.filter((a) => !decisions.some((d) => d.assetId === a.id));
  assert.equal(log.length, 1 + decisions.length + undecided.length);
  assert.equal(new Set(log.slice(1).map((row) => row[0])).size, assets.length);
  // Every approval in force can be traced to a decision that issued its code.
  for (const ad of approved) {
    const rows = log.filter((row) => row[0] === ad.id);
    assert(rows.some((row) => row[column("Approval code from this decision")] === ad.approvalCode), `${ad.id}: code not traced`);
  }
  const open = await db
    .select({ id: t.findings.id })
    .from(t.findings)
    .innerJoin(t.assets, and(eq(t.findings.versionId, t.assets.currentVersionId), ne(t.assets.state, "draft")))
    .where(eq(t.findings.status, "open"));
  assert(open.length === 0 || log.slice(1).some((row) => Number(row[column("Open findings on this version")]) > 0));
  console.log("CSV: ok,", log.length - 1, "review log rows");
}

async function checkOverHttp() {
  assert(existsSync(path.join(distDir, "BUILD_ID")), `no build in ${distDir}; run NEXT_DIST_DIR=${distDir} npm run build`);
  const manifest = JSON.parse(readFileSync(path.join(distDir, "server/server-reference-manifest.json"), "utf8")) as {
    node: Record<string, { exportedName: string }>;
  };
  const action = Object.keys(manifest.node).find((key) => manifest.node[key].exportedName === "setPartnerStatusAction");
  assert(action, "no setPartnerStatusAction in the build");
  const { buildSeedData } = await import("../src/db/seed");
  const seed = buildSeedData();

  const env = {
    ...process.env,
    PGLITE_DIR: path.join(dir, "server-db"),
    NEXT_DIST_DIR: distDir,
    DATABASE_URL: "",
    GEMINI_API_KEY: "",
    GOOGLE_GENERATIVE_AI_API_KEY: "",
    ANTHROPIC_API_KEY: "",
  };
  const server = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env, stdio: "pipe" });
  let log = "";
  server.stdout.on("data", (chunk) => (log += chunk));
  server.stderr.on("data", (chunk) => (log += chunk));

  const get = async (url: string, user?: string) => {
    const response = await fetch(base + url, { headers: user ? { Cookie: `cp_user=${user}` } : {}, redirect: "manual" });
    const bytes = Buffer.from(await response.arrayBuffer());
    const html = bytes.toString("utf8");
    return { status: response.status, headers: response.headers, raw: html, html: html.replace(/<!-- -->/g, "") };
  };

  try {
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(base)).ok) break;
      } catch {
        // not listening yet
      }
      assert(i < 100 && server.exitCode === null, `the server did not start\n${log}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }

    for (const kind of ["approved", "review-log"]) {
      for (const who of [undefined, "u_maya", "u_leo", "u_nina"]) {
        const refused = await get(`/api/export/${kind}`, who);
        assert.equal(refused.status, 403, `${kind} export for ${who ?? "a visitor"}`);
        assert(!refused.raw.includes("CP-"), "data in a refused export");
      }
      const file = await get(`/api/export/${kind}`, "u_priya");
      assert.equal(file.status, 200);
      assert.match(file.headers.get("content-type")!, /^text\/csv/);
      assert.match(file.headers.get("content-disposition")!, /^attachment; filename="clearpath-.+\.csv"$/);
      assert(file.raw.startsWith("\uFEFF"), "no byte order mark for Excel");
      assert(parseCsv(file.raw).length > 1);
    }
    assert.equal((await get("/api/export/nothing", "u_priya")).status, 404);
    console.log("export access: ok");

    const titles = (partnerId: string | null) =>
      seed.assets.filter((a) => a.state === "approved" && a.partnerId === partnerId).map((a) => a.title!);
    const escaped = (title: string) => title.replaceAll("&", "&amp;").replaceAll("'", "&#x27;").replaceAll('"', "&quot;");
    const theirs = [...titles("p_loanscout"), ...titles(null)];
    assert(titles("p_ratecompare").length && theirs.length);
    for (const url of ["/approved", "/approved?q=loan", "/approved?q=LoanScout"]) {
      const page = await get(url, "u_leo");
      assert.equal(page.status, 200);
      for (const title of theirs) assert(!page.raw.includes(escaped(title)) && !page.raw.includes(title), `${url} shows ${title}`);
      assert(!page.html.includes("/api/export"), "export links for an affiliate");
    }
    const own = await get("/approved", "u_leo");
    for (const title of titles("p_ratecompare")) assert(own.html.includes(escaped(title)), `missing ${title}`);
    assert(own.html.includes("Reuse this wording"));
    const reviewer = await get("/approved", "u_priya");
    assert(reviewer.html.includes("/api/export/review-log"));
    const partnersPage = await get("/partners", "u_leo");
    assert(partnersPage.html.includes("This page is for the compliance reviewer"));
    assert(!partnersPage.raw.includes("QuickCashDeals"), "partner data sent to an affiliate");
    assert((await get("/partners", "u_priya")).html.includes("QuickCashDeals"));
    console.log("page access: ok");

    // The probation action refuses anyone but the reviewer.
    const send = async (user: string) => {
      // The fields as React sends them for `(state, formData)`.
      const form = new FormData();
      form.set("_1_partnerId", "p_ratecompare");
      form.set("_1_status", "probation");
      form.set("_1_reason", "Testing");
      form.set("0", JSON.stringify([{}, "$K1"]));
      const response = await fetch(`${base}/partners`, {
        method: "POST",
        headers: { "Next-Action": action, Accept: "text/x-component", Cookie: `cp_user=${user}` },
        body: form,
      });
      return response.text();
    };
    assert((await send("u_leo")).includes("Switch to the reviewer to change a partner's status."), "an affiliate could change a partner's status");
    assert(!(await get("/partners", "u_priya")).html.includes("Priya Shah put RateCompare on probation"));
    assert((await send("u_priya")).includes("Put on probation."));
    assert((await get("/partners", "u_priya")).html.includes("Priya Shah put RateCompare on probation: Testing"));
    console.log("probation action access: ok");
  } finally {
    server.kill();
  }
}

checkFunctions()
  .then(checkOverHttp)
  .then(() => {
    console.log("verify:partners passed");
    rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    rmSync(dir, { recursive: true, force: true });
    process.exit(1);
  });
