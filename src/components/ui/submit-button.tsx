"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button, type ButtonSize, type ButtonVariant } from "./button";

/** Button for a server action form. Disabled, with its own label, while the form is sending. */
export function SubmitButton({
  children,
  pendingLabel = "Working…",
  variant,
  size,
  disabled,
  className,
}: {
  children: ReactNode;
  pendingLabel?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={variant} size={size} className={className} disabled={disabled || pending}>
      {pending ? pendingLabel : children}
    </Button>
  );
}
