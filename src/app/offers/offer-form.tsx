"use client";

import Link from "next/link";
import { useActionState, useId } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import type { Offer } from "@/lib/types";
import { saveOfferAction, type OfferFormState } from "./actions";
import { TERM_FIELDS } from "./terms";

const UNITS = { percent: "%", months: "months", dollars: "$" };

function ResultLine({ state }: { state: OfferFormState }) {
  if (state.error) return <p className="text-sm text-high">{state.error}</p>;
  const result = state.result;
  if (!result) return null;
  if (result.changes.length === 0) return <p className="text-sm text-muted">Nothing changed.</p>;
  const n = result.reopened.length;
  const withdrawn = result.reopened.filter((ad) => ad.fixWithdrawn).length;
  const also = result.rechecked.length;
  const unchecked = (id: string) =>
    result.uncheckedIds.includes(id) ? (
      <span className="text-muted"> (exact checks could not re-run; check it by hand)</span>
    ) : null;
  return (
    <div className="rounded-md border border-positive-line bg-positive-soft px-3 py-3 text-sm">
      <p className="font-medium text-ink">
        {n === 0
          ? "Offer saved. No linked ads were approved or waiting on a fix, so nothing needs re-review."
          : `${n} ${n === 1 ? "ad now needs" : "ads now need"} re-review: ${n - withdrawn} approved, ${withdrawn} with a fix that was waiting`}
      </p>
      {n > 0 ? (
        <ul className="mt-1 list-disc pl-5">
          {result.reopened.map((ad) => (
            <li key={ad.id}>
              <Link href={`/review/${ad.id}`} className="text-accent underline">
                {ad.title}
              </Link>
              {ad.fixWithdrawn ? <span className="text-muted"> (waiting fix withdrawn)</span> : null}
              {unchecked(ad.id)}
            </li>
          ))}
        </ul>
      ) : null}
      {also > 0 ? (
        <>
          <p className="mt-3 font-medium text-ink">
            Also re-checked: {also} {also === 1 ? "ad" : "ads"} still in progress
          </p>
          <ul className="mt-1 list-disc pl-5">
            {result.rechecked.map((ad) => (
              <li key={ad.id}>
                <Link href={`/review/${ad.id}`} className="text-accent underline">
                  {ad.title}
                </Link>
                {unchecked(ad.id)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

export function OfferForm({ offer }: { offer: Offer }) {
  const [state, action] = useActionState(saveOfferAction, {});
  const id = useId();
  const fields = TERM_FIELDS[offer.product];
  return (
    <div className="space-y-3">
      <div role="status">
        <ResultLine state={state} />
      </div>
      <details>
        <summary className="text-sm font-medium text-accent">Edit offer</summary>
        <form action={action} className="mt-3 space-y-3">
          <input type="hidden" name="offerId" value={offer.id} />
          {fields.map((field) => (
            <Field key={field.key} label={`${field.label} (${UNITS[field.unit]})`} htmlFor={`${id}-${field.key}`}>
              <Input
                id={`${id}-${field.key}`}
                name={field.key}
                type="number"
                inputMode="decimal"
                step={field.unit === "months" ? 1 : "any"}
                min={0}
                required
                defaultValue={state.values?.[field.key] ?? offer.terms[field.key] ?? ""}
              />
            </Field>
          ))}
          {fields.length === 0 ? (
            <Field label="Summary" htmlFor={`${id}-summary`} hint="This offer advertises no rate or fee.">
              <Textarea
                id={`${id}-summary`}
                name="summary"
                rows={3}
                required
                maxLength={300}
                aria-describedby={`${id}-summary-hint`}
                defaultValue={state.values?.summary ?? offer.summary}
              />
            </Field>
          ) : null}
          <p className="text-sm text-muted">Saving sends every approved ad linked to this offer back for re-review, withdraws any fix still waiting to be accepted, and re-runs the exact checks on linked ads still in progress.</p>
          <SubmitButton pendingLabel="Saving and re-checking…">Save offer</SubmitButton>
        </form>
      </details>
    </div>
  );
}
