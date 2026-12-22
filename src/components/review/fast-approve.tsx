"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { approveFastTrackAction } from "@/app/queue/actions";
import { Button } from "@/components/ui/button";

export function FastApprove({ assetId, versionId, title }: { assetId: string; versionId: string; title: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Button
        type="button"
        size="sm"
        disabled={pending}
        aria-label={`Approve ${title}`}
        onClick={() =>
          startTransition(async () => {
            const result = await approveFastTrackAction({ assetId, versionId });
            setError(result.error ?? null);
            // The row leaves the lane, so say what happened at the top of the queue.
            if (!result.error) router.replace(`/queue?lane=fast_track&done=${encodeURIComponent(assetId)}`);
          })
        }
      >
        {pending ? "Approving…" : "Approve"}
      </Button>
      {error ? (
        <p role="alert" className="w-full text-sm text-high">
          {error}
        </p>
      ) : null}
    </>
  );
}
