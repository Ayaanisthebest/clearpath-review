"use client";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <EmptyState title="This page could not load" action={<Button onClick={reset}>Try again</Button>}>
      Something went wrong on our side. Try again, or go back to the start page.
    </EmptyState>
  );
}
