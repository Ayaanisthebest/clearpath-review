/** Checks the tokeniser and the readable text diff. Run with: npx tsx scripts/verify-diff.ts */
import assert from "node:assert/strict";
import { textDiff, tokenize, type TextPart } from "../src/components/ad/text-diff";

const changed = (parts: TextPart[], kind: "added" | "removed") => parts.filter((p) => p[kind]).map((p) => p.value.trim());
const side = (parts: TextPart[], skip: "added" | "removed") =>
  parts.filter((p) => !p[skip]).map((p) => p.value).join("").replace(/\s+/g, " ").trim();

function check(name: string, run: () => void) {
  run();
  console.log(`ok  ${name}`);
}

check("figures are single tokens", () => {
  for (const figure of ["5.99%", "24.99%", "$40,000", "$199", "$1,234.50", "0%", "$10k", "36"]) {
    assert.deepEqual(tokenize(figure), [figure]);
  }
  assert.deepEqual(tokenize("from 5.99%."), ["from", " ", "5.99%", "."]);
  assert.deepEqual(tokenize("You're pre-approved!"), ["You're", " ", "pre-approved", "!"]);
  const text = "Rates 5.99%–24.99% APR.\n\nUp to $40,000 (terms apply) 🎉";
  assert.equal(tokenize(text).join(""), text);
});

check("a changed rate is swapped whole", () => {
  const parts = textDiff("Rates from 5.99% APR. Apply now.", "Rates from 7.99% APR. Apply now.");
  assert.deepEqual(changed(parts, "removed"), ["5.99%"]);
  assert.deepEqual(changed(parts, "added"), ["7.99%"]);
});

check("a changed amount is swapped whole", () => {
  const parts = textDiff("Get up to $40,000 today.", "Get up to $35,000 today.");
  assert.deepEqual(changed(parts, "removed"), ["$40,000"]);
  assert.deepEqual(changed(parts, "added"), ["$35,000"]);
});

check("a rewritten sentence shows old then new, without interleaving", () => {
  const before = "Great rates. Only 20 spots left, so apply tonight! Terms apply.";
  const after = "Great rates. Rates run from 7.99% to 24.99% APR over 36 to 60 month terms. Terms apply.";
  const parts = textDiff(before, after);
  assert.deepEqual(changed(parts, "removed"), ["Only 20 spots left, so apply tonight!"]);
  assert.deepEqual(changed(parts, "added"), ["Rates run from 7.99% to 24.99% APR over 36 to 60 month terms."]);
});

check("scattered changes fall back to whole sentences", () => {
  const before = "Get a fast loan with no fees and low rates for everyone today.";
  const after = "Get a personal loan with some fees and fair rates for approved people today.";
  const parts = textDiff(before, after);
  assert.deepEqual(changed(parts, "removed"), [before]);
  assert.deepEqual(changed(parts, "added"), [after]);
});

check("both versions can be read back, and equal texts have no changes", () => {
  const before = "Money worries? Gone by Friday.\nRates from just 5.99%. Only 20 spots left!";
  const after = "Money worries? Check your options.\nRates from 7.99% to 24.99% APR.";
  const parts = textDiff(before, after);
  assert.equal(side(parts, "added"), before.replace(/\s+/g, " "));
  assert.equal(side(parts, "removed"), after.replace(/\s+/g, " "));
  assert.equal(textDiff(before, before).some((p) => p.added || p.removed), false);
  assert.deepEqual(changed(textDiff("", "New."), "added"), ["New."]);
  assert.deepEqual(changed(textDiff("Old.", ""), "removed"), ["Old."]);
});
