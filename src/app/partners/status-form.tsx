"use client";

import { useActionState, useId } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import type { PartnerStatus } from "@/lib/types";
import { setPartnerStatusAction, type StatusFormState } from "./actions";

export function StatusForm({
  partnerId,
  name,
  status,
  maxLength,
}: {
  partnerId: string;
  name: string;
  status: PartnerStatus;
  maxLength: number;
}) {
  const [state, action] = useActionState<StatusFormState, FormData>(setPartnerStatusAction, {});
  const id = useId();
  const next: PartnerStatus = status === "probation" ? "active" : "probation";
  const label = next === "probation" ? "Put on probation" : "Take off probation";
  return (
    <div className="space-y-2">
      <p role="status" className="text-sm text-positive empty:hidden">
        {state.saved}
      </p>
      <details>
        <summary className="cursor-pointer text-sm font-medium text-accent">{label}</summary>
        <form action={action} className="mt-3 max-w-xl space-y-3">
          <input type="hidden" name="partnerId" value={partnerId} />
          <input type="hidden" name="status" value={next} />
          <p className="text-sm text-muted">
            {next === "probation"
              ? `Every open ad from ${name} becomes high risk, so none can be fast-tracked, and the queue marks them.`
              : `Open ads from ${name} go back to the risk their findings give them.`}
          </p>
          <Field
            label="Reason"
            htmlFor={`${id}-reason`}
            error={state.error}
            hint="Saved in the history of each of this partner's ads, where the partner can read it."
          >
            <Input
              id={`${id}-reason`}
              name="reason"
              required
              maxLength={maxLength}
              aria-describedby={`${id}-reason-hint`}
              defaultValue={state.reason}
            />
          </Field>
          <SubmitButton pendingLabel="Saving…" variant={next === "probation" ? "danger" : "primary"}>
            {label}
          </SubmitButton>
        </form>
      </details>
    </div>
  );
}
