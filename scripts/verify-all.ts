/**
 * Runs every verify script that needs no outside service, quickest first. It builds the app
 * once (into .next-verify, or NEXT_DIST_DIR) for the two scripts that drive a server; each
 * starts and stops its own (PORT, or their own default ports). Run with `npm run verify:all`.
 *
 * Not included: verify:postgres, which needs a real Postgres and erases it.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const env = {
  ...process.env,
  NEXT_DIST_DIR: process.env.NEXT_DIST_DIR || ".next-verify",
  // Empty values also stop keys and a database in .env.local reaching the build or a server.
  DATABASE_URL: "",
  GEMINI_API_KEY: "",
  GOOGLE_GENERATIVE_AI_API_KEY: "",
  ANTHROPIC_API_KEY: "",
};

function run(script: string) {
  console.log(`\n== ${script}`);
  const result = spawnSync("npm", ["run", "--silent", script], { env, stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`${script} failed`);
    process.exit(result.status ?? 1);
  }
}

for (const script of ["verify:diff", "verify:foundation", "verify:check", "verify:gemini", "verify:admin"]) run(script);

// Next adds the build folder to tsconfig.json; put the file back.
const tsconfig = readFileSync("tsconfig.json", "utf8");
try {
  run("build");
} finally {
  writeFileSync("tsconfig.json", tsconfig);
}
for (const script of ["verify:partners", "verify:review"]) run(script);
console.log("\nEvery verify script passed.");
