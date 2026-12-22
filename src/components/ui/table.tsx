import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

/** Table that scrolls sideways inside its own box on narrow screens. With `wrap`, cells wrap to fit instead. */
export function Table({ label, head, wrap, children }: { label: string; head: string[]; wrap?: boolean; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface" tabIndex={0} role="region" aria-label={label}>
      <table className={cn("w-full text-left text-sm", wrap ? "[&_td]:px-3 [&_th]:px-3 sm:[&_td]:px-4 sm:[&_th]:px-4" : "min-w-max")}>
        <thead className="border-b border-line bg-subtle text-muted">
          <tr>
            {head.map((text) => (
              <th key={text} scope="col" className="px-4 py-2.5 font-medium">
                {text}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

export function Td({ className, ...props }: ComponentProps<"td">) {
  return <td className={cn("px-4 py-3 align-top", className)} {...props} />;
}
