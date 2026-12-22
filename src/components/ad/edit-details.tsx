"use client";

import { useState, useTransition, type FormEvent } from "react";
import { saveDetailsAction } from "@/app/ads/[id]/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, toOptions } from "@/components/ui/select";
import { CHANNEL_LABELS, PRODUCT_LABELS } from "@/lib/labels";
import type { AssetState, Product } from "@/lib/types";

type Values = {
  title: string;
  product: Product;
  channel: string;
  audience: string;
  placement: string;
  launchDate: string;
  offerId: string;
};

type Offers = { id: string; product: Product; name: string }[];

/** The fields a change of which needs a new check, and a new review if already approved. */
const USE_FIELDS = ["product", "channel", "audience", "placement", "offerId"] as const;

export function EditDetails(props: { assetId: string; state: AssetState; values: Values; offers: Offers }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Edit details
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Edit details" wide>
        <DetailsForm {...props} onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}

function DetailsForm({
  assetId,
  state,
  values: saved,
  offers,
  onDone,
}: {
  assetId: string;
  state: AssetState;
  values: Values;
  offers: Offers;
  onDone: () => void;
}) {
  const [values, setValues] = useState(saved);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const locked = state === "with_compliance" || state === "needs_re_review";
  const useChanged = !locked && USE_FIELDS.some((key) => values[key] !== saved[key]);
  const reopens = useChanged && (state === "approved" || state === "fix_offered");

  const set = (name: keyof Values) => (event: { target: { value: string } }) => {
    setConfirming(false);
    setValues((v) => ({ ...v, [name]: event.target.value }));
  };

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reopens && !confirming) return setConfirming(true);
    const data = new FormData(event.currentTarget);
    setError(null);
    startTransition(async () => {
      const result = await saveDetailsAction(assetId, data);
      if (result.error) setError(result.error);
      else onDone();
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <p className="text-sm text-muted">
        {locked
          ? "Compliance is reviewing this ad, so only the title and launch date can change."
          : "Changing the title or launch date never needs a new review. Changing anything else checks the ad again."}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" htmlFor="edit-title">
          <Input id="edit-title" name="title" required maxLength={120} value={values.title} onChange={set("title")} />
        </Field>
        <Field label="Launch date" htmlFor="edit-launch">
          <Input id="edit-launch" name="launchDate" type="date" required value={values.launchDate} onChange={set("launchDate")} />
        </Field>
        <Field label="Product" htmlFor="edit-product">
          <Select
            id="edit-product"
            name="product"
            disabled={locked}
            options={toOptions(PRODUCT_LABELS)}
            value={values.product}
            onChange={(event) => {
              const product = event.target.value as Product;
              setConfirming(false);
              // An offer belongs to one product.
              setValues((v) => ({ ...v, product, offerId: product === saved.product ? saved.offerId : "" }));
            }}
          />
        </Field>
        <Field label="Channel" htmlFor="edit-channel">
          <Select
            id="edit-channel"
            name="channel"
            disabled={locked}
            options={toOptions(CHANNEL_LABELS)}
            value={values.channel}
            onChange={set("channel")}
          />
        </Field>
        <Field label="Audience" htmlFor="edit-audience">
          <Input id="edit-audience" name="audience" disabled={locked} maxLength={200} value={values.audience} onChange={set("audience")} />
        </Field>
        <Field label="Placement" htmlFor="edit-placement">
          <Input id="edit-placement" name="placement" disabled={locked} maxLength={200} value={values.placement} onChange={set("placement")} />
        </Field>
        <Field label="Linked offer" htmlFor="edit-offer">
          <Select
            id="edit-offer"
            name="offerId"
            disabled={locked}
            options={offers.filter((o) => o.product === values.product).map((o) => ({ value: o.id, label: o.name }))}
            placeholder="No linked offer"
            value={values.offerId}
            onChange={set("offerId")}
          />
        </Field>
      </div>
      {confirming ? (
        <p role="alert" className="rounded-md border border-medium-line bg-medium-soft px-3 py-2 text-sm text-ink">
          {state === "approved"
            ? "The approval covers the old details. If you save, it is withdrawn and the ad goes back to Compliance for re-review."
            : "The reviewer's fix was written for the old details. If you save, the fix is withdrawn and the ad goes back to Compliance for re-review."}
        </p>
      ) : null}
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
          {pending ? (useChanged ? "Saving and checking…" : "Saving…") : confirming ? "Save and send for re-review" : "Save details"}
        </Button>
      </div>
    </form>
  );
}
