"use client";

import { useEffect, useRef, useState } from "react";

const SLOW_AFTER_MS = 20_000;

/** Shown while a check runs. Mount it only while waiting, so it starts from the first step. */
export function CheckProgress({ ruleCount, hasFile = false }: { ruleCount: number; hasFile?: boolean }) {
  const [checking, setChecking] = useState(false);
  const [slow, setSlow] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The button pressed may be far from here, so bring the progress into view.
    box.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    const next = setTimeout(() => setChecking(true), 1500);
    const late = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => {
      clearTimeout(next);
      clearTimeout(late);
    };
  }, []);
  const steps = [hasFile ? "Reading the ad and your file" : "Reading the ad", `Checking it against ${ruleCount} rules with AI and exact checks`];
  return (
    <div ref={box} role="status" className="rounded-lg border border-accent-line bg-accent-soft px-5 py-4">
      <ol className="space-y-2">
        {steps.map((step, index) => {
          const active = index === (checking ? 1 : 0);
          const done = checking && index === 0;
          return (
            <li key={step} className="flex items-center gap-3 text-sm">
              <span
                aria-hidden
                className={
                  active
                    ? "size-4 shrink-0 animate-spin rounded-full border-2 border-accent-line border-t-accent"
                    : done
                      ? "size-4 shrink-0 rounded-full bg-accent"
                      : "size-4 shrink-0 rounded-full border-2 border-accent-line"
                }
              />
              <span className={active ? "font-medium text-ink" : "text-muted"}>{step}</span>
            </li>
          );
        })}
      </ol>
      {slow ? (
        <p className="mt-3 text-sm font-medium text-ink">
          This is taking longer than usual. The check is still running and can take up to two minutes. Your ad is saved, so
          don&apos;t press the button again. If this page stops responding, open My submissions.
        </p>
      ) : (
        <p className="mt-3 text-sm text-muted">This usually takes under 20 seconds. Stay on this page.</p>
      )}
    </div>
  );
}
