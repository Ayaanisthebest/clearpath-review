import { approvalExpiry, buildApprovalRecord, formatApprovalCode } from "../lib/approval";
import { contentHash } from "../lib/content-hash";
import { ruleApplies } from "../lib/rules/select-rules";
import type {
  Asset,
  AssetState,
  AssetUse,
  AssetVersion,
  AuditEvent,
  CheckRun,
  Decision,
  EventDetail,
  EventType,
  Finding,
  FindingOrigin,
  Offer,
  Rule,
  User,
} from "../lib/types";

/** `check_runs.model` for seeded runs. No model produced them, so never reuse them as a cache hit. */
export const SEEDED_MODEL = "seeded-demo";

const DAY_MS = 24 * 60 * 60 * 1000;

export type SeedFinding = {
  rule: string;
  /** Exact words from the ad. Leave out for a pure absence and set `missing`. */
  quote?: string;
  missing?: string;
  reason: string;
  fix?: string;
};

export type SeedWorld = {
  now: Date;
  users: User[];
  offers: Offer[];
  rules: Rule[];
  /** Approval numbers already used, by year. Shared by all stories. */
  approvalSequence: Map<number, number>;
};

/**
 * Builds one ad's full history in memory. Every time is "days ago", and each step
 * writes the same rows the real workflow would, so demo data and live data look alike.
 */
export class SeedStory {
  readonly versions: AssetVersion[] = [];
  readonly checkRuns: CheckRun[] = [];
  readonly findings: Finding[] = [];
  readonly decisions: Decision[] = [];
  readonly events: AuditEvent[] = [];
  readonly asset: Asset;

  constructor(
    private readonly world: SeedWorld,
    meta: AssetUse & {
      id: string;
      title: string;
      submitterId: string;
      offerId: string | null;
      launchInDays: number;
      createdDaysAgo: number;
    },
  ) {
    const submitter = this.user(meta.submitterId);
    const created = this.at(meta.createdDaysAgo);
    this.asset = {
      id: meta.id,
      title: meta.title,
      product: meta.product,
      channel: meta.channel,
      audience: meta.audience,
      placement: meta.placement,
      source: submitter.partnerId ? "affiliate" : "internal",
      partnerId: submitter.partnerId,
      submitterId: submitter.id,
      offerId: meta.offerId,
      launchDate: this.at(-meta.launchInDays).toISOString().slice(0, 10),
      state: "draft",
      risk: "low",
      currentVersionId: "",
      lastReviewedVersionId: null,
      approvedVersionId: null,
      approvalCode: null,
      approvalExpiresAt: null,
      createdAt: created,
      updatedAt: created,
    };
  }

  private at(daysAgo: number): Date {
    return new Date(this.world.now.getTime() - daysAgo * DAY_MS);
  }

  private user(id: string): User {
    const user = this.world.users.find((u) => u.id === id);
    if (!user) throw new Error(`Seed: unknown user ${id}`);
    return user;
  }

  get current(): AssetVersion {
    const version = this.versions.at(-1);
    if (!version) throw new Error(`Seed: ${this.asset.id} has no version yet`);
    return version;
  }

  /** The id a finding on the current version will have, for linking rules and guidance to it. */
  findingId(rule: string): string {
    return `f_${this.asset.id}_${this.current.number}_${rule.toLowerCase()}`;
  }

  private event(type: EventType, actorId: string | null, when: Date, summary: string, detail: EventDetail = {}) {
    this.events.push({
      id: `e_${this.asset.id}_${this.events.length + 1}`,
      assetId: this.asset.id,
      versionId: this.versions.at(-1)?.id ?? null,
      actorId,
      type,
      summary,
      detail,
      createdAt: when,
    });
    this.asset.updatedAt = when;
  }

  private move(allowed: AssetState[], to: AssetState): EventDetail {
    const from = this.asset.state;
    if (!allowed.includes(from)) throw new Error(`Seed: ${this.asset.id} cannot go from ${from} to ${to}`);
    this.asset.state = to;
    return { from, to };
  }

  private addVersion(text: string, authorId: string, when: Date, note: string | null) {
    const number = this.versions.length + 1;
    const offer = this.world.offers.find((o) => o.id === this.asset.offerId);
    this.versions.push({
      id: `v_${this.asset.id}_${number}`,
      assetId: this.asset.id,
      number,
      contentText: text,
      fileMime: null,
      fileData: null,
      contentHash: contentHash(text),
      offerVersion: offer?.version ?? null,
      authorId,
      createdAt: when,
      note,
    });
    this.asset.currentVersionId = this.current.id;
  }

  private addFinding(spec: SeedFinding, origin: FindingOrigin, checkRunId: string | null, when: Date): Finding {
    const rule = this.world.rules.find((r) => r.id === spec.rule);
    if (!rule) throw new Error(`Seed: unknown rule ${spec.rule}`);
    if (!ruleApplies(rule, this.asset)) {
      throw new Error(`Seed: ${spec.rule} does not apply to ${this.asset.id}`);
    }
    const quote = spec.quote ?? "";
    if (!quote && !spec.missing) throw new Error(`Seed: ${this.asset.id} ${spec.rule} needs a quote or a missing element`);
    if (!this.current.contentText.includes(quote)) {
      throw new Error(`Seed: quote not found in ${this.current.id}: "${quote}"`);
    }
    const finding: Finding = {
      id: this.findingId(spec.rule),
      assetId: this.asset.id,
      versionId: this.current.id,
      checkRunId,
      ruleId: spec.rule,
      origin,
      quote,
      missingElement: spec.missing ?? null,
      reason: spec.reason,
      suggestedFix: spec.fix ?? null,
      severity: rule.severity,
      status: "open",
      dismissReason: null,
      carriedFromFindingId: null,
      resolvedBy: null,
      createdAt: when,
      resolvedAt: null,
    };
    this.findings.push(finding);
    return finding;
  }

  /** Adds a version by the submitter, runs its stored check, and carries findings over. */
  version(daysAgo: number, text: string, found: SeedFinding[], note: string | null = null): this {
    const when = this.at(daysAgo);
    const previous = this.versions.at(-1);
    const submitterId = this.asset.submitterId;
    this.addVersion(text, submitterId, when, note);
    const version = this.current;

    if (!previous) {
      this.event("created", submitterId, when, `${this.user(submitterId).name} created this ad`, {
        from: null,
        to: "draft",
      });
    } else {
      this.event("version_created", submitterId, when, `${this.user(submitterId).name} saved version ${version.number}`, {
        number: version.number,
      });
      if (this.asset.state === "approved") {
        const detail = this.move(["approved"], "needs_re_review");
        this.asset.approvedVersionId = null;
        this.asset.approvalCode = null;
        this.asset.approvalExpiresAt = null;
        this.event("reopened", submitterId, when, "The approved ad was edited, so it needs re-review", {
          ...detail,
          reason: "content_edited",
        });
      }
    }

    const checkedAt = new Date(when.getTime() + 20_000);
    const runId = `c_${version.id}`;
    const added = found.map((spec) => {
      const rule = this.world.rules.find((r) => r.id === spec.rule);
      return this.addFinding(spec, rule?.checkKind ?? "ai", runId, checkedAt);
    });

    if (previous) {
      const before = this.findings.filter((f) => f.versionId === previous.id);
      const fixed: string[] = [];
      for (const old of before) {
        const match = added.find((f) => f.ruleId === old.ruleId && f.quote === old.quote);
        if (match) {
          match.carriedFromFindingId = old.id;
        } else if (old.status === "open" || old.status === "agreed") {
          old.status = "fixed_by_submitter";
          old.resolvedBy = submitterId;
          old.resolvedAt = checkedAt;
          fixed.push(old.id);
        }
      }
      if (fixed.length > 0) {
        this.event("finding_fixed", submitterId, checkedAt, `Version ${version.number} fixed ${count(fixed.length, "finding")}`, {
          findingIds: fixed,
        });
      }
    }

    // House rules only apply to checks that ran after the rule was written.
    const checked = this.world.rules
      .filter((rule) => ruleApplies(rule, this.asset) && (rule.type !== "house" || rule.createdAt <= checkedAt))
      .map((rule) => rule.id);
    const flagged = new Set(added.map((f) => f.ruleId));
    for (const id of flagged) {
      if (!checked.includes(id)) throw new Error(`Seed: ${id} was not checked on ${version.id}`);
    }
    const injectionSuspected = flagged.has("SYS-INJECTION");
    this.checkRuns.push({
      id: runId,
      versionId: version.id,
      status: "ok",
      statusReason: null,
      model: SEEDED_MODEL,
      ruleIdsChecked: checked,
      passedRuleIds: checked.filter((id) => !flagged.has(id)),
      injectionSuspected,
      durationMs: 0,
      createdAt: checkedAt,
    });
    this.event(
      "check_completed",
      null,
      checkedAt,
      added.length === 0
        ? `Checked ${checked.length} rules: no known-rule matches`
        : `Checked ${checked.length} rules: ${count(added.length, "finding")}`,
      { checkRunId: runId, status: "ok", findings: added.length, dropped: 0 },
    );

    const partnerOnProbation = this.asset.partnerId === "p_quickcashdeals";
    if (partnerOnProbation || added.some((f) => f.severity === "high")) this.asset.risk = "high";
    else if (added.some((f) => f.severity === "medium")) this.asset.risk = "medium";
    else this.asset.risk = "low";
    return this;
  }

  submit(daysAgo: number): this {
    const detail = this.move(["draft"], "with_compliance");
    const { submitterId } = this.asset;
    this.event("submitted", submitterId, this.at(daysAgo), `${this.user(submitterId).name} submitted version ${this.current.number} to Compliance`, detail);
    return this;
  }

  resubmit(daysAgo: number): this {
    const detail = this.move(["changes_requested"], "with_compliance");
    const { submitterId } = this.asset;
    this.event("resubmitted", submitterId, this.at(daysAgo), `${this.user(submitterId).name} resubmitted the ad as version ${this.current.number}`, detail);
    return this;
  }

  private resolve(rule: string, status: "agreed" | "dismissed", daysAgo: number, reviewerId: string, reason: string | null) {
    const finding = this.findings.find((f) => f.id === this.findingId(rule));
    if (!finding) throw new Error(`Seed: no ${rule} finding on ${this.current.id}`);
    const when = this.at(daysAgo);
    finding.status = status;
    finding.dismissReason = reason;
    finding.resolvedBy = reviewerId;
    finding.resolvedAt = when;
    const name = this.user(reviewerId).name;
    const ruleName = this.world.rules.find((r) => r.id === rule)?.name ?? rule;
    this.event(
      status === "agreed" ? "finding_agreed" : "finding_dismissed",
      reviewerId,
      when,
      status === "agreed" ? `${name} agreed with a finding: ${ruleName}` : `${name} dismissed a finding: ${ruleName}`,
      { findingId: finding.id, ruleId: rule, ...(reason ? { reason } : {}) },
    );
  }

  agree(daysAgo: number, reviewerId: string, ...rules: string[]): this {
    for (const rule of rules) this.resolve(rule, "agreed", daysAgo, reviewerId, null);
    return this;
  }

  dismiss(daysAgo: number, reviewerId: string, rule: string, reason: string): this {
    this.resolve(rule, "dismissed", daysAgo, reviewerId, reason);
    return this;
  }

  /** A finding the reviewer added by hand. It is agreed from the start. */
  reviewerFinding(daysAgo: number, reviewerId: string, spec: SeedFinding): this {
    const when = this.at(daysAgo);
    const finding = this.addFinding(spec, "reviewer", null, when);
    finding.status = "agreed";
    finding.resolvedBy = reviewerId;
    finding.resolvedAt = when;
    const ruleName = this.world.rules.find((r) => r.id === spec.rule)?.name ?? spec.rule;
    this.event("finding_added", reviewerId, when, `${this.user(reviewerId).name} added a finding: ${ruleName}`, {
      findingId: finding.id,
      ruleId: spec.rule,
    });
    return this;
  }

  private decide(kind: Decision["kind"], reviewerId: string, when: Date, extra: Partial<Decision>): Decision {
    const decision: Decision = {
      id: `d_${this.asset.id}_${this.decisions.length + 1}`,
      assetId: this.asset.id,
      versionId: this.current.id,
      reviewerId,
      kind,
      note: null,
      fixText: null,
      fixStatus: null,
      createdAt: when,
      ...extra,
    };
    this.decisions.push(decision);
    this.asset.lastReviewedVersionId = this.current.id;
    return decision;
  }

  private stampApproval(reviewerId: string, when: Date) {
    const year = when.getUTCFullYear();
    const sequence = (this.world.approvalSequence.get(year) ?? 137) + 1;
    this.world.approvalSequence.set(year, sequence);
    const approvalCode = formatApprovalCode(year, sequence);
    this.asset.approvedVersionId = this.current.id;
    this.asset.lastReviewedVersionId = this.current.id;
    this.asset.approvalCode = approvalCode;
    this.asset.approvalExpiresAt = approvalExpiry(when);
    return buildApprovalRecord({
      asset: this.asset,
      version: this.current,
      reviewer: this.user(reviewerId),
      approvalCode,
      approvedAt: when,
    });
  }

  approve(daysAgo: number, reviewerId: string, note: string | null = null): this {
    const when = this.at(daysAgo);
    const detail = this.move(["with_compliance", "needs_re_review"], "approved");
    const decision = this.decide("approve", reviewerId, when, { note });
    const approval = this.stampApproval(reviewerId, when);
    this.event("approved", reviewerId, when, `${this.user(reviewerId).name} approved version ${this.current.number} (${approval.approvalCode})`, {
      ...detail,
      decisionId: decision.id,
      approval,
    });
    return this;
  }

  requestChanges(daysAgo: number, reviewerId: string, note: string): this {
    const when = this.at(daysAgo);
    const detail = this.move(["with_compliance", "needs_re_review"], "changes_requested");
    const decision = this.decide("request_changes", reviewerId, when, { note });
    this.event("changes_requested", reviewerId, when, `${this.user(reviewerId).name} requested changes`, {
      ...detail,
      decisionId: decision.id,
      note,
    });
    return this;
  }

  offerFix(daysAgo: number, reviewerId: string, fixText: string, note: string): this {
    const when = this.at(daysAgo);
    const detail = this.move(["with_compliance", "needs_re_review"], "fix_offered");
    const decision = this.decide("approve_with_fix", reviewerId, when, { note, fixText, fixStatus: "offered" });
    this.event("fix_offered", reviewerId, when, `${this.user(reviewerId).name} approved with a fix, waiting for it to be accepted`, {
      ...detail,
      decisionId: decision.id,
      note,
    });
    return this;
  }

  acceptFix(daysAgo: number): this {
    const when = this.at(daysAgo);
    const detail = this.move(["fix_offered"], "approved");
    const decision = this.decisions.at(-1);
    if (!decision?.fixText) throw new Error(`Seed: ${this.asset.id} has no fix to accept`);
    decision.fixStatus = "accepted";
    this.addVersion(decision.fixText, decision.reviewerId, when, "Reviewer's fix, accepted by the submitter");
    this.asset.risk = "low";
    const approval = this.stampApproval(decision.reviewerId, when);
    const { submitterId } = this.asset;
    this.event("fix_accepted", submitterId, when, `${this.user(submitterId).name} accepted the fix. Version ${this.current.number} is approved (${approval.approvalCode})`, {
      ...detail,
      decisionId: decision.id,
      approval,
    });
    return this;
  }
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
