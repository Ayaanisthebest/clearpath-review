import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export default function NotFound() {
  return (
    <EmptyState title="We could not find that page" action={<ButtonLink href="/">Go to the start page</ButtonLink>}>
      The ad may have been removed when the demo data was reset.
    </EmptyState>
  );
}
