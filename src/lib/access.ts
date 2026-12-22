import type { Asset, User } from "@/lib/types";

/** Reviewers see every ad, affiliates see their partner's ads, marketers see their own. */
export function canAccessAsset(
  user: Pick<User, "id" | "role" | "partnerId">,
  asset: Pick<Asset, "submitterId" | "partnerId">,
): boolean {
  if (user.role === "reviewer") return true;
  if (user.role === "affiliate") return user.partnerId !== null && asset.partnerId === user.partnerId;
  return asset.submitterId === user.id;
}
