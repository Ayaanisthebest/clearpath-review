import Link from "next/link";
import { ConfirmButton } from "@/components/ui/dialog";
import { ROLE_LABELS } from "@/lib/labels";
import { getUsersByIds } from "@/lib/queries";
import { getCurrentUser, SWITCHABLE_USER_IDS } from "@/lib/session";
import { resetDemoDataAction } from "@/lib/session-actions";
import { NavLinks, type NavItem } from "./nav-links";
import { UserSwitcher } from "./user-switcher";

const SUBMITTER_NAV: NavItem[] = [
  { href: "/submit", label: "Check an ad" },
  { href: "/ads", label: "My submissions" },
  { href: "/approved", label: "Approved" },
];

const REVIEWER_NAV: NavItem[] = [
  { href: "/queue", label: "Review queue", also: ["/review"] },
  { href: "/rules", label: "Rulebook" },
  { href: "/offers", label: "Offers" },
  { href: "/partners", label: "Partners" },
  { href: "/approved", label: "Approved" },
  { href: "/dashboard", label: "Throughput" },
];

export async function TopBar() {
  const user = await getCurrentUser();
  const users = await getUsersByIds(SWITCHABLE_USER_IDS);
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
        <Link href="/" className="whitespace-nowrap text-base font-semibold tracking-tight text-ink">
          ClearPath Review
        </Link>
        <div className="order-last w-full min-w-0 lg:order-none lg:w-auto lg:flex-1">
          <NavLinks items={user.role === "reviewer" ? REVIEWER_NAV : SUBMITTER_NAV} />
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 sm:ml-auto">
          <UserSwitcher
            currentUserId={user.id}
            users={users.map((u) => ({ id: u.id, label: `${u.name}, ${ROLE_LABELS[u.role].toLowerCase()}` }))}
          />
          <ConfirmButton
            action={resetDemoDataAction}
            label="Reset demo data"
            title="Reset the demo data?"
            description="This removes every ad, decision and rule added since the demo started, for everyone using this workspace, and puts the sample data back."
            confirmLabel="Reset demo data"
            pendingLabel="Resetting…"
            size="sm"
          />
        </div>
      </div>
    </header>
  );
}
