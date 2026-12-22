/**
 * Proves the production path against a real Postgres: builds, starts the server, races two
 * servers on an empty database, opens every page in every role, drives the server actions
 * over HTTP and resets the demo data. Run with:
 *
 *   DATABASE_URL=postgres://... npm run verify:postgres
 *
 * THIS ERASES THE DATABASE and leaves the demo data in it. It refuses to start if the
 * database holds anything that is not untouched demo data. The AI key is blanked, so
 * nothing is spent. SKIP_BUILD=1 reuses an existing build; PORT and PORT+1 are used.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { readMigrationFiles } from "drizzle-orm/migrator";
import postgres from "postgres";
import * as schema from "../src/db/schema";
import { buildSeedData, resetDatabase } from "../src/db/seed";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL to the Postgres to test against. It will be erased.");
  process.exit(1);
}

const distDir = process.env.NEXT_DIST_DIR || ".next-pg";
const port = Number(process.env.PORT || 3106);
const env = {
  ...process.env,
  DATABASE_URL: url,
  NEXT_DIST_DIR: distDir,
  ANTHROPIC_API_KEY: "",
  GEMINI_API_KEY: "",
  GOOGLE_GENERATIVE_AI_API_KEY: "",
};
const sql = postgres(url, { prepare: false, max: 2, onnotice: () => {} });
const seed = buildSeedData();
const migrations = readMigrationFiles({ migrationsFolder: "drizzle" });

// The guard: everything here erases data, so only ever run on an empty or demo database.

type Row = Record<string, unknown>;
/** Table name, the seeded rows, and the columns (camelCase) that must still match. */
const DEMO_TABLES: [string, object[], string[]][] = [
  ["partners", seed.partners, ["name", "status"]],
  ["users", seed.users, ["name", "role"]],
  ["offers", seed.offers, ["version", "summary"]],
  ["rules", seed.rules, ["name", "requirement", "active"]],
  ["rule_guidance", seed.guidance, ["text", "active"]],
  ["assets", seed.assets, ["title", "state", "submitterId"]],
  ["asset_versions", seed.versions, ["contentHash"]],
  ["check_runs", seed.checkRuns, ["status"]],
  ["findings", seed.findings, ["status"]],
  ["decisions", seed.decisions, ["kind"]],
  ["events", seed.events, ["type"]],
];
const OUR_TABLES = [...DEMO_TABLES.map(([name]) => name), "usage_counters"];
const snake = (name: string) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

async function refuseRealData() {
  const found = await sql<{ table_schema: string; table_name: string }[]>`
    select table_schema, table_name from information_schema.tables
    where table_schema not in ('pg_catalog', 'information_schema')`;
  const refuse = (why: string): never => {
    throw new Error(`Refusing to run: ${why}. This script erases the database; use an empty one.`);
  };
  const tables = new Set<string>();
  for (const { table_schema: s, table_name: n } of found) {
    if (s === "drizzle" && n === "__drizzle_migrations") {
      const hashes = await sql<{ hash: string }[]>`select hash from drizzle.__drizzle_migrations`;
      if (hashes.some((row) => !migrations.some((m) => m.hash === row.hash))) refuse("it has migrations from elsewhere");
    } else if (s === "public" && OUR_TABLES.includes(n)) tables.add(n);
    else refuse(`it has a table this app did not create (${s}.${n})`);
  }
  for (const [name, seeded, columns] of DEMO_TABLES) {
    if (!tables.has(name)) continue;
    const expected = new Map((seeded as Row[]).map((row) => [row.id, row]));
    for (const row of await sql`select * from ${sql(name)}`) {
      const match = expected.get(row.id);
      if (!match) refuse(`${name} has a row that is not demo data`);
      else if (columns.some((c) => row[snake(c)] !== match[c])) refuse(`a demo row in ${name} has been changed`);
    }
  }
  if (tables.has("usage_counters")) {
    const [{ n }] = await sql`select count(*)::int as n from usage_counters where key not like 'approval:%'`;
    if (n > 0) refuse("real AI checks have been counted in it");
  }
}

async function emptyDatabase() {
  for (const name of OUR_TABLES) await sql`drop table if exists ${sql(name)} cascade`;
  await sql`drop schema if exists drizzle cascade`;
}

const count = async (table: string) => (await sql`select count(*)::int as n from ${sql(table)}`)[0].n as number;

async function assertSeededOnce() {
  for (const [name, seeded] of DEMO_TABLES) {
    // Opening a review page records one event, which is not a second seeding.
    const rows = name === "events" ? await sql`select 1 from events where type <> 'review_opened'` : null;
    assert.equal(rows ? rows.length : await count(name), seeded.length, `${name} row count`);
  }
  const [{ n }] = await sql`select count(*)::int as n from drizzle.__drizzle_migrations`;
  assert.equal(n, migrations.length, "each migration recorded once");
}

// Servers

const running = new Set<ChildProcess>();
const logs = new Map<number, string>();

const listening = (p: number) =>
  new Promise<boolean>((resolve) => {
    const socket = net.connect(p, "localhost");
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });

/** Waits for the port only: an HTTP request would already set up the database. */
async function start(p: number) {
  assert(!(await listening(p)), `port ${p} is already in use`);
  const server = spawn("node_modules/.bin/next", ["start", "-p", String(p)], { env, stdio: "pipe" });
  running.add(server);
  logs.set(p, "");
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (c) => logs.set(p, logs.get(p)! + c));
  for (let i = 0; !(await listening(p)); i++) {
    if (i > 300 || server.exitCode !== null) throw new Error(`Server on ${p} did not start\n${logs.get(p)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function stopAll() {
  await Promise.all(
    [...running].map((server) => {
      if (server.exitCode !== null) return null;
      const exited = new Promise((resolve) => server.once("exit", resolve));
      server.kill();
      return exited;
    }),
  );
  running.clear();
}

const assertCleanLogs = () => {
  for (const [p, log] of logs) assert(!/error/i.test(log), `server on ${p} logged an error:\n${log}`);
};

// HTTP

const base = `http://localhost:${port}`;

async function get(route: string, user: string, p = port) {
  const response = await fetch(`http://localhost:${p}${route}`, { headers: { Cookie: `cp_user=${user}` } });
  return { response, html: await response.text() };
}

type Flight = { encodeReply(value: unknown): Promise<string | FormData> };
const { encodeReply } = createRequire(import.meta.url)("next/dist/compiled/react-server-dom-turbopack/client.edge") as Flight;

type Result = { error?: string | null; nextHref?: string; approvalCode?: string; message?: string; result?: unknown };
let actions: Record<string, { exportedName: string }> = {};

/** Calls a server action the way the browser does. */
async function post(name: string, args: unknown[], page: string, user: string) {
  const id = Object.keys(actions).find((key) => actions[key].exportedName === name);
  assert(id, `no server action ${name} in the build`);
  const body = await encodeReply(args);
  return fetch(base + page, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Next-Action": id,
      Accept: "text/x-component",
      Cookie: `cp_user=${user}`,
      ...(typeof body === "string" ? { "Content-Type": "text/plain;charset=UTF-8" } : {}),
    },
    body,
  });
}

/** An action's return value, or where it redirected to. */
async function call(name: string, args: unknown[], page: string, user: string): Promise<Result & { redirect?: string }> {
  const response = await post(name, args, page, user);
  const text = await response.text();
  const redirect = response.headers.get("x-action-redirect")?.split(";")[0];
  if (redirect) return { redirect };
  assert.equal(response.status, 200, `${name}: HTTP ${response.status}\n${text.slice(0, 500)}`);
  const ref = text.match(/^0:\{.*?"a":"\$@([0-9a-f]+)"/m)?.[1];
  const row = text.match(new RegExp(`^${ref}:(\\{.*\\})$`, "m"))?.[1];
  assert(row, `${name}: no result in the response\n${text.slice(0, 1500)}`);
  return JSON.parse(row) as Result;
}

const form = (fields: Record<string, string | Blob>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

// Checks

async function raceTwoServers(rounds: number) {
  for (let round = 1; round <= rounds; round++) {
    await emptyDatabase();
    await Promise.all([start(port), start(port + 1)]);
    const statuses = await Promise.all(
      Array.from({ length: 12 }, (_, i) => get("/queue", "u_priya", port + (i % 2)).then((r) => r.response.status)),
    );
    assert.deepEqual([...new Set(statuses)], [200], `round ${round}`);
    await assertSeededOnce();
    assertCleanLogs();
    await stopAll();
  }
  console.log(`ok  ${rounds} cold starts of two servers on an empty database: seeded once, no errors`);
}

async function everyRoute() {
  const routes = ["/", "/submit", "/ads", "/ads/a_maya_card_landing", "/queue", "/review/a_maya_card_landing"];
  routes.push("/rules", "/offers", "/dashboard");
  for (const user of ["u_maya", "u_leo", "u_nina", "u_priya"]) {
    for (const route of routes) {
      const { response, html } = await get(route, user);
      assert.equal(response.status, 200, `${route} as ${user}`);
      assert(!html.includes("Application error"), `${route} as ${user}: error page`);
    }
  }
  const { headers } = (await get("/", "u_maya")).response;
  assert(headers.get("content-security-policy")?.includes("frame-ancestors 'none'"));
  assert(!headers.get("content-security-policy")?.includes("unsafe-eval"));
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("x-frame-options"), "DENY");
  assert(headers.get("referrer-policy"));
  console.log(`ok  ${routes.length} routes return 200 for the submitters and the reviewer, with security headers`);
}

async function asset(id: string) {
  const [row] = await sql`select * from assets where id = ${id}`;
  return row;
}

const findingsOf = (versionId: string) => sql`select * from findings where version_id = ${versionId}`;

const BAD_AD = "Guaranteed approval! Borrow $10,000 for just $199 a month. No credit check. Apply at ClearPath today.";
const BETTER_AD =
  "ClearPath personal loans: 7.99% to 24.99% APR, 36 to 60 months, origination fee 0% to 6%. " +
  "Approval depends on a credit review. Apply at ClearPath.";

async function submitAd(user: string, extra: Record<string, string | Blob> = {}) {
  const [offer] = await sql`select id from offers where product = 'personal_loan'`;
  const launchDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const fields = { text: BAD_AD, product: "personal_loan", channel: "social", launchDate, offerId: offer.id, ...extra };
  return call("checkAdAction", [{ error: null }, form(fields)], "/submit", user);
}

async function mainFlows() {
  // Submit, request changes, resubmit, approve with a fix, accept it.
  const sent = await submitAd("u_maya");
  const id = sent.redirect?.match(/^\/ads\/(.+)$/)?.[1];
  assert(id, `submit did not redirect: ${JSON.stringify(sent)}`);
  const ad = `/ads/${id}`;
  const review = `/review/${id}`;
  const at = async () => ({ assetId: id, versionId: (await asset(id)).current_version_id as string });
  const save = (text: string) => call("saveAction", [id, form({ text, intent: "submit" })], ad, "u_maya");

  const first = await findingsOf((await at()).versionId);
  assert(first.length > 0, "the code checks found nothing");
  assert((await get(ad, "u_maya")).html.includes("Guaranteed approval"));
  assert.equal((await call("leaveFindingAction", [id, first[0].id], ad, "u_maya")).error, null);
  assert.equal((await save(BAD_AD)).error, null);
  assert.equal((await asset(id)).state, "with_compliance");

  const agree = { ...(await at()), findingId: (await findingsOf((await at()).versionId))[0].id };
  assert.equal((await call("agreeFindingAction", [agree], review, "u_priya")).error, undefined);
  const changes = await call("requestChangesAction", [{ ...(await at()), note: "Please fix." }], review, "u_priya");
  assert(changes.nextHref, JSON.stringify(changes));
  assert.equal((await save(BETTER_AD)).error, null);
  assert.equal((await asset(id)).state, "with_compliance");

  const fixText = `${BETTER_AD} Terms apply.`;
  const offered = await call("approveWithFixAction", [{ ...(await at()), fixText, acknowledged: true }], review, "u_priya");
  assert(offered.nextHref, JSON.stringify(offered));
  assert.equal((await asset(id)).state, "fix_offered");
  assert.equal((await call("acceptFixAction", [id], ad, "u_maya")).error, null);
  assert.equal((await asset(id)).state, "approved");
  assert.match((await asset(id)).approval_code, /^CP-\d{4}-\d{4}$/);
  console.log("ok  submit, leave a finding, request changes, resubmit, approve with a fix, accept");

  // A full-size upload from an affiliate, then the limits above it.
  const png = (bytes: number) => {
    const data = new Uint8Array(bytes);
    data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return new File([data], "ad.png", { type: "image/png" });
  };
  const upload = await submitAd("u_leo", { file: png(4 * 1024 * 1024) });
  const uploadId = upload.redirect?.match(/^\/ads\/(.+)$/)?.[1];
  assert(uploadId, `4 MB upload failed: ${JSON.stringify(upload)}`);
  const [{ size }] = await sql`select length(file_data) as size from asset_versions where asset_id = ${uploadId}`;
  assert.equal(size, Math.ceil((4 * 1024 * 1024) / 3) * 4);
  assert((await get(`/ads/${uploadId}`, "u_leo")).html.includes("data:image/png;base64,"));
  assert.equal(
    (await call("saveAction", [uploadId, form({ text: BETTER_AD, intent: "submit" })], `/ads/${uploadId}`, "u_leo")).error,
    null,
  );
  assert.match((await submitAd("u_leo", { file: png(4 * 1024 * 1024 + 1) })).error ?? "", /over 4 MB/);
  console.log("ok  4 MB upload stored, shown and submitted; one byte over is refused with a message");

  // Reviewer: add a finding, dismiss what is open, approve. Fast-track approve.
  const uploadAt = { assetId: uploadId, versionId: (await asset(uploadId)).current_version_id as string };
  const added = { ...uploadAt, quote: "ClearPath", reason: "Verify reason", ruleId: "UDAAP-URGENCY" };
  assert.equal((await call("addFindingAction", [added], `/review/${uploadId}`, "u_priya")).error, undefined);
  for (const finding of await findingsOf(uploadAt.versionId)) {
    // A finding the reviewer adds starts as agreed, so dismiss those too.
    if (finding.status !== "open" && finding.status !== "agreed") continue;
    const input = { ...uploadAt, findingId: finding.id, reason: "Acceptable in context", note: "Verify", remember: true };
    const body = finding.rule_id.startsWith("SYS-") ? { ...input, remember: false } : input;
    assert.equal((await call("dismissFindingAction", [body], `/review/${uploadId}`, "u_priya")).error, undefined);
  }
  const approved = await call("approveAction", [uploadAt], `/review/${uploadId}`, "u_priya");
  assert(approved.nextHref, JSON.stringify(approved));
  const fast = await asset("a_ratecompare_mortgage");
  const quick = await call(
    "approveFastTrackAction",
    [{ assetId: fast.id, versionId: fast.current_version_id }],
    "/queue",
    "u_priya",
  );
  assert(quick.approvalCode, JSON.stringify(quick));
  console.log("ok  reviewer adds, dismisses, approves and fast-tracks");

  // Offers and rulebook.
  const [offer] = await sql`select id, terms from offers where product = 'personal_loan'`;
  const terms = Object.fromEntries(Object.entries(offer.terms as object).map(([k, v]) => [k, String(v)]));
  const changed = await call(
    "saveOfferAction",
    [{}, form({ ...terms, offerId: offer.id, apr_min: "8.49" })],
    "/offers",
    "u_priya",
  );
  assert(!changed.error && changed.result, JSON.stringify(changed));
  assert((await count("events")) > seed.events.length);
  assert((await sql`select 1 from assets where state = 'needs_re_review'`).length > 0);
  const rule = {
    name: "Verify rule",
    requirement: "Say it plainly.",
    description: "Verify.",
    appliesToSource: "all",
    severity: "low",
    badExample: "Bad.",
    goodExample: "Good.",
  };
  const made = await call("saveHouseRuleAction", [{}, form(rule)], "/rules", "u_priya");
  assert(made.message, JSON.stringify(made));
  const [{ id: ruleId }] = await sql`select id from rules where name = 'Verify rule'`;
  assert((await call("toggleRuleAction", [{}, form({ id: ruleId, active: "false" })], "/rules", "u_priya")).message);
  for (const route of ["/queue", "/dashboard", "/rules", "/offers", ad, review]) {
    assert.equal((await get(route, "u_priya")).response.status, 200, route);
  }
  console.log("ok  offer change reopens approved ads; house rule added and switched off");

  const switched = await call("switchUserAction", [form({ userId: "u_nina" })], "/queue", "u_priya");
  assert.equal(switched.redirect, "/ads", JSON.stringify(switched));
  assert.equal((await call("resetDemoDataAction", [], "/queue", "u_priya")).redirect, "/queue");
  await assertSeededOnce();
  console.log("ok  switch user, and Reset demo data restores exactly the seed");
  assertCleanLogs();

  // Last, because the server logs it: past the body limit the request never reaches the app.
  const tooBig = await post("checkAdAction", [{ error: null }, form({ file: png(5 * 1024 * 1024) })], "/submit", "u_leo")
    .then((response) => response.status)
    .catch(() => "connection closed");
  assert(tooBig !== 200 && tooBig !== 303, `a 5 MB request was accepted: ${tooBig}`);
  console.log(`ok  a 5 MB request is rejected (${tooBig})`);
}

/** The two existing scripts that can run on Postgres. Both reset the database themselves. */
function libraryScripts() {
  for (const script of ["verify-foundation", "verify-admin"]) {
    execFileSync("node_modules/.bin/tsx", [path.join("scripts", `${script}.ts`)], {
      env: { ...env, TEST_DATABASE_URL: url },
      stdio: ["ignore", "ignore", "inherit"],
      timeout: 120_000,
    });
    console.log(`ok  ${script} against Postgres`);
  }
}

function build() {
  if (process.env.SKIP_BUILD && existsSync(path.join(distDir, "BUILD_ID"))) return;
  console.log(`Building into ${distDir}…`);
  // Next adds the build folder to tsconfig.json; put the file back.
  const tsconfig = readFileSync("tsconfig.json", "utf8");
  try {
    execFileSync("node_modules/.bin/next", ["build"], { env, stdio: ["ignore", "ignore", "inherit"] });
  } finally {
    writeFileSync("tsconfig.json", tsconfig);
  }
}

async function main() {
  await refuseRealData();
  build();
  actions = JSON.parse(readFileSync(path.join(distDir, "server/server-reference-manifest.json"), "utf8")).node;
  try {
    await raceTwoServers(5);
    await emptyDatabase();
    await start(port);
    await everyRoute();
    await assertSeededOnce();
    await mainFlows();
    await stopAll();
    libraryScripts();
    console.log("All Postgres checks passed");
  } finally {
    await stopAll();
    // Leave untouched demo data behind, so the script can be run again.
    const [{ ready }] = await sql`select to_regclass('public.usage_counters') is not null as ready`;
    if (ready) await resetDatabase(drizzle(sql, { schema }));
  }
}

main().then(
  async () => {
    await sql.end();
    process.exit(0);
  },
  async (error) => {
    console.error(error instanceof Error ? error.message : error);
    await sql.end({ timeout: 1 });
    process.exit(1);
  },
);
