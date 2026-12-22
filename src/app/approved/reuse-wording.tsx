"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Copies the approved wording, ready to paste into "Check an ad". */
export function ReuseWording({ text, product, channel }: { text: string; product: string; channel: string }) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult("copied");
    } catch {
      setResult("failed");
    }
  }

  return (
    <div className="space-y-2">
      <Button type="button" size="sm" variant="secondary" onClick={copy}>
        Reuse this wording
      </Button>
      <p role="status" className="text-sm text-muted empty:hidden">
        {result === "copied" ? (
          <>
            Copied. Paste it into{" "}
            <Link href="/submit" className="text-accent underline">
              Check an ad
            </Link>{" "}
            and pick {product}, {channel}. The new ad is checked and reviewed as its own.
          </>
        ) : result === "failed" ? (
          "Your browser blocked copying. Select the wording above and copy it."
        ) : null}
      </p>
    </div>
  );
}
