import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
import { controlClass } from "./field";

export type SelectOption = { value: string; label: string };

/** Native select. Pass `options`, and `placeholder` for an empty first choice. */
export function Select({
  className,
  options,
  placeholder,
  ...props
}: Omit<ComponentProps<"select">, "children"> & { options: SelectOption[]; placeholder?: string }) {
  return (
    <select className={cn(controlClass, className)} {...props}>
      {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/** Turns a label map such as PRODUCT_LABELS into select options. */
export function toOptions(labels: Record<string, string>): SelectOption[] {
  return Object.entries(labels).map(([value, label]) => ({ value, label }));
}
