"use client";

import { useActionState, useState, useTransition, type FormEvent } from "react";
import { CheckProgress } from "@/components/ad/check-progress";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, toOptions } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CHANNEL_LABELS, MAX_FILE_BYTES, MAX_TEXT_CHARS, overLimitMessage, PRODUCT_LABELS } from "@/lib/labels";
import { signalledProduct } from "@/lib/check/product";
import { ruleApplies } from "@/lib/rules/select-rules";
import type { AssetSource, Channel, Product, Rule } from "@/lib/types";
import { checkAdAction } from "./actions";
import { DEFAULT_AUDIENCE, DEFAULT_PLACEMENT } from "./defaults";
import { EXAMPLES, type Example } from "./examples";

export function SubmitForm({
  source,
  offers,
  rules,
  defaultLaunchDate,
  initial,
}: {
  source: AssetSource;
  offers: { id: string; product: Product; label: string }[];
  rules: Pick<Rule, "id" | "type" | "active" | "products" | "channels" | "appliesToSource">[];
  defaultLaunchDate: string;
  /** Set when starting from an approved ad. */
  initial?: { text: string; product: Product; channel: Channel; audience: string; placement: string; offerId: string };
}) {
  const [state, action] = useActionState(checkAdAction, { error: null });
  const [pending, startTransition] = useTransition();
  const [values, setValues] = useState({
    title: "",
    text: "",
    product: "personal_loan" as Product,
    channel: "social" as Channel,
    audience: "",
    placement: "",
    launchDate: defaultLaunchDate,
    offerId: "",
    ...initial,
  });
  // Once the user picks a product, the pasted words no longer change it.
  const [picked, setPicked] = useState(initial !== undefined);
  const [fileError, setFileError] = useState<string | null>(null);
  const [sample, setSample] = useState<string | null>(null);
  const [hasFile, setHasFile] = useState(false);

  const set = (name: keyof typeof values) => (event: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [name]: event.target.value }));
  const offerOptions = offers.filter((o) => o.product === values.product).map((o) => ({ value: o.id, label: o.label }));
  const ruleCount = rules.filter((rule) => ruleApplies(rule, { ...values, source, offerId: values.offerId || null })).length;

  function fill(example: Example) {
    const offer = offers.find((o) => o.product === example.product);
    setValues({
      title: example.title,
      text: example.text,
      product: example.product,
      channel: example.channel,
      audience: example.audience,
      placement: example.placement,
      launchDate: defaultLaunchDate,
      offerId: offer?.id ?? "",
    });
    setSample(example.label);
    setPicked(true);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Sent by hand, so React doesn't clear the file field when the answer is an error.
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  }

  return (
    <div className="max-w-3xl space-y-5">
      <div className="rounded-lg border border-line bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-1 text-sm font-medium text-ink">Try an example</p>
          {EXAMPLES.map((example) => (
            <Button key={example.label} type="button" size="sm" variant="secondary" onClick={() => fill(example)}>
              {example.label}
            </Button>
          ))}
        </div>
        {sample ? (
          <p role="status" className="mt-2 text-sm text-muted">
            Filled in with a {sample.toLowerCase()}. It is made up and breaks rules on purpose.
          </p>
        ) : null}
      </div>

      <form onSubmit={onSubmit} className="space-y-4">
        <Field
          label="Ad text"
          htmlFor="text"
          error={values.text.length > MAX_TEXT_CHARS ? overLimitMessage(values.text.length) : null}
          hint="Paste your ad and press Check my ad. You can upload a file instead, or as well.">
          <Textarea
            id="text"
            name="text"
            rows={5}
            aria-invalid={values.text.length > MAX_TEXT_CHARS || undefined}
            autoFocus
            aria-describedby="text-hint"
            value={values.text}
            onChange={(e) => {
              const text = e.target.value;
              const product = picked ? null : signalledProduct(text);
              setValues((v) => ({
                ...v,
                text,
                ...(product && product !== v.product ? { product, offerId: "" } : {}),
              }));
            }}
          />
        </Field>
        <Field label="Image or PDF" htmlFor="file" optional error={fileError} hint="PNG, JPEG, WebP or GIF, or a single-page PDF. Up to 4 MB.">
          <input
            id="file"
            name="file"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
            aria-describedby="file-hint"
            className="w-full rounded-md border border-dashed border-line-strong bg-surface p-2.5 text-sm"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file && file.size > MAX_FILE_BYTES) {
                event.target.value = "";
                setFileError("That file is over 4 MB. Choose a smaller one.");
              } else setFileError(null);
              setHasFile(Boolean(event.target.value));
            }}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Product" htmlFor="product">
            <Select
              id="product"
              name="product"
              options={toOptions(PRODUCT_LABELS)}
              value={values.product}
              onChange={(e) => {
                setPicked(true);
                setValues((v) => ({ ...v, product: e.target.value as Product, offerId: "" }));
              }}
            />
          </Field>
          <Field label="Channel" htmlFor="channel">
            <Select id="channel" name="channel" options={toOptions(CHANNEL_LABELS)} value={values.channel} onChange={set("channel")} />
          </Field>
          <Field label="Launch date" htmlFor="launchDate">
            <Input id="launchDate" name="launchDate" type="date" required value={values.launchDate} onChange={set("launchDate")} />
          </Field>
        </div>
        <details open={initial !== undefined} className="rounded-lg border border-line bg-surface px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-ink">
            Details (optional)
            <span className="font-normal text-muted">: title, audience, placement, linked offer</span>
          </summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <Field label="Title" htmlFor="title" hint="Left blank, we use the ad's first few words.">
              <Input id="title" name="title" maxLength={120} aria-describedby="title-hint" value={values.title} onChange={set("title")} />
            </Field>
            <Field label="Linked offer" htmlFor="offerId" hint="Link it to compare the rates and fees in the ad.">
              <Select
                id="offerId"
                name="offerId"
                options={offerOptions}
                placeholder="No linked offer"
                aria-describedby="offerId-hint"
                value={values.offerId}
                onChange={set("offerId")}
              />
            </Field>
            <Field label="Audience" htmlFor="audience" hint={`Left blank: “${DEFAULT_AUDIENCE}”.`}>
              <Input id="audience" name="audience" maxLength={200} aria-describedby="audience-hint" value={values.audience} onChange={set("audience")} />
            </Field>
            <Field label="Placement" htmlFor="placement" hint={`Left blank: “${DEFAULT_PLACEMENT}”.`}>
              <Input id="placement" name="placement" maxLength={200} aria-describedby="placement-hint" value={values.placement} onChange={set("placement")} />
            </Field>
          </div>
        </details>
        {state.error && !pending ? (
          <p role="alert" className="rounded-lg border border-high-line bg-high-soft px-4 py-3 text-sm text-high">
            {state.error}
          </p>
        ) : null}
        {pending ? <CheckProgress ruleCount={ruleCount} hasFile={hasFile} /> : null}
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? "Checking…" : "Check my ad"}
        </Button>
      </form>
    </div>
  );
}
