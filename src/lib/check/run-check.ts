import type { CheckRun } from "@/lib/types";

/** Stub. The check pipeline (SPEC section 7) replaces this. */
export async function runCheck(versionId: string): Promise<CheckRun> {
  throw new Error(`runCheck is not implemented (version ${versionId})`);
}
