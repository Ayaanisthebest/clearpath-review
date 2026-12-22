"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db, ensureDb } from "@/db";
import { resetDatabase } from "@/db/seed";
import { getUser } from "@/lib/queries";
import { getCurrentUser, getHomePath, SWITCHABLE_USER_IDS, USER_COOKIE } from "@/lib/session";

const APP_PATH = /^\/(submit|ads|queue|review|rules|offers|dashboard|partners|approved)(\/[\w-]+)?$/;

/** Form fields: `userId`, and optionally `redirectTo` (a page in this app). */
export async function switchUserAction(formData: FormData): Promise<void> {
  const userId = String(formData.get("userId") ?? "");
  const user = SWITCHABLE_USER_IDS.includes(userId) ? await getUser(userId) : null;
  if (!user) redirect("/");

  (await cookies()).set(USER_COOKIE, user.id, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 30,
  });
  const redirectTo = String(formData.get("redirectTo") ?? "");
  redirect(APP_PATH.test(redirectTo) ? redirectTo : getHomePath(user.role));
}

/** Restores the demo data for everyone using this workspace. */
export async function resetDemoDataAction(): Promise<void> {
  await ensureDb();
  await resetDatabase(db);
  revalidatePath("/", "layout");
  redirect(getHomePath((await getCurrentUser()).role));
}
