import { cache } from "react";
import { cookies } from "next/headers";
import { getUser } from "@/lib/queries";
import type { Role, User } from "@/lib/types";

export const USER_COOKIE = "cp_user";
export const DEFAULT_USER_ID = "u_maya";
/** The people offered in the "Viewing as" switcher, in order. */
export const SWITCHABLE_USER_IDS = ["u_maya", "u_leo", "u_nina", "u_priya"];
export const REVIEWER_ID = "u_priya";

/** The person the visitor is viewing as. Falls back to Maya. Read once per request. */
export const getCurrentUser = cache(async (): Promise<User> => {
  const id = (await cookies()).get(USER_COOKIE)?.value;
  const user =
    (id && SWITCHABLE_USER_IDS.includes(id) ? await getUser(id) : null) ?? (await getUser(DEFAULT_USER_ID));
  if (!user) throw new Error("The demo users are missing. Reset the demo data.");
  return user;
});

/** Where each role starts: reviewers at the queue, submitters at their ads. */
export function getHomePath(role: Role): string {
  return role === "reviewer" ? "/queue" : "/ads";
}
