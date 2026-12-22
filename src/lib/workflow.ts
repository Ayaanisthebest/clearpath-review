import { and, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, ensureDb, type Executor, type Tx } from "@/db";
import * as t from "@/db/schema";
import { approvalCounterKey, approvalExpiry, buildApprovalRecord, formatApprovalCode } from "@/lib/approval";
import { contentHash } from "@/lib/content-hash";
import { canAccessAsset } from "@/lib/access";
import { aiCheckMissing, checkNotFinished, codeCheckFix, describeFinding } from "@/lib/check/fix-check";
import { formatDate } from "@/lib/labels";
import type {
  Asset,
  AssetState,
  AssetUse,
  AssetVersion,
  Decision,
  EventDetail,
  EventType,
  User,
} from "@/lib/types";

/**
 * Every change to an asset's state goes through this file. Each function checks the
 * actor and the current state, updates the asset and writes an event, all in one
 * transaction that locks the asset row, so two people cannot decide at the same time.
 *
 * Rule failures throw WorkflowError, whose message is safe to show to the user. Next
 * hides the message of errors thrown by server actions in production, so catch it in
 * the action and return `error.message`.
 */
export class WorkflowError extends Error {
  override name = "WorkflowError";
}

type Actor = { assetId: string; actorId: string };

/** Writes one audit event. Pass the transaction when you are inside one. */
export async function logEvent(
  input: {
    assetId: string;
    versionId?: string | null;
    /** Null means the system did it. */
    actorId: string | null;
    type: EventType;
    summary: string;
    detail?: EventDetail;
  },
  executor?: Executor,
): Promise<void> {
  if (!executor) await ensureDb();
  await (executor ?? db).insert(t.events).values({
    id: nanoid(12),
    assetId: input.assetId,
    versionId: input.versionId ?? null,
    actorId: input.actorId,
    type: input.type,
    summary: input.summary,
    detail: input.detail ?? {},
    createdAt: new Date(),
  });
}

/**
 * Records that a reviewer opened an ad to review it, once per reviewer per version: the
 * event id is built from both, so a reload adds nothing. Used to time decisions.
 */
export async function logReviewOpened({ assetId, versionId, actorId }: Actor & { versionId: string }): Promise<void> {
  await ensureDb();
  await db
    .insert(t.events)
    .values({
      id: `opened:${versionId}:${actorId}`,
      assetId,
      versionId,
      actorId,
      type: "review_opened",
      summary: "Review opened",
      detail: {},
      createdAt: new Date(),
    })
    .onConflictDoNothing();
}

// Helpers

async function transact<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
  await ensureDb();
  return db.transaction(run);
}

async function loadActor(tx: Tx, actorId: string): Promise<User> {
  const [user] = await tx.select().from(t.users).where(eq(t.users.id, actorId));
  if (!user) throw new WorkflowError("We could not find this user. Switch user and try again.");
  return user;
}

async function lockAsset(tx: Tx, assetId: string): Promise<Asset> {
  const [asset] = await tx.select().from(t.assets).where(eq(t.assets.id, assetId)).for("update");
  if (!asset) throw new WorkflowError("This ad no longer exists. The demo data may have been reset.");
  return asset;
}

async function loadVersion(tx: Tx, versionId: string): Promise<AssetVersion> {
  const [version] = await tx.select().from(t.assetVersions).where(eq(t.assetVersions.id, versionId));
  if (!version) throw new WorkflowError("This version of the ad no longer exists.");
  return version;
}

async function asSubmitter(tx: Tx, { assetId, actorId }: Actor) {
  const actor = await loadActor(tx, actorId);
  const asset = await lockAsset(tx, assetId);
  if (actor.role === "reviewer" || !canAccessAsset(actor, asset)) {
    throw new WorkflowError("Only the person who submitted this ad can do that. Switch user to continue.");
  }
  return { actor, asset };
}

async function asReviewer(tx: Tx, { assetId, actorId }: Actor) {
  const actor = await loadActor(tx, actorId);
  const asset = await lockAsset(tx, assetId);
  if (actor.role !== "reviewer") {
    throw new WorkflowError("Only a reviewer can do that. Switch to the reviewer to continue.");
  }
  return { actor, asset };
}

function requireState(asset: Asset, allowed: AssetState[], message: string) {
  if (!allowed.includes(asset.state)) throw new WorkflowError(message);
}

async function updateAsset(tx: Tx, assetId: string, values: Partial<Asset>): Promise<Asset> {
  const [asset] = await tx
    .update(t.assets)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(t.assets.id, assetId))
    .returning();
  return asset;
}

const FILE_FIX = "A text fix leaves the image or PDF unchanged, so it can't be approved this way.";
const NOT_IN_REVIEW = "This ad is not waiting for a review. It may already have been decided.";
const NO_APPROVAL = { approvedVersionId: null, approvalCode: null, approvalExpiresAt: null };

async function insertVersion(
  tx: Tx,
  asset: Asset,
  input: {
    number: number;
    contentText: string;
    fileMime: string | null;
    fileData: string | null;
    authorId: string;
    note: string | null;
  },
): Promise<AssetVersion> {
  let offerVersion: number | null = null;
  if (asset.offerId) {
    const [offer] = await tx.select().from(t.offers).where(eq(t.offers.id, asset.offerId));
    offerVersion = offer?.version ?? null;
  }
  const [version] = await tx
    .insert(t.assetVersions)
    .values({
      id: nanoid(12),
      assetId: asset.id,
      ...input,
      contentHash: contentHash(input.contentText, input.fileData),
      offerVersion,
      createdAt: new Date(),
    })
    .returning();
  return version;
}

/** Next approval number for the year. The counter row makes this safe under concurrency. */
async function nextApprovalCode(tx: Tx, year: number): Promise<string> {
  const [row] = await tx
    .insert(t.usageCounters)
    .values({ key: approvalCounterKey(year), count: 1 })
    .onConflictDoUpdate({ target: t.usageCounters.key, set: { count: sql`${t.usageCounters.count} + 1` } })
    .returning();
  return formatApprovalCode(year, row.count);
}

async function stampApproval(tx: Tx, asset: Asset, version: AssetVersion, reviewer: User) {
  const approvedAt = new Date();
  const approvalCode = await nextApprovalCode(tx, approvedAt.getUTCFullYear());
  const updated = await updateAsset(tx, asset.id, {
    state: "approved",
    currentVersionId: version.id,
    lastReviewedVersionId: version.id,
    approvedVersionId: version.id,
    approvalCode,
    approvalExpiresAt: approvalExpiry(approvedAt),
  });
  const approval = buildApprovalRecord({ asset, version, reviewer, approvalCode, approvedAt });
  return { asset: updated, approval };
}

async function insertDecision(
  tx: Tx,
  input: Pick<Decision, "assetId" | "versionId" | "reviewerId" | "kind"> & Partial<Decision>,
): Promise<Decision> {
  const [decision] = await tx
    .insert(t.decisions)
    .values({ id: nanoid(12), createdAt: new Date(), ...input })
    .returning();
  return decision;
}

async function countFindings(tx: Tx, versionId: string, statuses: ("open" | "agreed")[]): Promise<number> {
  return tx.$count(t.findings, and(eq(t.findings.versionId, versionId), inArray(t.findings.status, statuses)));
}

async function latestOffer(tx: Tx, assetId: string): Promise<Decision> {
  const [decision] = await tx
    .select()
    .from(t.decisions)
    .where(and(eq(t.decisions.assetId, assetId), eq(t.decisions.fixStatus, "offered")))
    .orderBy(desc(t.decisions.createdAt))
    .limit(1);
  if (!decision?.fixText) throw new WorkflowError("There is no fix to accept on this ad.");
  return decision;
}

/** approved → needs_re_review, inside a transaction. */
async function reopen(
  tx: Tx,
  asset: Asset,
  input: { actorId: string | null; versionId: string; summary: string; detail?: EventDetail },
): Promise<Asset> {
  const updated = await updateAsset(tx, asset.id, {
    ...NO_APPROVAL,
    state: "needs_re_review",
    currentVersionId: input.versionId,
  });
  await logEvent(
    {
      assetId: asset.id,
      versionId: input.versionId,
      actorId: input.actorId,
      type: "reopened",
      summary: input.summary,
      detail: { ...input.detail, from: asset.state, to: "needs_re_review", withdrawnApprovalCode: asset.approvalCode },
    },
    tx,
  );
  return updated;
}

// Creating and editing

/** Creates a draft ad with version 1. Run the check on the returned version next. */
export async function createAsset(
  input: AssetUse & {
    actorId: string;
    title: string;
    launchDate: string;
    offerId?: string | null;
    contentText: string;
    fileMime?: string | null;
    fileData?: string | null;
  },
): Promise<{ asset: Asset; version: AssetVersion }> {
  return transact(async (tx) => {
    const actor = await loadActor(tx, input.actorId);
    if (actor.role === "reviewer") {
      throw new WorkflowError("Reviewers don't submit ads. Switch to a marketer or affiliate to continue.");
    }
    if (!input.contentText.trim() && !input.fileData) {
      throw new WorkflowError("Add the ad text or an image first.");
    }
    const now = new Date();
    const [draft] = await tx
      .insert(t.assets)
      .values({
        id: nanoid(12),
        title: input.title,
        product: input.product,
        channel: input.channel,
        audience: input.audience,
        placement: input.placement,
        source: actor.role === "affiliate" ? "affiliate" : "internal",
        partnerId: actor.partnerId,
        submitterId: actor.id,
        offerId: input.offerId || null,
        launchDate: input.launchDate,
        currentVersionId: "",
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const version = await insertVersion(tx, draft, {
      number: 1,
      contentText: input.contentText,
      fileMime: input.fileMime ?? null,
      fileData: input.fileData ?? null,
      authorId: actor.id,
      note: null,
    });
    const asset = await updateAsset(tx, draft.id, { currentVersionId: version.id });
    await logEvent(
      {
        assetId: asset.id,
        versionId: version.id,
        actorId: actor.id,
        type: "created",
        summary: `${actor.name} created this ad`,
        detail: { from: null, to: "draft" },
      },
      tx,
    );
    return { asset, version };
  });
}

/**
 * Saves an edit by the submitter as a new version. Run the check on it next.
 * Allowed in draft, changes_requested and fix_offered (the state stays the same) and in
 * approved (the approval is withdrawn and the ad moves to needs_re_review).
 * The uploaded file is kept unless you pass `fileData`; pass null to remove it.
 * If nothing changed, the current version is returned with `created: false`.
 */
export async function createVersion(
  input: Actor & {
    contentText: string;
    fileMime?: string | null;
    fileData?: string | null;
    note?: string | null;
  },
): Promise<{ asset: Asset; version: AssetVersion; created: boolean }> {
  return transact(async (tx) => {
    const { actor, asset } = await asSubmitter(tx, input);
    requireState(
      asset,
      ["draft", "changes_requested", "fix_offered", "approved"],
      "Compliance is reviewing this ad, so it can't be edited right now.",
    );
    const current = await loadVersion(tx, asset.currentVersionId);
    const keepFile = input.fileData === undefined;
    const fileData = keepFile ? current.fileData : (input.fileData ?? null);
    const fileMime = keepFile ? current.fileMime : (input.fileMime ?? null);
    if (!input.contentText.trim() && !fileData) throw new WorkflowError("The ad can't be empty.");
    if (contentHash(input.contentText, fileData) === current.contentHash) {
      return { asset, version: current, created: false };
    }

    const version = await insertVersion(tx, asset, {
      number: current.number + 1,
      contentText: input.contentText,
      fileMime,
      fileData,
      authorId: actor.id,
      note: input.note ?? null,
    });
    await logEvent(
      {
        assetId: asset.id,
        versionId: version.id,
        actorId: actor.id,
        type: "version_created",
        summary: `${actor.name} saved version ${version.number}`,
        detail: { number: version.number },
      },
      tx,
    );
    const updated =
      asset.state === "approved"
        ? await reopen(tx, asset, {
            actorId: actor.id,
            versionId: version.id,
            summary: "The approved ad was edited, so it needs re-review",
            detail: { reason: "content_edited" },
          })
        : await updateAsset(tx, asset.id, { currentVersionId: version.id });
    return { asset: updated, version, created: true };
  });
}

/** Changes the title or launch date. Neither is part of an approval, so the state stays the same. */
export async function updateAssetDetails(
  input: Actor & { title?: string; launchDate?: string },
): Promise<Asset> {
  return transact(async (tx) => {
    const { actor, asset } = await asSubmitter(tx, input);
    const title = input.title?.trim() ?? asset.title;
    const launchDate = input.launchDate ?? asset.launchDate;
    if (!title) throw new WorkflowError("Give the ad a title.");
    const changes = [
      title === asset.title ? null : `renamed the ad to “${title}”`,
      launchDate === asset.launchDate ? null : `moved the launch date to ${formatDate(launchDate)}`,
    ].filter(Boolean);
    if (changes.length === 0) return asset;

    const updated = await updateAsset(tx, asset.id, { title, launchDate });
    await logEvent(
      {
        assetId: asset.id,
        versionId: asset.currentVersionId,
        actorId: actor.id,
        type: "details_changed",
        summary: `${actor.name} ${changes.join(" and ")}`,
        detail: {
          before: { title: asset.title, launchDate: asset.launchDate },
          after: { title, launchDate },
        },
      },
      tx,
    );
    return updated;
  });
}

const USE_NAMES = {
  product: "product",
  channel: "channel",
  audience: "audience",
  placement: "placement",
  offerId: "linked offer",
} as const;

/**
 * Changes what the ad is used for, including the linked offer. An approval only covers
 * one use, so changing an approved ad moves it to needs_re_review. So does changing one
 * with a fix waiting: the reviewer's wording was judged for the old use, and is withdrawn.
 * Rules depend on the use: run the check on `currentVersionId` next.
 */
export async function updateAssetUse(
  input: Actor & Partial<AssetUse> & { offerId?: string | null },
): Promise<Asset> {
  return transact(async (tx) => {
    const { actor, asset } = await asSubmitter(tx, input);
    requireState(
      asset,
      ["draft", "changes_requested", "fix_offered", "approved"],
      "Compliance is reviewing this ad, so only its title and launch date can change right now.",
    );
    const next = {
      product: input.product ?? asset.product,
      channel: input.channel ?? asset.channel,
      audience: input.audience ?? asset.audience,
      placement: input.placement ?? asset.placement,
      offerId: input.offerId === undefined ? asset.offerId : input.offerId || null,
    };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((key) => next[key] !== asset[key]);
    if (changed.length === 0) return asset;
    if (next.offerId) {
      const [offer] = await tx.select().from(t.offers).where(eq(t.offers.id, next.offerId));
      if (offer?.product !== next.product) {
        throw new WorkflowError("That offer is for a different product. Choose another offer, or none.");
      }
    }

    const updated = await updateAsset(tx, asset.id, next);
    const names = changed.map((key) => USE_NAMES[key]).join(", ");
    await logEvent(
      {
        assetId: asset.id,
        versionId: asset.currentVersionId,
        actorId: actor.id,
        type: "use_changed",
        summary: `${actor.name} changed the ${names}`,
        detail: {
          before: Object.fromEntries(changed.map((key) => [key, asset[key]])),
          after: Object.fromEntries(changed.map((key) => [key, next[key]])),
        },
      },
      tx,
    );
    if (asset.state === "approved") {
      return reopen(tx, asset, {
        actorId: actor.id,
        versionId: asset.currentVersionId,
        summary: `The approved ad's ${names} changed, so it needs re-review`,
        detail: { reason: "use_changed" },
      });
    }
    if (asset.state !== "fix_offered") return updated;

    const decision = await latestOffer(tx, asset.id);
    await tx.update(t.decisions).set({ fixStatus: "withdrawn" }).where(eq(t.decisions.id, decision.id));
    const reopened = await updateAsset(tx, asset.id, { state: "needs_re_review" });
    await logEvent(
      {
        assetId: asset.id,
        versionId: asset.currentVersionId,
        actorId: actor.id,
        type: "reopened",
        summary: `The ad's ${names} changed while a fix was waiting, so the fix was withdrawn`,
        detail: { reason: "use_changed", from: asset.state, to: "needs_re_review", decisionId: decision.id },
      },
      tx,
    );
    return reopened;
  });
}

// Submitter transitions

/** draft → with_compliance. Submitting with open findings is allowed. */
export async function submitAsset(input: Actor): Promise<Asset> {
  return transact(async (tx) => {
    const { actor, asset } = await asSubmitter(tx, input);
    requireState(asset, ["draft"], "This ad has already been submitted.");
    const version = await loadVersion(tx, asset.currentVersionId);
    const updated = await updateAsset(tx, asset.id, { state: "with_compliance" });
    await logEvent(
      {
        assetId: asset.id,
        versionId: version.id,
        actorId: actor.id,
        type: "submitted",
        summary: `${actor.name} submitted version ${version.number} to Compliance`,
        detail: { from: asset.state, to: "with_compliance" },
      },
      tx,
    );
    return updated;
  });
}

/** True if the use was changed after the reviewer's last decision. That counts as a change to resubmit. */
async function useChangedSinceDecision(tx: Tx, assetId: string): Promise<boolean> {
  const [decision] = await tx
    .select({ createdAt: t.decisions.createdAt })
    .from(t.decisions)
    .where(eq(t.decisions.assetId, assetId))
    .orderBy(desc(t.decisions.createdAt))
    .limit(1);
  if (!decision) return false;
  const changes = await tx.$count(
    t.events,
    and(eq(t.events.assetId, assetId), eq(t.events.type, "use_changed"), gt(t.events.createdAt, decision.createdAt)),
  );
  return changes > 0;
}

/**
 * changes_requested → with_compliance. Needs a version newer than the one reviewed (call
 * createVersion first), or a changed use.
 */
export async function resubmit(input: Actor): Promise<Asset> {
  return transact(async (tx) => {
    const { actor, asset } = await asSubmitter(tx, input);
    requireState(asset, ["changes_requested"], "This ad is not waiting for changes.");
    if (asset.currentVersionId === asset.lastReviewedVersionId && !(await useChangedSinceDecision(tx, asset.id))) {
      throw new WorkflowError("Edit the ad before you resubmit it. This is the version the reviewer sent back.");
    }
    const version = await loadVersion(tx, asset.currentVersionId);
    const updated = await updateAsset(tx, asset.id, { state: "with_compliance" });
    await logEvent(
      {
        assetId: asset.id,
        versionId: version.id,
        actorId: actor.id,
        type: "resubmitted",
        summary: `${actor.name} resubmitted the ad as version ${version.number}`,
        detail: { from: asset.state, to: "with_compliance" },
      },
      tx,
    );
    return updated;
  });
}

/**
 * fix_offered → approved. Creates a version from the reviewer's text, authored by the
 * reviewer, and approves it. That version has no check run and no findings.
 */
export async function acceptFix(input: Actor): Promise<{ asset: Asset; version: AssetVersion }> {
  return transact(async (tx) => {
    const { actor, asset } = await asSubmitter(tx, input);
    requireState(asset, ["fix_offered"], "There is no fix to accept on this ad.");
    const decision = await latestOffer(tx, asset.id);
    const reviewer = await loadActor(tx, decision.reviewerId);
    // Build on the version the reviewer saw. The submitter may have saved edits since.
    const reviewed = await loadVersion(tx, decision.versionId);
    if (reviewed.fileData) throw new WorkflowError(`${FILE_FIX} Save your own version with new artwork instead.`);
    const current = await loadVersion(tx, asset.currentVersionId);
    const version = await insertVersion(tx, asset, {
      number: current.number + 1,
      contentText: decision.fixText ?? "",
      fileMime: reviewed.fileMime,
      fileData: reviewed.fileData,
      authorId: reviewer.id,
      note: "Reviewer's fix, accepted by the submitter",
    });
    await tx.update(t.decisions).set({ fixStatus: "accepted" }).where(eq(t.decisions.id, decision.id));
    await updateAsset(tx, asset.id, { risk: "low" });
    const { asset: updated, approval } = await stampApproval(tx, asset, version, reviewer);
    await logEvent(
      {
        assetId: asset.id,
        versionId: version.id,
        actorId: actor.id,
        type: "fix_accepted",
        summary: `${actor.name} accepted the fix. Version ${version.number} is approved (${approval.approvalCode})`,
        detail: { from: asset.state, to: "approved", decisionId: decision.id, approval },
      },
      tx,
    );
    return { asset: updated, version };
  });
}

/**
 * fix_offered → with_compliance, with the submitter's own edit instead of the fix.
 * Call createVersion first: the current version must be newer than the one reviewed.
 */
export async function declineFix(input: Actor): Promise<Asset> {
  return transact(async (tx) => {
    const { actor, asset } = await asSubmitter(tx, input);
    requireState(asset, ["fix_offered"], "There is no fix to decline on this ad.");
    const decision = await latestOffer(tx, asset.id);
    if (asset.currentVersionId === decision.versionId) {
      throw new WorkflowError("Save your own edit first, or accept the reviewer's fix.");
    }
    const version = await loadVersion(tx, asset.currentVersionId);
    await tx.update(t.decisions).set({ fixStatus: "declined" }).where(eq(t.decisions.id, decision.id));
    const updated = await updateAsset(tx, asset.id, { state: "with_compliance" });
    await logEvent(
      {
        assetId: asset.id,
        versionId: version.id,
        actorId: actor.id,
        type: "fix_declined",
        summary: `${actor.name} declined the fix and submitted version ${version.number}`,
        detail: { from: asset.state, to: "with_compliance", decisionId: decision.id },
      },
      tx,
    );
    return updated;
  });
}

// Reviewer transitions

/** with_compliance or needs_re_review → approved. Every finding must be dismissed or gone first. */
export async function approve(input: Actor & { note?: string | null }): Promise<Asset> {
  return transact(async (tx) => {
    const { actor, asset } = await asReviewer(tx, input);
    requireState(asset, ["with_compliance", "needs_re_review"], NOT_IN_REVIEW);
    if ((await countFindings(tx, asset.currentVersionId, ["open"])) > 0) {
      throw new WorkflowError("Agree with or dismiss every open finding before you approve.");
    }
    if ((await countFindings(tx, asset.currentVersionId, ["agreed"])) > 0) {
      throw new WorkflowError("You agreed with a finding. Approve with a fix or request changes instead.");
    }
    const unfinished = await checkNotFinished(tx, asset.currentVersionId);
    if (unfinished) throw new WorkflowError(unfinished);
    const unread = await aiCheckMissing(tx, asset.currentVersionId);
    if (unread) throw new WorkflowError(unread);
    const version = await loadVersion(tx, asset.currentVersionId);
    const decision = await insertDecision(tx, {
      assetId: asset.id,
      versionId: version.id,
      reviewerId: actor.id,
      kind: "approve",
      note: input.note?.trim() || null,
    });
    const { asset: updated, approval } = await stampApproval(tx, asset, version, actor);
    await logEvent(
      {
        assetId: asset.id,
        versionId: version.id,
        actorId: actor.id,
        type: "approved",
        summary: `${actor.name} approved version ${version.number} (${approval.approvalCode})`,
        detail: { from: asset.state, to: "approved", decisionId: decision.id, note: decision.note, approval },
      },
      tx,
    );
    return updated;
  });
}

/** with_compliance or needs_re_review → fix_offered. `fixText` is the full proposed ad text. */
export async function approveWithFix(input: Actor & { fixText: string; note?: string | null }): Promise<Asset> {
  return transact(async (tx) => {
    const { actor, asset } = await asReviewer(tx, input);
    requireState(asset, ["with_compliance", "needs_re_review"], NOT_IN_REVIEW);
    const version = await loadVersion(tx, asset.currentVersionId);
    if (version.fileData) throw new WorkflowError(FILE_FIX);
    const unfinished = await checkNotFinished(tx, version.id);
    if (unfinished) throw new WorkflowError(unfinished);
    if (!input.fixText.trim()) throw new WorkflowError("The fixed ad text can't be empty.");
    if (contentHash(input.fixText) === contentHash(version.contentText)) {
      throw new WorkflowError("The fix is the same as the current ad. Change the text, or use another decision.");
    }
    const blocking = (await codeCheckFix(tx, asset, version.id, input.fixText)).filter((f) => f.severity === "high");
    if (blocking.length > 0) {
      throw new WorkflowError(`The fixed text still breaks a rule. ${blocking.map(describeFinding).join("; ")}.`);
    }
    const decision = await insertDecision(tx, {
      assetId: asset.id,
      versionId: version.id,
      reviewerId: actor.id,
      kind: "approve_with_fix",
      note: input.note?.trim() || null,
      fixText: input.fixText,
      fixStatus: "offered",
    });
    const updated = await updateAsset(tx, asset.id, { state: "fix_offered", lastReviewedVersionId: version.id });
    await logEvent(
      {
        assetId: asset.id,
        versionId: version.id,
        actorId: actor.id,
        type: "fix_offered",
        summary: `${actor.name} approved with a fix, waiting for it to be accepted`,
        detail: { from: asset.state, to: "fix_offered", decisionId: decision.id, note: decision.note },
      },
      tx,
    );
    return updated;
  });
}

/** with_compliance or needs_re_review → changes_requested. Needs a note, or at least one agreed finding. */
export async function requestChanges(input: Actor & { note?: string | null }): Promise<Asset> {
  return transact(async (tx) => {
    const { actor, asset } = await asReviewer(tx, input);
    requireState(asset, ["with_compliance", "needs_re_review"], NOT_IN_REVIEW);
    const note = input.note?.trim() || null;
    if (!note && (await countFindings(tx, asset.currentVersionId, ["agreed"])) === 0) {
      throw new WorkflowError("Say what needs to change: add a note or agree with a finding.");
    }
    const decision = await insertDecision(tx, {
      assetId: asset.id,
      versionId: asset.currentVersionId,
      reviewerId: actor.id,
      kind: "request_changes",
      note,
    });
    const updated = await updateAsset(tx, asset.id, {
      state: "changes_requested",
      lastReviewedVersionId: asset.currentVersionId,
    });
    await logEvent(
      {
        assetId: asset.id,
        versionId: asset.currentVersionId,
        actorId: actor.id,
        type: "changes_requested",
        summary: `${actor.name} requested changes`,
        detail: { from: asset.state, to: "changes_requested", decisionId: decision.id, note },
      },
      tx,
    );
    return updated;
  });
}

/**
 * approved → needs_re_review without a content edit, for example when the linked offer
 * changed. `summary` is shown in the history. `actorId` null means the system did it.
 */
export async function reopenForReReview(input: {
  assetId: string;
  actorId: string | null;
  summary: string;
  detail?: EventDetail;
}): Promise<Asset> {
  return transact(async (tx) => {
    if (input.actorId) await loadActor(tx, input.actorId);
    const asset = await lockAsset(tx, input.assetId);
    requireState(asset, ["approved"], "Only an approved ad can be sent back for re-review.");
    return reopen(tx, asset, {
      actorId: input.actorId,
      versionId: asset.currentVersionId,
      summary: input.summary,
      detail: input.detail,
    });
  });
}

/**
 * approved → needs_re_review for every approval whose expiry date has passed. Pages call
 * this before they load, so there is no background job. Each ad is checked again under a
 * row lock, so it is reopened once however many requests arrive together.
 */
export async function expireApprovals(now: Date = new Date()): Promise<number> {
  await ensureDb();
  const lapsed = and(eq(t.assets.state, "approved"), lte(t.assets.approvalExpiresAt, now));
  const due = await db.select({ id: t.assets.id }).from(t.assets).where(lapsed);
  let expired = 0;
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      const [asset] = await tx.select().from(t.assets).where(eq(t.assets.id, id)).for("update");
      // Someone else may have reopened it while we waited for the lock.
      if (asset?.state !== "approved" || !asset.approvalExpiresAt || asset.approvalExpiresAt > now) return;
      await reopen(tx, asset, {
        actorId: null,
        versionId: asset.currentVersionId,
        summary: `Approval expired on ${formatDate(asset.approvalExpiresAt)}`,
        detail: { reason: "approval_expired", expiredAt: asset.approvalExpiresAt.toISOString() },
      });
      expired += 1;
    });
  }
  return expired;
}

/**
 * fix_offered → needs_re_review, because what the offered wording was judged against has
 * changed. The fix is marked withdrawn, so it can no longer be accepted. An edit the
 * submitter saved while the fix was waiting stays as the current version, and is what
 * the reviewer sees. Run the check on `currentVersionId` next.
 */
export async function withdrawOfferedFix(input: {
  assetId: string;
  actorId: string | null;
  summary: string;
  detail?: EventDetail;
}): Promise<Asset> {
  return transact(async (tx) => {
    if (input.actorId) await loadActor(tx, input.actorId);
    const asset = await lockAsset(tx, input.assetId);
    requireState(asset, ["fix_offered"], "There is no fix waiting on this ad.");
    const decision = await latestOffer(tx, asset.id);
    await tx.update(t.decisions).set({ fixStatus: "withdrawn" }).where(eq(t.decisions.id, decision.id));
    const updated = await updateAsset(tx, asset.id, { state: "needs_re_review" });
    await logEvent(
      {
        assetId: asset.id,
        versionId: asset.currentVersionId,
        actorId: input.actorId,
        type: "reopened",
        summary: input.summary,
        detail: { ...input.detail, from: asset.state, to: "needs_re_review", decisionId: decision.id },
      },
      tx,
    );
    return updated;
  });
}
