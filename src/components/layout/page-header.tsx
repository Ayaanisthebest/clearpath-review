import type { ReactNode } from "react";

/** Page title, one line of context, and an optional action on the right. */
export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        {description ? <div className="mt-1.5 max-w-prose text-muted">{description}</div> : null}
      </div>
      {action}
    </div>
  );
}
