import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { DEFAULT_USER_ID, REVIEWER_ID, SWITCHABLE_USER_IDS } from "@/lib/session";
import { SwitchUserButton } from "./switch-user-button";

/** Shown instead of a page that belongs to someone else, with a one-click way in. */
export function RoleNotice({
  needs,
  redirectTo,
  userId = needs === "reviewer" ? REVIEWER_ID : DEFAULT_USER_ID,
}: {
  needs: "reviewer" | "submitter";
  /** Where to land after switching, usually the current page. */
  redirectTo: string;
  /** Who to switch to. Defaults to Priya for reviewers and Maya for submitters. */
  userId?: string;
}) {
  const title =
    needs === "reviewer" ? "This page is for the compliance reviewer" : "This page is for the person who submits the ad";

  // The QuickCashDeals submitter exists only as data, so there is nobody to switch to.
  if (!SWITCHABLE_USER_IDS.includes(userId)) {
    return (
      <EmptyState title={title} action={<ButtonLink href="/">Go to the start page</ButtonLink>}>
        This partner is not part of the demo switcher. The reviewer can open the ad from the review queue.
      </EmptyState>
    );
  }
  return (
    <EmptyState
      title={title}
      action={
        <SwitchUserButton userId={userId} redirectTo={redirectTo}>
          {needs === "reviewer" ? "Switch to the reviewer" : "Switch to the submitter"}
        </SwitchUserButton>
      }
    >
      Switch user to open it. No sign-in is needed.
    </EmptyState>
  );
}

/** Shown to a marketer or affiliate who opens someone else's ad. */
export function OtherPersonsAd({ owner, redirectTo }: { owner: { id: string; name: string }; redirectTo: string }) {
  const switchable = SWITCHABLE_USER_IDS.includes(owner.id);
  return (
    <EmptyState
      title={`This ad belongs to ${owner.name}`}
      action={
        <div className="flex flex-wrap justify-center gap-3">
          <ButtonLink href="/ads">Back to my submissions</ButtonLink>
          {switchable ? (
            <SwitchUserButton userId={owner.id} redirectTo={redirectTo} variant="secondary">
              Switch to {owner.name}
            </SwitchUserButton>
          ) : null}
        </div>
      }
    >
      You can only open your own ads. {switchable ? "In this demo you can switch user without signing in." : "The reviewer can open this one from the review queue."}
    </EmptyState>
  );
}
