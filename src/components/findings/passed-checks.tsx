export type PassedRule = { id: string; name: string; citation: string };

export function PassedChecks({ rules }: { rules: PassedRule[] }) {
  if (rules.length === 0) return null;
  return (
    <details className="rounded-lg border border-line bg-surface px-4 py-3">
      <summary className="font-medium text-ink">Passed checks ({rules.length})</summary>
      <ul className="mt-3 space-y-2 text-sm">
        {rules.map((rule) => (
          <li key={rule.id}>
            <span className="text-ink">{rule.name}</span>
            <span className="block text-muted">{rule.citation}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
