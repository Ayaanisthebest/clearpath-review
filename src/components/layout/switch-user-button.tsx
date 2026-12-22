import type { ReactNode } from "react";
import type { ButtonSize, ButtonVariant } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { switchUserAction } from "@/lib/session-actions";

/** One click to view the app as someone else, landing on `redirectTo` or their home page. */
export function SwitchUserButton({
  userId,
  redirectTo,
  children,
  variant,
  size,
  className,
}: {
  userId: string;
  redirectTo?: string;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
}) {
  return (
    <form action={switchUserAction}>
      <input type="hidden" name="userId" value={userId} />
      {redirectTo ? <input type="hidden" name="redirectTo" value={redirectTo} /> : null}
      <SubmitButton variant={variant} size={size} className={className} pendingLabel="Opening…">
        {children}
      </SubmitButton>
    </form>
  );
}
