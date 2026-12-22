"use client";

import { useState, useTransition, type FormEvent } from "react";
import { addFindingAction } from "@/app/review/actions";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SEVERITY_LABELS } from "@/lib/labels";
import type { Severity } from "@/lib/types";
import type { RuleOption } from "./types";

const NEW_RULE = "new";

export function AddFindingForm({
  assetId,
  versionId,
  initialQuote,
  rules,
  onDone,
}: {
  assetId: string;
  versionId: string;
  initialQuote: string;
  rules: RuleOption[];
  onDone: () => void;
}) {
  const [quote, setQuote] = useState(initialQuote);
  const [missingElement, setMissingElement] = useState("");
  const [ruleId, setRuleId] = useState("");
  const [name, setName] = useState("");
  const [requirement, setRequirement] = useState("");
  const [severity, setSeverity] = useState<Severity>("medium");
  const [allProducts, setAllProducts] = useState(false);
  const [remember, setRemember] = useState(true);
  const [reason, setReason] = useState("");
  const [suggestedFix, setSuggestedFix] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const isNew = ruleId === NEW_RULE;

  function submit(event: FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await addFindingAction({
        assetId,
        versionId,
        quote,
        missingElement,
        reason,
        suggestedFix,
        ...(isNew ? { newRule: { name, requirement, severity, allProducts, remember } } : { ruleId }),
      });
      if (result.error) setError(result.error);
      else onDone();
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Words in the ad" htmlFor="af-quote" hint="Copy them exactly. Leave empty if something is missing.">
        <Textarea id="af-quote" rows={2} value={quote} onChange={(e) => setQuote(e.target.value)} />
      </Field>
      {quote.trim() ? null : (
        <Field label="What is missing" htmlFor="af-missing">
          <Input id="af-missing" maxLength={200} value={missingElement} onChange={(e) => setMissingElement(e.target.value)} />
        </Field>
      )}
      <Field label="Rule" htmlFor="af-rule">
        <Select
          id="af-rule"
          required
          value={ruleId}
          onChange={(e) => setRuleId(e.target.value)}
          placeholder="Choose a rule"
          options={[
            { value: NEW_RULE, label: "New house rule" },
            ...rules.map((rule) => ({ value: rule.id, label: rule.name })),
          ]}
        />
      </Field>
      {isNew ? (
        <div className="space-y-4 rounded-lg border border-line bg-subtle p-3">
          <Field label="Rule name" htmlFor="af-name">
            <Input id="af-name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="What a compliant ad must do" htmlFor="af-requirement">
            <Textarea
              id="af-requirement"
              rows={2}
              required
              maxLength={1000}
              value={requirement}
              onChange={(e) => setRequirement(e.target.value)}
            />
          </Field>
          <Field label="Severity" htmlFor="af-severity">
            <Select
              id="af-severity"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as Severity)}
              options={Object.entries(SEVERITY_LABELS).map(([value, label]) => ({ value, label }))}
            />
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={allProducts} onChange={(e) => setAllProducts(e.target.checked)} />
            <span>Apply to every product, not only this one</span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            <span>
              Remember this for future reviews
              <span className="block text-muted">
                Adds the rule to the rulebook. Unticked, it is saved switched off and used for this finding only.
              </span>
            </span>
          </label>
        </div>
      ) : null}
      <Field label="Why it is a problem" htmlFor="af-reason">
        <Textarea id="af-reason" rows={2} required maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <Field label="Suggested fix" htmlFor="af-fix" optional hint="Replacement wording for the quoted words, or wording to add.">
        <Textarea id="af-fix" rows={2} maxLength={2000} value={suggestedFix} onChange={(e) => setSuggestedFix(e.target.value)} />
      </Field>
      {error ? (
        <p role="alert" className="text-sm text-high">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-3">
        <Button type="button" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Adding…" : "Add finding"}
        </Button>
      </div>
    </form>
  );
}
