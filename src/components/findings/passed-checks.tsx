export type PassedRule = { id: string; name: string; citation: string };

export function PassedChecks({ rules, notFullyChecked = [] }: { rules: PassedRule[]; notFullyChecked?: PassedRule[] }) {
  return (
    <>
      {notFullyChecked.length > 0 ? (
        <details className="rounded-lg border border-medium-line bg-medium-soft px-4 py-3">
          <summary className="font-medium text-ink">Not fully checked ({notFullyChecked.length})</summary>
          <p className="mt-2 text-sm">A check these rules need did not run, so they have not passed.</p>
          <RuleList rules={notFullyChecked} />
        </details>
      ) : null}
      {rules.length > 0 ? (
        <details className="rounded-lg border border-line bg-surface px-4 py-3">
          <summary className="font-medium text-ink">No match found ({rules.length})</summary>
          <p className="mt-2 text-sm text-muted">These rules were checked and nothing matched. A reviewer still decides.</p>
          <RuleList rules={rules} />
        </details>
      ) : null}
    </>
  );
}

function RuleList({ rules }: { rules: PassedRule[] }) {
  return (
    <ul className="mt-3 space-y-2 text-sm">
      {rules.map((rule) => (
        <li key={rule.id}>
          <span className="text-ink">{rule.name}</span>
          <span className="block text-muted">{rule.citation}</span>
        </li>
      ))}
    </ul>
  );
}
