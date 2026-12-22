import { and, asc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, ensureDb } from "@/db";
import * as t from "@/db/schema";
import { canAccessAsset } from "@/lib/access";
import { CHANNEL_LABELS, DECISION_LABELS, getStateLabel, PRODUCT_LABELS } from "@/lib/labels";
import type { ApprovalRecord, Asset, Channel, Product, User } from "@/lib/types";

/** The approved-ads library and the CSV exports. Server only. */

// Library

export type LibraryEntry = {
  asset: Asset;
  submitterName: string;
  partnerName: string | null;
  /** The approved wording. */
  text: string;
  hasFile: boolean;
  /** What the approval covers, as recorded when it was given. */
  approval: ApprovalRecord | null;
};

export type LibraryFilter = { q?: string; product?: Product | ""; channel?: Channel | "" };

const INTERNAL = "ClearPath marketing";

/** Every word of the search must appear somewhere in the ad or its approval. */
export function matchesSearch(entry: LibraryEntry, q: string): boolean {
  const { asset } = entry;
  const haystack = [
    asset.title,
    entry.text,
    PRODUCT_LABELS[asset.product],
    CHANNEL_LABELS[asset.channel],
    entry.partnerName ?? INTERNAL,
    asset.approvalCode ?? "",
    asset.audience,
    asset.placement,
  ]
    .join("\n")
    .toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/** The approved ad to start a new one from, or null if this person may not see it or it is not approved. */
export async function getReusableAd(user: User, assetId: string): Promise<LibraryEntry | null> {
  return (await getApprovedLibrary(user)).find((entry) => entry.asset.id === assetId) ?? null;
}

/**
 * The approved ads this person may see (the same rule as the ad page), newest approval first.
 * Call `expireApprovals()` first so lapsed approvals are not listed.
 */
export async function getApprovedLibrary(user: User, filter: LibraryFilter = {}): Promise<LibraryEntry[]> {
  await ensureDb();
  const rows = await db
    .select({
      asset: t.assets,
      submitterName: t.users.name,
      partnerName: t.partners.name,
      text: t.assetVersions.contentText,
      fileMime: t.assetVersions.fileMime,
    })
    .from(t.assets)
    .innerJoin(t.users, eq(t.assets.submitterId, t.users.id))
    .leftJoin(t.partners, eq(t.assets.partnerId, t.partners.id))
    .innerJoin(t.assetVersions, eq(t.assets.approvedVersionId, t.assetVersions.id))
    .where(eq(t.assets.state, "approved"));
  const mine = rows.filter((row) => canAccessAsset(user, row.asset));
  if (mine.length === 0) return [];
  const approvals = await getApprovalRecords(mine.map((row) => row.asset.id));
  return mine
    .map(({ fileMime, ...row }) => ({
      ...row,
      hasFile: fileMime !== null,
      approval: approvals.find((a) => a.approvalCode === row.asset.approvalCode) ?? null,
    }))
    .filter(
      (entry) =>
        (!filter.product || entry.asset.product === filter.product) &&
        (!filter.channel || entry.asset.channel === filter.channel) &&
        matchesSearch(entry, filter.q ?? ""),
    )
    .sort((a, b) => (b.asset.approvalCode ?? "").localeCompare(a.asset.approvalCode ?? ""));
}

async function getApprovalRecords(assetIds: string[]): Promise<ApprovalRecord[]> {
  const events = await db
    .select({ detail: t.events.detail })
    .from(t.events)
    .where(and(inArray(t.events.assetId, assetIds), inArray(t.events.type, ["approved", "fix_accepted"])));
  return events.flatMap((e) => (e.detail.approval as ApprovalRecord | undefined) ?? []);
}

// CSV

/**
 * One quoted CSV cell. A value a spreadsheet would read as a formula gets an apostrophe in
 * front, so `=HYPERLINK(...)` typed into an ad stays text when the file is opened in Excel.
 */
export function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^\s*[=+\-@]|^[\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function csvLine(cells: (string | number | null | undefined)[]): string {
  return `${cells.map(csvCell).join(",")}\r\n`;
}

/** Dates as "2026-12-01 14:03", which Excel reads as a date. UTC, as the column names say. */
function stamp(value: Date | string | null | undefined): string {
  return value ? new Date(value).toISOString().slice(0, 16).replace("T", " ") : "";
}

export const LIBRARY_HEADER = [
  "Approval code",
  "Ad ID",
  "Ad title",
  "Approved version",
  "Product",
  "Channel",
  "Audience",
  "Placement",
  "Partner",
  "Submitter",
  "Approved by",
  "Approved at (UTC)",
  "Expires (UTC)",
  "Approved wording",
  "Has image or PDF",
];

export async function* libraryCsv(user: User): AsyncGenerator<string> {
  // The BOM tells Excel the file is UTF-8.
  yield `\uFEFF${csvLine(LIBRARY_HEADER)}`;
  for (const { asset, approval, ...entry } of await getApprovedLibrary(user)) {
    yield csvLine([
      asset.approvalCode,
      asset.id,
      asset.title,
      approval?.versionNumber,
      PRODUCT_LABELS[approval?.product ?? asset.product],
      CHANNEL_LABELS[approval?.channel ?? asset.channel],
      approval?.audience ?? asset.audience,
      approval?.placement ?? asset.placement,
      entry.partnerName ?? INTERNAL,
      entry.submitterName,
      approval?.reviewerName,
      stamp(approval?.approvedAt),
      stamp(asset.approvalExpiresAt),
      entry.text,
      entry.hasFile ? "Yes" : "No",
    ]);
  }
}

export const REVIEW_LOG_HEADER = [
  "Ad ID",
  "Ad title",
  "Current state",
  "Product",
  "Channel",
  "Submitter",
  "Partner",
  "Version",
  "Reviewer",
  "Decision",
  "Fix status",
  "Decision note",
  "Ad created (UTC)",
  "First submitted (UTC)",
  "Decided at (UTC)",
  "Approval code from this decision",
  "Current approval code",
  "Approval expires (UTC)",
  "Open findings on this version",
  "Open finding rules",
];

const LOG_BATCH = 100;

/**
 * One row per reviewer decision, and one for each ad nobody has decided on yet. Ads are
 * read in batches, so the whole log is never held in memory.
 */
export async function* reviewLogCsv(): AsyncGenerator<string> {
  await ensureDb();
  yield `\uFEFF${csvLine(REVIEW_LOG_HEADER)}`;
  const ids = (await db.select({ id: t.assets.id }).from(t.assets).orderBy(asc(t.assets.createdAt), asc(t.assets.id))).map(
    (row) => row.id,
  );
  const reviewer = alias(t.users, "reviewer");
  for (let start = 0; start < ids.length; start += LOG_BATCH) {
    const batch = ids.slice(start, start + LOG_BATCH);
    const [ads, versions, decisions, findings, events] = await Promise.all([
      db
        .select({ asset: t.assets, submitterName: t.users.name, partnerName: t.partners.name })
        .from(t.assets)
        .innerJoin(t.users, eq(t.assets.submitterId, t.users.id))
        .leftJoin(t.partners, eq(t.assets.partnerId, t.partners.id))
        .where(inArray(t.assets.id, batch))
        .orderBy(asc(t.assets.createdAt), asc(t.assets.id)),
      db
        .select({ id: t.assetVersions.id, number: t.assetVersions.number })
        .from(t.assetVersions)
        .where(inArray(t.assetVersions.assetId, batch)),
      db
        .select({ decision: t.decisions, reviewerName: reviewer.name })
        .from(t.decisions)
        .innerJoin(reviewer, eq(t.decisions.reviewerId, reviewer.id))
        .where(inArray(t.decisions.assetId, batch))
        .orderBy(asc(t.decisions.createdAt)),
      db
        .select({ versionId: t.findings.versionId, ruleId: t.findings.ruleId })
        .from(t.findings)
        .where(and(inArray(t.findings.assetId, batch), inArray(t.findings.status, ["open", "agreed"]))),
      db
        .select({ assetId: t.events.assetId, type: t.events.type, detail: t.events.detail, at: t.events.createdAt })
        .from(t.events)
        .where(and(inArray(t.events.assetId, batch), inArray(t.events.type, ["submitted", "approved", "fix_accepted"])))
        .orderBy(asc(t.events.createdAt)),
    ]);

    for (const { asset, submitterName, partnerName } of ads) {
      const own = decisions.filter((d) => d.decision.assetId === asset.id);
      const history = events.filter((e) => e.assetId === asset.id);
      const submitted = history.find((e) => e.type === "submitted")?.at;
      // The approval a decision led to: the first one after it and before the next decision.
      const issued = (index: number) => {
        const from = own[index].decision.createdAt.getTime() - 1000;
        const to = own[index + 1]?.decision.createdAt.getTime() ?? Infinity;
        const { kind, fixStatus } = own[index].decision;
        if (kind === "request_changes" || (kind === "approve_with_fix" && fixStatus !== "accepted")) return undefined;
        const event = history.find(
          (e) => e.type !== "submitted" && e.at.getTime() >= from && e.at.getTime() < to && e.detail.approval,
        );
        return event?.detail.approval as ApprovalRecord | undefined;
      };
      const rows = own.length ? own : [null];
      for (const [index, row] of rows.entries()) {
        const versionId = row?.decision.versionId ?? asset.currentVersionId;
        const open = findings.filter((f) => f.versionId === versionId);
        yield csvLine([
          asset.id,
          asset.title,
          getStateLabel(asset.state, "reviewer"),
          PRODUCT_LABELS[asset.product],
          CHANNEL_LABELS[asset.channel],
          submitterName,
          partnerName ?? INTERNAL,
          versions.find((v) => v.id === versionId)?.number,
          row?.reviewerName,
          row ? DECISION_LABELS[row.decision.kind] : "",
          row?.decision.fixStatus,
          row?.decision.note,
          stamp(asset.createdAt),
          stamp(submitted),
          stamp(row?.decision.createdAt),
          row ? issued(index)?.approvalCode : "",
          asset.approvalCode,
          stamp(asset.approvalExpiresAt),
          open.length,
          [...new Set(open.map((f) => f.ruleId))].join("; "),
        ]);
      }
    }
  }
}
