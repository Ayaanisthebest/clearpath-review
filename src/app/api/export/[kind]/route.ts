import { libraryCsv, reviewLogCsv } from "@/lib/library";
import { getCurrentUser } from "@/lib/session";
import type { User } from "@/lib/types";
import { expireApprovals } from "@/lib/workflow";

export const dynamic = "force-dynamic";

const EXPORTS: Record<string, { file: string; rows: (user: User) => AsyncGenerator<string> }> = {
  approved: { file: "clearpath-approved-ads", rows: libraryCsv },
  "review-log": { file: "clearpath-review-log", rows: () => reviewLogCsv() },
};

/** CSV downloads for the audit trail. Reviewer only. */
export async function GET(_request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const user = await getCurrentUser();
  if (user.role !== "reviewer") return new Response("Only the compliance reviewer can export.", { status: 403 });
  if (!Object.hasOwn(EXPORTS, kind)) return new Response("No such export.", { status: 404 });
  await expireApprovals();

  const rows = EXPORTS[kind].rows(user);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await rows.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
    async cancel() {
      await rows.return(undefined);
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${EXPORTS[kind].file}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
