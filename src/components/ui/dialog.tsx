"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button, type ButtonSize, type ButtonVariant } from "./button";
import { SubmitButton } from "./submit-button";

/** Modal dialog on the native element, so focus trapping and Escape work. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby={titleId}
      className={cn(
        "m-auto max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg border border-line bg-surface p-6 text-left text-ink shadow-xl backdrop:bg-ink/40",
        wide ? "max-w-3xl" : "max-w-md",
      )}
    >
      <h2 id={titleId} className="text-lg font-semibold">
        {title}
      </h2>
      <div className="mt-3">{open ? children : null}</div>
    </dialog>
  );
}

/** A button that asks first, then runs a server action. Extra `children` go inside the form. */
export function ConfirmButton({
  action,
  label,
  title,
  description,
  confirmLabel,
  pendingLabel,
  variant = "secondary",
  size = "md",
  className,
  children,
}: {
  action: (formData: FormData) => void | Promise<void>;
  label: string;
  title: string;
  description: string;
  confirmLabel: string;
  pendingLabel?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant={variant} size={size} className={className} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={title}>
        <p className="text-sm text-muted">{description}</p>
        <form
          action={async (formData) => {
            await action(formData);
            setOpen(false);
          }}
          className="mt-5 flex flex-wrap justify-end gap-3"
        >
          {children}
          <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <SubmitButton pendingLabel={pendingLabel}>{confirmLabel}</SubmitButton>
        </form>
      </Dialog>
    </>
  );
}
