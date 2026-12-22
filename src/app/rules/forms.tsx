"use client";

import { useActionState, useId } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, toOptions } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { CHANNEL_LABELS, PRODUCT_LABELS, SEVERITY_LABELS } from "@/lib/labels";
import type { Rule } from "@/lib/types";
import { saveGuidanceAction, saveHouseRuleAction, toggleGuidanceAction, toggleRuleAction, type FormState } from "./actions";

function Result({ state }: { state: FormState }) {
  return (
    <p role="status" className={state.error ? "text-sm text-high" : "text-sm text-positive"}>
      {state.error ?? state.message}
    </p>
  );
}

function Choices({
  legend,
  hint,
  name,
  labels,
  selected,
}: {
  legend: string;
  hint: string;
  name: string;
  labels: Record<string, string>;
  selected: string[];
}) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-ink">{legend}</legend>
      <p className="text-sm text-muted">{hint}</p>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
        {Object.entries(labels).map(([value, label]) => (
          <label key={value} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={name} value={value} defaultChecked={selected.includes(value)} />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Adds a house rule, or edits `rule` when one is given. */
export function HouseRuleForm({ rule }: { rule?: Rule }) {
  const [state, action] = useActionState(saveHouseRuleAction, {});
  const id = useId();
  const value = (name: keyof Rule & string, fallback = "") =>
    String(state.values?.[name] ?? rule?.[name] ?? fallback);
  const list = (name: "products" | "channels") => (state.values?.[name] as string[] | undefined) ?? rule?.[name] ?? [];
  return (
    <form action={action} className="space-y-4">
      {rule ? <input type="hidden" name="id" value={rule.id} /> : null}
      <Field label="Rule name" htmlFor={`${id}-name`}>
        <Input id={`${id}-name`} name="name" required maxLength={120} defaultValue={value("name")} />
      </Field>
      <Field label="What a compliant ad must do" htmlFor={`${id}-requirement`}>
        <Textarea
          id={`${id}-requirement`}
          name="requirement"
          rows={2}
          required
          maxLength={1000}
          defaultValue={value("requirement")}
        />
      </Field>
      <Field label="Why we have this rule" htmlFor={`${id}-description`} optional>
        <Textarea id={`${id}-description`} name="description" rows={2} maxLength={1000} defaultValue={value("description")} />
      </Field>
      <Choices legend="Products" hint="Tick none to apply to every product." name="products" labels={PRODUCT_LABELS} selected={list("products")} />
      <Choices legend="Channels" hint="Tick none to apply to every channel." name="channels" labels={CHANNEL_LABELS} selected={list("channels")} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Who it applies to" htmlFor={`${id}-source`}>
          <Select
            key={value("appliesToSource", "all")}
            id={`${id}-source`}
            name="appliesToSource"
            defaultValue={value("appliesToSource", "all")}
            options={[
              { value: "all", label: "All ads" },
              { value: "affiliate", label: "Affiliate ads only" },
            ]}
          />
        </Field>
        <Field label="Severity" htmlFor={`${id}-severity`}>
          <Select key={value("severity", "medium")} id={`${id}-severity`} name="severity" defaultValue={value("severity", "medium")} options={toOptions(SEVERITY_LABELS)} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Bad example" htmlFor={`${id}-bad`} optional>
          <Input id={`${id}-bad`} name="badExample" maxLength={500} defaultValue={value("badExample")} />
        </Field>
        <Field label="Good example" htmlFor={`${id}-good`} optional>
          <Input id={`${id}-good`} name="goodExample" maxLength={500} defaultValue={value("goodExample")} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pendingLabel="Saving…">{rule ? "Save changes" : "Add house rule"}</SubmitButton>
        <Result state={state} />
      </div>
    </form>
  );
}

export function GuidanceForm({ id, text }: { id: string; text: string }) {
  const [state, action] = useActionState(saveGuidanceAction, {});
  const fieldId = useId();
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <Field label="Guidance" htmlFor={fieldId}>
        <Textarea
          id={fieldId}
          name="text"
          rows={3}
          required
          maxLength={1000}
          defaultValue={String(state.values?.text ?? text)}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton size="sm" pendingLabel="Saving…">
          Save guidance
        </SubmitButton>
        <Result state={state} />
      </div>
    </form>
  );
}

/** The active switch of a rule or a guidance entry. `subject` names it for screen readers. */
export function ActiveToggle({
  kind,
  id,
  active,
  subject,
}: {
  kind: "rule" | "guidance";
  id: string;
  active: boolean;
  subject: string;
}) {
  const [state, action] = useActionState(kind === "rule" ? toggleRuleAction : toggleGuidanceAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="active" value={String(!active)} />
      <span className={active ? "text-sm font-medium text-positive" : "text-sm font-medium text-muted"}>
        {active ? "Active" : "Switched off"}
      </span>
      <SubmitButton variant="secondary" size="sm" pendingLabel="Saving…">
        {active ? "Switch off" : "Switch on"}
        <span className="sr-only"> {subject}</span>
      </SubmitButton>
      {state.error ? <span className="text-sm text-high">{state.error}</span> : null}
    </form>
  );
}
