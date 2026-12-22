import { SwitchUserButton } from "@/components/layout/switch-user-button";
import { DEFAULT_USER_ID, REVIEWER_ID } from "@/lib/session";

export default function LandingPage() {
  return (
    <div className="mx-auto max-w-2xl py-8 sm:py-16">
      <h1 className="text-balance text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
        Get lending ads approved in fewer rounds
      </h1>
      <div className="mt-5 space-y-2 text-lg text-muted">
        <p>ClearPath Review checks an ad against named lending rules before a reviewer sees it.</p>
        <p>Marketers and affiliates fix problems early. Compliance reviewers make every final decision.</p>
        <p className="font-medium text-ink">Try it: check an ad of your own.</p>
      </div>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <SwitchUserButton userId={DEFAULT_USER_ID} redirectTo="/submit" size="lg" className="w-full">
          Check an ad (as a marketer)
        </SwitchUserButton>
        <SwitchUserButton userId={REVIEWER_ID} redirectTo="/queue" size="lg" variant="secondary" className="w-full">
          Open the review queue (as a reviewer)
        </SwitchUserButton>
      </div>
    </div>
  );
}
