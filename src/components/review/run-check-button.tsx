"use client";

import { useState, useTransition } from "react";
import { runCheckAction } from "@/app/review/actions";
import { Button } from "@/components/ui/button";

export function RunCheckButton({ assetId, versionId }: { assetId: string; versionId: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <Button
        type="button"
        size="sm"
        disabled={pending}
        onClick={() => startTransition(async () => setError((await runCheckAction({ assetId, versionId })).error ?? null))}
      >
        {pending ? "Checking…" : "Run the check"}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-high">
          {error}
        </p>
      ) : null}
    </div>
  );
}
