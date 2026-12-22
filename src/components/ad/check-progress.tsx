"use client";

import { useEffect, useState } from "react";

/** Shown while a check runs. Mount it only while waiting, so it starts from the first step. */
export function CheckProgress({ ruleCount }: { ruleCount: number }) {
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setChecking(true), 1500);
    return () => clearTimeout(timer);
  }, []);
  const steps = ["Reading the ad", `Checking ${ruleCount} rules`];
  return (
    <div role="status" className="rounded-lg border border-accent-line bg-accent-soft px-5 py-4">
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
                    ? "size-4 animate-spin rounded-full border-2 border-accent-line border-t-accent"
                    : done
                      ? "size-4 rounded-full bg-accent"
                      : "size-4 rounded-full border-2 border-accent-line"
                }
              />
              <span className={active ? "font-medium text-ink" : "text-muted"}>{step}</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-sm text-muted">This can take up to a minute. Stay on this page.</p>
    </div>
  );
}
