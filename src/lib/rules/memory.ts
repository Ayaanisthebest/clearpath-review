import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, ensureDb } from "@/db";
import * as t from "@/db/schema";
import { INJECTION_PATTERNS } from "@/lib/check/code-rules";
import { normalise } from "@/lib/check/text";
import {
  CHANNELS,
  PRODUCTS,
  SEVERITIES,
  type Channel,
  type Product,
  type RuleSourceScope,
  type Severity,
} from "@/lib/types";
import { WorkflowError } from "@/lib/workflow";

/**
 * The team's memory: house rules and guidance on existing rules. Regulation and system
 * rules can only be switched on or off. These functions write no events.
 *
 * Failures throw WorkflowError, whose message is safe to show to the user.
 */

type HouseRuleText = {
  name: string;
  requirement: string;
  description?: string;
  /** Empty means every product. */
  products: string[];
  /** Empty means every channel. */
  channels: string[];
  appliesToSource: RuleSourceScope;
  severity: Severity;
  badExample?: string;
  goodExample?: string;
};

function cleanText(value: string | undefined, label: string, max: number, required = true): string {
  const text = (value ?? "").trim();
  if (required && !text) throw new WorkflowError(`Add ${label}.`);
  if (text.length > max) throw new WorkflowError(`Keep ${label} under ${max} characters.`);
  // This text later goes to the model and to other users, and may be an ad's own words.
  const plain = normalise(text, { flat: true }).text;
  if (INJECTION_PATTERNS.some((pattern) => pattern.test(plain))) {
    throw new WorkflowError(
      `Not saved: ${label} reads as an instruction to an automated checker. Reword it. For ad text like this, use the rule "Text aimed at an automated reviewer".`,
    );
  }
  return text;
}

function pick<T extends string>(values: string[], allowed: readonly T[], label: string): T[] {
  if (values.some((value) => !(allowed as readonly string[]).includes(value))) {
    throw new WorkflowError(`Choose a ${label} from the list.`);
  }
  return allowed.filter((value) => values.includes(value));
}

function ruleValues(input: HouseRuleText) {
  const requirement = cleanText(input.requirement, "what a compliant ad must do", 1000);
  if (!(SEVERITIES as readonly string[]).includes(input.severity)) throw new WorkflowError("Choose a severity.");
  return {
    name: cleanText(input.name, "a rule name", 120),
    requirement,
    description: cleanText(input.description, "the description", 1000, false) || requirement,
    products: pick<Product>(input.products, PRODUCTS, "product"),
    channels: pick<Channel>(input.channels, CHANNELS, "channel"),
    appliesToSource: input.appliesToSource === "affiliate" ? ("affiliate" as const) : ("all" as const),
    severity: input.severity,
    badExample: cleanText(input.badExample, "the bad example", 500, false),
    goodExample: cleanText(input.goodExample, "the good example", 500, false),
  };
}

async function authorName(userId: string): Promise<string> {
  const [user] = await db.select().from(t.users).where(eq(t.users.id, userId));
  if (user?.role !== "reviewer") {
    throw new WorkflowError("Only a reviewer can change the rulebook. Switch to the reviewer to continue.");
  }
  return user.name;
}

function houseRuleId(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "");
  return `HOUSE-${slug || nanoid(6)}`;
}

export async function createHouseRule(
  input: HouseRuleText & { createdBy: string; createdFromFindingId?: string },
): Promise<{ id: string }> {
  await ensureDb();
  const values = ruleValues(input);
  const author = await authorName(input.createdBy);
  const base = houseRuleId(values.name);
  // A second rule with the same name gets -2, -3 and so on. The insert itself decides,
  // so two people saving at once cannot take the same id.
  for (let attempt = 1; ; attempt++) {
    const [row] = await db
      .insert(t.rules)
      .values({
        ...values,
        id: attempt === 1 ? base : `${base}-${attempt < 20 ? attempt : nanoid(6)}`,
        type: "house",
        checkKind: "ai",
        sourceCitation: `ClearPath house rule, added by ${author}`,
        active: true,
        createdBy: input.createdBy,
        createdFromFindingId: input.createdFromFindingId ?? null,
        createdAt: new Date(),
      })
      .onConflictDoNothing({ target: t.rules.id })
      .returning({ id: t.rules.id });
    if (row) return row;
  }
}

export async function updateHouseRule(input: HouseRuleText & { id: string }): Promise<void> {
  await ensureDb();
  const values = ruleValues(input);
  const [rule] = await db.select({ type: t.rules.type }).from(t.rules).where(eq(t.rules.id, input.id));
  if (!rule) throw new WorkflowError("This rule no longer exists. The demo data may have been reset.");
  if (rule.type !== "house") {
    throw new WorkflowError("Only house rules can be edited. Other rules can be switched on or off.");
  }
  await db.update(t.rules).set(values).where(eq(t.rules.id, input.id));
}

export async function setRuleActive(ruleId: string, active: boolean): Promise<void> {
  await ensureDb();
  const [rule] = await db.select({ type: t.rules.type }).from(t.rules).where(eq(t.rules.id, ruleId));
  if (rule?.type === "system" && !active) {
    throw new WorkflowError("System rules are always on. They stop text that tries to steer the check itself.");
  }
  const rows = await db.update(t.rules).set({ active }).where(eq(t.rules.id, ruleId)).returning({ id: t.rules.id });
  if (rows.length === 0) throw new WorkflowError("This rule no longer exists. The demo data may have been reset.");
}

export async function addRuleGuidance(input: {
  ruleId: string;
  text: string;
  createdBy: string;
  createdFromFindingId?: string;
}): Promise<{ id: string }> {
  await ensureDb();
  const text = cleanText(input.text, "the guidance", 1000);
  await authorName(input.createdBy);
  const [rule] = await db.select({ id: t.rules.id }).from(t.rules).where(eq(t.rules.id, input.ruleId));
  if (!rule) throw new WorkflowError("This rule no longer exists. The demo data may have been reset.");
  const [row] = await db
    .insert(t.ruleGuidance)
    .values({
      id: nanoid(12),
      ruleId: input.ruleId,
      text,
      createdBy: input.createdBy,
      createdFromFindingId: input.createdFromFindingId ?? null,
      active: true,
      createdAt: new Date(),
    })
    .returning({ id: t.ruleGuidance.id });
  return row;
}

const NO_GUIDANCE = "This guidance no longer exists. The demo data may have been reset.";

export async function updateGuidance(input: { id: string; text: string }): Promise<void> {
  await ensureDb();
  const text = cleanText(input.text, "the guidance", 1000);
  const rows = await db
    .update(t.ruleGuidance)
    .set({ text })
    .where(eq(t.ruleGuidance.id, input.id))
    .returning({ id: t.ruleGuidance.id });
  if (rows.length === 0) throw new WorkflowError(NO_GUIDANCE);
}

export async function setGuidanceActive(id: string, active: boolean): Promise<void> {
  await ensureDb();
  const rows = await db
    .update(t.ruleGuidance)
    .set({ active })
    .where(eq(t.ruleGuidance.id, id))
    .returning({ id: t.ruleGuidance.id });
  if (rows.length === 0) throw new WorkflowError(NO_GUIDANCE);
}
