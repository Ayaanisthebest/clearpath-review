import type { AssetSource, Channel, Product, Rule } from "@/lib/types";

type RuleScope = Pick<Rule, "id" | "type" | "active" | "products" | "channels" | "appliesToSource">;

/** Which rules apply to an ad (SPEC section 6). OFFER-MATCH only applies with a linked offer. */
export function ruleApplies(
  rule: RuleScope,
  ad: { product: Product; channel: Channel; source: AssetSource; offerId: string | null },
): boolean {
  // System rules can't be switched off, whatever an older database row says.
  if (rule.type === "system") return true;
  if (!rule.active) return false;
  if (rule.id === "OFFER-MATCH" && !ad.offerId) return false;
  return (
    (rule.products.length === 0 || rule.products.includes(ad.product)) &&
    (rule.channels.length === 0 || rule.channels.includes(ad.channel)) &&
    (rule.appliesToSource === "all" || ad.source === "affiliate")
  );
}
