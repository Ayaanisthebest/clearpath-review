import Link from "next/link";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge, SeverityBadge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ensureDb } from "@/db";
import { checkedByBoth } from "@/lib/check/checkers";
import { CHANNEL_LABELS, CHECK_KIND_LABELS, formatDate, PRODUCT_LABELS, RULE_TYPE_LABELS } from "@/lib/labels";
import { getRulesWithUsage, type GuidanceEntry, type RuleWithUsage } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { ActiveToggle, GuidanceForm, HouseRuleForm } from "./forms";

export const metadata = { title: "Rulebook" };

function appliesTo(rule: RuleWithUsage): string {
  const products = rule.products.length ? rule.products.map((p) => PRODUCT_LABELS[p]).join(", ") : "All products";
  const channels = rule.channels.length ? rule.channels.map((c) => CHANNEL_LABELS[c]).join(", ") : "all channels";
  return `${products}; ${channels}${rule.appliesToSource === "affiliate" ? "; affiliate ads only" : ""}`;
}

/** Some rules cite a regulation but ask for more than it does. They must not read as law. */
function PolicyBadge({ rule }: { rule: RuleWithUsage }) {
  return rule.sourceCitation.startsWith("ClearPath policy") ? <Badge tone="accent">Company policy</Badge> : null;
}

/** Who added something, when, and from which ad. Only reviewers get the ad, which may be another partner's. */
function Provenance({
  name,
  at,
  fromAsset,
  canEdit,
}: {
  name: string | null;
  at: Date;
  fromAsset: { id: string; title: string } | null;
  canEdit: boolean;
}) {
  return (
    <p className="text-sm text-muted">
      Added by {name ?? "an unknown user"} on {formatDate(at)}
      {canEdit && fromAsset ? (
        <>
          , from the ad{" "}
          <Link href={`/review/${fromAsset.id}`} className="text-accent underline">
            {fromAsset.title}
          </Link>
        </>
      ) : null}
    </p>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-ink">{children}</dd>
    </div>
  );
}

function Disclosure({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details>
      <summary className="text-sm font-medium text-accent">{summary}</summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

function Guidance({ entry, canEdit }: { entry: GuidanceEntry; canEdit: boolean }) {
  return (
    <li className="space-y-2 rounded-md bg-subtle px-3 py-3">
      <p className={entry.active ? "text-sm text-ink" : "text-sm text-muted line-through"}>{entry.text}</p>
      <Provenance name={entry.createdByName} at={entry.createdAt} fromAsset={entry.fromAsset} canEdit={canEdit} />
      {canEdit ? (
        <>
          <ActiveToggle kind="guidance" id={entry.id} active={entry.active} subject="this guidance" />
          <Disclosure summary="Edit guidance">
            <GuidanceForm id={entry.id} text={entry.text} />
          </Disclosure>
        </>
      ) : entry.active ? null : (
        <p className="text-sm text-muted">Switched off</p>
      )}
    </li>
  );
}

/** What marketers and affiliates see. Examples, guidance and dismiss rates can quote another partner's ad. */
function PublicRuleRow({ rule }: { rule: RuleWithUsage }) {
  return (
    <li id={rule.id} className="scroll-mt-4">
      <Card className="space-y-2 px-5 py-4">
        <h3 className="text-base font-semibold text-ink">{rule.name}</h3>
        <PolicyBadge rule={rule} />
        <p className="max-w-prose text-sm text-muted">{rule.description}</p>
        <p className="text-sm text-ink">
          Source:{" "}
          {rule.sourceUrl ? (
            <a href={rule.sourceUrl} target="_blank" rel="noreferrer" className="text-accent underline">
              {rule.sourceCitation}
            </a>
          ) : (
            rule.sourceCitation
          )}
        </p>
        {rule.active ? null : <Badge>Switched off</Badge>}
      </Card>
    </li>
  );
}

function RuleRow({ rule, canEdit }: { rule: RuleWithUsage; canEdit: boolean }) {
  return (
    <li id={rule.id} className="scroll-mt-4">
      <Card className="space-y-4 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-ink">{rule.name}</h3>
            <div className="mt-1.5 flex flex-wrap gap-2">
              <SeverityBadge severity={rule.severity} />
              <Badge>{checkedByBoth(rule.id) ? "Checked by code and AI" : CHECK_KIND_LABELS[rule.checkKind]}</Badge>
              {rule.type === "regulation" ? null : <Badge tone="accent">{RULE_TYPE_LABELS[rule.type]}</Badge>}
              <PolicyBadge rule={rule} />
            </div>
          </div>
          {rule.type === "system" ? (
            <div className="max-w-xs text-right">
              <Badge tone="positive">Always on</Badge>
              <p className="mt-1 text-xs text-muted">
                It catches text that tries to steer the check itself, so it can&apos;t be switched off.
              </p>
            </div>
          ) : canEdit ? (
            <ActiveToggle kind="rule" id={rule.id} active={rule.active} subject={rule.name} />
          ) : (
            <Badge tone={rule.active ? "positive" : "neutral"}>{rule.active ? "Active" : "Switched off"}</Badge>
          )}
        </div>

        <p className="max-w-prose text-sm text-muted">{rule.requirement}</p>

        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-[2fr_2fr_1fr_1fr]">
          <Fact label="Applies to">{appliesTo(rule)}</Fact>
          <Fact label="Source">
            {rule.sourceUrl ? (
              <a href={rule.sourceUrl} target="_blank" rel="noreferrer" className="text-accent underline">
                {rule.sourceCitation}
              </a>
            ) : (
              rule.sourceCitation
            )}
            {rule.statusNote ? <p className="mt-1 text-sm text-medium">{rule.statusNote}</p> : null}
          </Fact>
          <Fact label="Times flagged">
            <span className="tabular-nums">{rule.timesFlagged}</span>
          </Fact>
          <Fact label="Dismiss rate">
            <span className="tabular-nums">
              {rule.dismissRate === null ? "Not flagged yet" : `${Math.round(rule.dismissRate * 100)}%`}
            </span>
          </Fact>
        </dl>

        {rule.type === "house" ? (
          <Provenance name={rule.createdByName} at={rule.createdAt} fromAsset={rule.fromAsset} canEdit={canEdit} />
        ) : null}

        {rule.badExample || rule.goodExample ? (
          <Disclosure summary="Examples">
            <dl className="space-y-2">
              {rule.badExample ? <Fact label="Not allowed">{rule.badExample}</Fact> : null}
              {rule.goodExample ? <Fact label="Allowed">{rule.goodExample}</Fact> : null}
            </dl>
          </Disclosure>
        ) : null}

        {rule.guidance.length ? (
          <div>
            <h4 className="text-sm font-medium text-ink">Team guidance</h4>
            <p className="text-sm text-muted">
              {rule.checkKind === "code"
                ? "Shown on this rule's new findings. It does not change what gets flagged."
                : "Given to the AI check with this rule."}
            </p>
            <ul className="mt-2 space-y-2">
              {rule.guidance.map((entry) => (
                <Guidance key={entry.id} entry={entry} canEdit={canEdit} />
              ))}
            </ul>
          </div>
        ) : null}

        {canEdit && rule.type === "house" ? (
          <Disclosure summary="Edit rule">
            <HouseRuleForm rule={rule} />
          </Disclosure>
        ) : null}
      </Card>
    </li>
  );
}

export default async function RulesPage() {
  await ensureDb();
  const user = await getCurrentUser();
  const canEdit = user.role === "reviewer";
  const rules = await getRulesWithUsage();
  const house = rules.filter((rule) => rule.type === "house");
  const regulations = rules.filter((rule) => rule.type !== "house");
  return (
    <>
      <PageHeader
        title="Rulebook"
        description={
          canEdit
            ? "Every finding points to one of these rules. Switch rules on or off, or add your own."
            : "Every finding points to one of these rules. Only Compliance can change them."
        }
      />
      <nav aria-label="Rulebook sections" className="mb-6 flex flex-wrap gap-4 text-sm">
        <a href="#regulations" className="text-accent underline">
          Regulations and policy ({regulations.length})
        </a>
        <a href="#house-rules" className="text-accent underline">
          ClearPath house rules ({house.length})
        </a>
      </nav>

      <section id="regulations" className="scroll-mt-4">
        <h2 className="mb-3 text-lg font-semibold text-ink">Regulations and policy</h2>
        <ul className="space-y-3">
          {regulations.map((rule) => (
            canEdit ? <RuleRow key={rule.id} rule={rule} canEdit /> : <PublicRuleRow key={rule.id} rule={rule} />
          ))}
        </ul>
      </section>

      <section id="house-rules" className="mt-8 scroll-mt-4">
        <h2 className="mb-3 text-lg font-semibold text-ink">ClearPath house rules</h2>
        {canEdit ? (
          <Card className="mb-3 px-5 py-4">
            <Disclosure summary="Add house rule">
              <HouseRuleForm />
            </Disclosure>
          </Card>
        ) : null}
        {house.length === 0 ? (
          <EmptyState title="No house rules yet">
            {canEdit
              ? "Use Add house rule above, or save one while you review an ad."
              : "Compliance has not added any rules of its own."}
          </EmptyState>
        ) : (
          <ul className="space-y-3">
            {house.map((rule) => (
              canEdit ? <RuleRow key={rule.id} rule={rule} canEdit /> : <PublicRuleRow key={rule.id} rule={rule} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
