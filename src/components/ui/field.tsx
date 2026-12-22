import type { ReactNode } from "react";

export const controlClass =
  "w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-base text-ink placeholder:text-muted disabled:bg-subtle disabled:text-muted aria-invalid:border-high sm:text-sm";

/**
 * Label, optional hint and error around one control. Give the control the same `id` as
 * `htmlFor`, and `aria-describedby={`${id}-hint`}` when there is a hint or error.
 */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  optional,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  error?: string | null;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium text-ink">
        {label}
        {optional ? <span className="font-normal text-muted"> (optional)</span> : null}
      </label>
      {children}
      {error || hint ? (
        <p id={`${htmlFor}-hint`} className={error ? "text-sm text-high" : "text-sm text-muted"}>
          {error || hint}
        </p>
      ) : null}
    </div>
  );
}
