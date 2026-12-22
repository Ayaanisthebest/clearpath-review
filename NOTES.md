# Notes for developers

`SPEC.md` is the source of truth. This file lists what the foundation provides and where it differs from the spec.

## Running it

| Command | What it does |
|---|---|
| `npm run dev` | Dev server. Uses an embedded Postgres in `./.pglite`, created and seeded on the first request. |
| `npm run build`, `npm run lint`, `npm run typecheck` | Must pass. |
| `npm run verify:foundation` | Checks the seed data and walks every state transition in a throwaway database. |
| `npm run db:generate` | Writes a new migration to `drizzle/` after a change to `src/db/schema.ts`. |

**Two servers at once:** only one process may open a PGlite folder, and Next allows one dev server per build folder. When working in parallel, give each its own:
`PGLITE_DIR=.pglite-b NEXT_DIST_DIR=.next-b npm run dev -- -p 3002`. Next then adds the new folder to `include` in `tsconfig.json`; don't commit that change.

**After a schema change**, restart the dev server: migrations run once per process.

## Conventions

- **State changes go through `workflow.ts` only.** Rule failures throw `WorkflowError` with a message written for the user. Next hides error messages from server actions in production, so catch it and return `error.message`.
- `workflow.ts` and `queries.ts` open the database themselves. Call `await ensureDb()` before using `db` directly.
- Inside `db.transaction(async (tx) => ...)` use `tx` for everything, including `logEvent(input, tx)`. Using `db` there hangs on PGlite.
- `db.execute()` returns different shapes on the two drivers. Use the query builder for reads.
- Call `revalidatePath` after a mutation. Every page is rendered per request (`force-dynamic` in the root layout).
- `types.ts`, `labels.ts`, `access.ts`, `cn.ts` and `components/ui/**` are safe in client components. `RoleNotice`, `TopBar` and anything importing `queries.ts`, `workflow.ts` or `session.ts` are server only.
- State events (`STATE_EVENT_TYPES`) always carry `detail.from` and `detail.to`. Compute time-in-state from those.
- Colours are tokens in `globals.css`: `canvas surface subtle ink muted line accent high medium low positive`, with `-soft` and `-line` variants. Use those rather than raw Tailwind colours.

### Finding statuses

- `open`: nobody has decided. `agreed`: the reviewer confirmed it. `dismissed`: the reviewer rejected it. `fixed_by_submitter`: it is gone from the next version.
- For the submitter, "open findings" means open **plus** agreed: use `unresolvedFindings`. For the reviewer use `openFindings`.
- `approve` and `approveWithFix` need a finished check on the current version (`checkNotFinished` in `check/fix-check.ts`; a running check is a `checking:` row in `usage_counters`). The review page offers **Run the check** when there is none.
- After `acceptFix`, the new version has no check run and no findings, so `latestCheckRun` is null. Findings on the version before it stay `agreed`.

### Seeded check runs

They have `model = "seeded-demo"` (`SEEDED_MODEL` in `src/db/seed-story.ts`) because no model produced them. **The cache in SPEC section 7 step 12 must skip these**, or pasting a seeded ad would return canned results.

## Exports

### `src/lib/workflow.ts`

`Actor` is `{ assetId: string; actorId: string }`.

| Function | Transition |
|---|---|
| `createAsset(input): Promise<{ asset, version }>` | New `draft` with version 1. Input: `actorId, title, product, channel, audience, placement, launchDate, offerId?, contentText, fileMime?, fileData?` |
| `createVersion(Actor & { contentText, fileMime?, fileData?, note? }): Promise<{ asset, version, created }>` | Saves an edit. Keeps the state in `draft`, `changes_requested` and `fix_offered`; moves `approved` to `needs_re_review`. `created` is false if nothing changed. Keeps the file unless `fileData` is passed |
| `updateAssetUse(Actor & Partial<AssetUse>): Promise<Asset>` | Changes product, channel, audience or placement. Moves `approved` to `needs_re_review` |
| `submitAsset(Actor): Promise<Asset>` | `draft` to `with_compliance` |
| `resubmit(Actor): Promise<Asset>` | `changes_requested` to `with_compliance`. Needs a newer version than the one reviewed |
| `acceptFix(Actor): Promise<{ asset, version }>` | `fix_offered` to `approved`, with a new version authored by the reviewer |
| `declineFix(Actor): Promise<Asset>` | `fix_offered` to `with_compliance`. Needs the submitter's own newer version |
| `approve(Actor & { note? }): Promise<Asset>` | `with_compliance` or `needs_re_review` to `approved`. Fails with open or agreed findings |
| `approveWithFix(Actor & { fixText, note? }): Promise<Asset>` | Same states to `fix_offered`. `fixText` is the full ad text. Refused for a version with a file, or if a high code rule fires on the text |
| `requestChanges(Actor & { note? }): Promise<Asset>` | Same states to `changes_requested`. Needs a note or an agreed finding |
| `reopenForReReview({ assetId, actorId \| null, summary, detail? }): Promise<Asset>` | `approved` to `needs_re_review` without an edit, for example after an offer change |
| `withdrawOfferedFix({ assetId, actorId \| null, summary, detail? }): Promise<Asset>` | `fix_offered` to `needs_re_review` when the offer changes. The decision's `fix_status` becomes `withdrawn`, and the event type is `reopened` so the re-review screen shows why. A submitter's saved, unsubmitted edit stays as the current version and is what the reviewer sees |
| `logEvent({ assetId, versionId?, actorId \| null, type, summary, detail? }, tx?): Promise<void>` | Writes one audit event |
| `class WorkflowError` | A rule was broken. The message is safe to show |

None of these run a check. Call `runCheck(version.id)` after `createAsset`, `createVersion` and `updateAssetUse`.

### `src/lib/queries.ts`

| Function | Returns |
|---|---|
| `getAssetDetail(assetId): Promise<AssetDetail \| null>` | Ad, submitter, partner, offer, current and last reviewed version, findings with rules, latest check run, decisions, approval |
| `getAssetsForSubmitter(user): Promise<AssetListItem[]>` | The ads this marketer or affiliate may see, "Waiting on you" first |
| `getQueueLanes(): Promise<QueueLanes>` | `needs_review`, `re_reviews`, `fast_track`, `waiting_on_marketing`, sorted by risk and launch date |
| `getQueueLane(asset): QueueLane \| null` | The lane one ad belongs to |
| `getNextInQueue(excludeAssetId?): Promise<AssetListItem \| null>` | Next ad to review, or null when the queue is clear |
| `getFindingsForVersion(versionId): Promise<FindingWithRule[]>` | Findings with their rules, most severe first |
| `getLatestCheckRun(versionId): Promise<CheckRun \| null>` | Latest check of a version |
| `getVersion(versionId): Promise<AssetVersion \| null>` | One version with its file |
| `getVersionsForAsset(assetId): Promise<VersionWithAuthor[]>` | All versions, newest first, without file data |
| `getEventsForAsset(assetId): Promise<EventWithActor[]>` | History, newest first |
| `getDecisionsForAsset(assetId): Promise<DecisionWithReviewer[]>` | Decisions, newest first |
| `getApprovalRecord(assetId): Promise<ApprovalRecord \| null>` | What the current approval covers |
| `getRulesWithUsage(): Promise<RuleWithUsage[]>` | Rules with guidance, times flagged and dismiss rate |
| `getOffers(product?): Promise<Offer[]>`, `getOffer(offerId): Promise<Offer \| null>` | Offers |
| `getApprovedAssetsForOffer(offerId)`, `getFixOfferedAssetsForOffer(offerId)`: `Promise<Asset[]>` | Ads to send back when an offer changes |
| `getPartnerTrackRecords(): Promise<PartnerTrackRecord[]>`, `getPartnerTrackRecord(partnerId): Promise<PartnerTrackRecord \| null>` | Ads sent and first-pass rate |
| `getUser(userId): Promise<User \| null>`, `getUsersByIds(ids): Promise<User[]>` | Users |

`AssetListItem` has `asset, submitterName, partner, openFindings, unresolvedFindings, stateSince`.

### `src/lib/session.ts` and `src/lib/session-actions.ts`

| Function | Purpose |
|---|---|
| `getCurrentUser(): Promise<User>` | User from the `cp_user` cookie, Maya by default |
| `getHomePath(role): string` | `/queue` or `/ads` |
| `USER_COOKIE`, `DEFAULT_USER_ID`, `REVIEWER_ID`, `SWITCHABLE_USER_IDS` | Constants |
| `switchUserAction(formData): Promise<void>` | Server action. Fields `userId` and optional `redirectTo` |
| `resetDemoDataAction(): Promise<void>` | Server action. Restores the seed data |

### `src/lib/labels.ts`

| Export | Purpose |
|---|---|
| `STATE_INFO: Record<AssetState, StateInfo>` | The table in SPEC section 5 |
| `getStateLabel(state, role): string` | State label for this role |
| `getBallLabel(state): string` | "Submitter", "Reviewer" or "Nobody" |
| `hasTheBall(state, role): boolean` | Whether this role has to act |
| `getPrimaryAction(state, role): string \| null` | Text of the one primary button |
| `getNextStep(state, role): string` | One sentence on what happens next |
| `isReviewer(role): boolean` | Role check |
| `getSourceLabel(source, partnerName?): string` | "Affiliate: RateCompare" or "ClearPath marketing" |
| `formatDate(value)`, `formatDateTime(value)`, `formatDuration(ms)`, `formatLaunch(launchDate, now?)`: `string` | Dates in UTC, "3 days", "Launches in 3 days" |
| `daysUntil(launchDate, now?): number` | Days until launch, negative once passed |
| `PRODUCT_LABELS`, `CHANNEL_LABELS`, `SEVERITY_LABELS`, `RISK_LABELS`, `ROLE_LABELS`, `FINDING_STATUS_LABELS`, `DECISION_LABELS`, `RULE_TYPE_LABELS`, `CHECK_KIND_LABELS`, `PARTNER_STATUS_LABELS` | Display names |

### Other helpers

- `src/lib/access.ts`: `canAccessAsset(user, asset): boolean`
- `src/lib/rules/select-rules.ts`: `ruleApplies(rule, ad): boolean`, the rule selection in SPEC section 6
- `src/lib/content-hash.ts`: `contentHash(text, fileData?)`, `normaliseText(text)`
- `src/lib/approval.ts`: approval code, expiry and record
- `src/db/seed.ts`: `seedDatabase(db)`, `resetDatabase(db)`, `buildSeedData(now?)`
- `components/ui`: `Button`, `ButtonLink`, `SubmitButton`, `Card*`, `Badge`, `SeverityBadge`, `RiskBadge`, `StateBadge`, `AffiliateBadge`, `Field`, `Input`, `Textarea`, `Select`, `toOptions`, `Dialog`, `ConfirmButton`, `Tabs`, `EmptyState`, `Table`, `Td`
- `components/layout`: `PageHeader`, `StatusBanner`, `RoleNotice`, `SwitchUserButton`

## Deviations and assumptions

- **Check an ad** requires only the ad (text or file). A blank title is taken from the ad's first words, or "Untitled ad" for a file alone; blank audience and placement are stored as "General audience" and "Not specified" (`src/app/submit/defaults.ts`).
- **Landing page.** SPEC section 8 says both that `/` redirects to `/submit` on a first visit and that `/` shows a landing panel. It shows the panel; the marketer button goes to `/submit`.
- **Server actions** live in `session-actions.ts`, not `session.ts`, because client components can only import actions from a `"use server"` file.
- **Extra workflow functions:** `createAsset` and `updateAssetUse`, needed for the first submission and for "product/channel/audience/placement changed".
- **Declining a fix** is two steps, `createVersion` then `declineFix`, so that the check can run on the new text before it is submitted.
- **Approval record.** The covered use, content hash and reviewer are stored in the approval event's `detail.approval`, since the `assets` table in the spec has no columns for them. When an approved ad is reopened, its approval code, expiry and approved version are cleared; the history keeps them.
- **First-pass rate** is the share of decided ads whose first decision was a plain approval. "Approve with a fix" does not count.
- **Times flagged** counts a problem once, even when it is carried into later versions.
- **Reset demo data** keeps `usage_counters`, so a reset does not lift the AI rate limits or reuse approval codes.
- **Offer terms** also have `origination_fee_min` and `term_months_min`, so the ranges in the summaries can be checked. `term_months` is the maximum.
- **`OFFER-MATCH`** is left out of the rules checked when no offer is linked.
- **Overlapping rules:** `UDAAP-PREAPPROVED` covers loans and cards only, because `MORT-PREQUAL-WORDING` covers the same words for mortgages.
- **Rules without a link:** `UDAAP-URGENCY` and `UDAAP-CREDIT-IMPACT` have `sourceUrl = null`, because the research notes give no page for the statute itself. House and system rules have no link either. Show the citation as plain text.
- **Extra user:** Dan Whitlock (`u_dan`) owns the QuickCashDeals ads and is not in the switcher.
- **`cacheComponents` and `partialPrefetching`**, which `create-next-app` turns on, are off. Every page depends on a cookie and live data.
- **Vercel:** without `DATABASE_URL` the app stops with a clear error instead of trying to write an embedded database.

- **Edit details** (ad page, submitter). Title and launch date can change in any state (`updateAssetDetails`). Product, channel, audience, placement and linked offer go through `updateAssetUse`, which follows the editing rules: not while Compliance is reviewing; on an approved ad, or one with a fix waiting (the fix is withdrawn), it warns and reopens for re-review; otherwise the check runs again. A changed use also counts as a change when resubmitting. A re-check removes open findings from rules that no longer apply.
- **Approval expiry** is applied lazily by `expireApprovals()` in `workflow.ts`, called by the queue, ad page, review page and My submissions before they read. An ad whose `approval_expires_at` has passed moves to `needs_re_review` with "Approval expired on <date>". The row lock and state re-check make it happen once. Other pages (dashboard, offers) catch up on the next of those visits. One seeded ad (`a_maya_mortgage_page`) expires about ten days after a seed or reset.

## Reviewer (queue and review screen)

- **Code:** `src/app/queue`, `src/app/review`, `src/components/review`. `npm run verify:review` drives the reviewer's server actions on a throwaway database. Build first with `NEXT_DIST_DIR=.next-review npm run build`.
- **Stale pages.** Every reviewer action sends the version id and is refused if the ad has a newer version.
- **Changing your mind.** Before the decision, an agreed finding can be dismissed and a dismissed one agreed. A finding added by the reviewer can't be deleted, only dismissed.
- **"Remember this" on a dismissal** needs a note, which is saved as rule guidance. It is not offered on system rules.
- **New house rule with "Remember this" unticked.** A finding needs a rule, so the rule is created and switched off. A new house rule covers this ad's product (or all products, by choice), every channel and every source.
- **Approve with this fix and Request changes** are allowed while findings are still open, with a warning. Only plain Approve requires every finding to be dismissed, as in SPEC section 8.
- **Re-review grouping.** A finding from the last review that is not flagged again counts as fixed. If the words are still there and no check can confirm the fix (a reviewer's own finding, or the AI check did not run), it is listed under "Still open" with an "Add it again" button.
- **Inline Approve** on Fast-track is offered only when the current version has a completed check and no open or agreed findings.

## Check and submitter

- **Using the pipeline** (`src/lib/check/run-check.ts`): `runCheck(versionId)` after any new version or use change, `runCodeChecksOnly(versionId)` after an offer change. Both can be run again on the same version: existing findings and decisions on them are kept, new ones are added, and open ones that no longer fire are removed. Neither changes the ad's state.
- **`suggestedFix: ""`** means "remove the quoted words" (FDIC claims, injected instructions). `null` means there is no suggested fix.
- **Cache.** The verified AI answer is kept in the `check_completed` event's `detail.aiResult` under `detail.cacheKey`; there is no column for it in `check_runs`. Seeded runs have neither.
- **Outside my area:** added the `finding_left` event type in `src/lib/types.ts` (for "Leave for reviewer"), and the `verify:check` script in `package.json`.
- **Carry-over.** A finding is never `fixed_by_submitter` while its words are in the ad (`stillContains`, punctuation ignored). It is carried as open when its checker did not run, a reviewer added it, or the AI raised it and missed it this time (reason starts with `NOT_REDETECTED`). A code finding that no longer fires but whose words remain is only listed for the reviewer. Dismissals follow identical words only.
- **Two checkers.** `check/checkers.ts` says which rules also go to the AI (`aiAlso` in `seed-rules.ts`, no database column). `rule_ids_checked` holds only rules on which every assigned checker ran.
- **Normalisation.** `normalise` / `normaliseFigures` in `check/text.ts` keep a map back to the original; rules never see raw text.
- **Fixes.** `check/facts.ts` drops a suggested fix that states a figure, date or source nobody gave.
- **Edit this ad** (approved) warns first; the approval is withdrawn when the change is saved, because `createVersion` is only allowed before that point.
- **Uploaded files.** The type is read from the file's bytes. A PDF whose page count can't be read is rejected. Editing the text of an image ad does not change the image, so the submitter can replace or remove it.
- **AI request.** One call with structured output, no tools, `effort: "medium"`, 45 s timeout, one retry (none after a timeout). On the default model it also asks for the API's server-side refusal fallback (beta), and retries without it if the request is rejected. Not yet tried against the live API.
- **Providers** (`src/lib/check/providers/`). SPEC names only the Anthropic API; Gemini was added for a free option. A provider turns `ProviderRequest` (system text, user text, optional file, zod schema) into parsed JSON and does nothing else; `ai-check.ts` validates it, retries and picks the provider. Add safeguards there or in `run-check.ts`/`verify.ts`, never in a provider. `check_runs.model` is `provider/model`; the cache key includes both.
- **Gemini.** REST `POST /v1beta/interactions` with `fetch`, no SDK: one request, and no hidden retries to fight with ours. The Interactions API is what Google's docs recommend; `generateContent` is marked legacy. `store: false`, no tools, default safety settings and thinking level. Automated tests use `scripts/mock-gemini.ts` (`npm run verify:gemini`); it has been run live on the deployed site, though not with prompt version 2. Watch: GIF uploads (the API reference lists GIF, the image guide doesn't), and the exact bad-key and 429 error bodies.
- **Retry.** One, inside a 95 s budget with 45 s per attempt (routes allow 120 s). Never after a timeout. Gemini does not retry a bad key, unknown model or safety block; on a per-minute 429 it waits 2 s (or a `Retry-After` of up to 10 s) and only if that fits.
- **Settings:** `GEMINI_API_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY`, `REVIEW_PROVIDER`, `ANTHROPIC_API_KEY`, `REVIEW_MODEL`, `AI_CHECKS_PER_IP_PER_HOUR` (20), `AI_CHECKS_PER_DAY` (400).

## Memory, offers, dashboard

- **Memory** (`src/lib/rules/memory.ts`): functions throw `WorkflowError`, check that `createdBy` is a reviewer, and write no events, so the caller logs `rule_added` or `guidance_added` if the ad's history should show it.
- **Offer summaries** for the loan and card are written from the terms when an offer is saved. Only the mortgage summary is typed by hand.
- **Offer changes** send back approved ads and ads with a fix waiting (`withdrawOfferedFix`). Linked ads in `draft`, `with_compliance`, `needs_re_review` or `changes_requested` keep their state and have their code checks re-run (`offer_rechecked` event). AI findings are not re-run. A version the AI never saw is recorded as `ai_unavailable`, not as checked.
- **Dashboard definitions.** Median days and rounds per ad run to each ad's first approval; a round is one reviewer decision. Issues fixed before review counts findings fixed before the first submission. Queue means `with_compliance` and `needs_re_review`. Time split runs from state events, including time still running.
- **Rulebook for submitters** is read-only and does not name the ad a rule came from, which may be another partner's.
- **Guidance on a code-checked rule** is shown on that rule's finding cards (submitter and reviewer) for findings raised after the note was saved. It never changes what is flagged. Guidance on an AI-checked rule goes to the model, as before.
- **Check:** `npm run verify:admin` (throwaway database).
- **Outside my area:** the `verify:admin` script in `package.json`.
- Image or PDF with nothing read (no AI key): both the submitter and the reviewer are told no rule has checked the ad, never "code checks ran".
- Pasting more than 20,000 characters is no longer cut off silently: the field says how far over it is, and the server refuses it.

## Partners, approved library and exports

- **Partners** (`/partners`, reviewer): `src/lib/partners.ts`. Probation is changed only through `setPartnerStatus`. The queue has no partner check of its own: fast-track needs `risk = low`, and `updateRisk` in `run-check.ts` gives a probation partner's ad `high` when it is checked. So the status change also rewrites the risk of the partner's unapproved ads, and recomputes it from the last check when probation ends.
- **Probation history.** `events` needs an ad, so the change is logged on every ad of the partner as `details_changed` with `detail.reason = "partner_status"` (no `from`/`to`). The partner can read the reason. A partner with no ads would get no record; a `partner_events` table (or a nullable `events.asset_id`) would fix that.
- **Approved library** (`/approved`): `src/lib/library.ts`. Who sees what follows `canAccessAsset`, so a marketer sees their own ads and an affiliate their company's. Search filters in memory.
- **Exports** (`/api/export/approved`, `/api/export/review-log`, reviewer only): streamed CSV. `csvCell` puts an apostrophe before anything a spreadsheet would read as a formula. The review log has one row per decision and one per ad with none.
- **Check:** build, then `NEXT_DIST_DIR=<dist> npm run verify:partners` (port 3124, throwaway database).

## Checker, third pass

- `isDraftWording(finding)` in `check/text.ts` is true when a fix was written by the AI (and is not a removal). The screen should label it "Draft wording: check the facts". It is derived from `origin` and `suggestedFix`, so there is no new column.
- `normaliseFigures` also closes up words spelled out letter by letter. Only words in `SPELLED_WORDS` / `REJOINED` are joined.
- `verify.ts` `withoutNewClaims`: for prohibition rules (and house rules worded "never / do not"), an AI fix with new words becomes `""` if the quote stands alone, else `null`. A model's `""` now means "remove". `PROMPT_VERSION` is 5.
- New code rule `SMS-OPTOUT` (channel `sms`). It reaches a database on seed or reset.
- Settings: `AI_CHECKS_PER_IP_PER_DAY` (default 60), beside `AI_CHECKS_PER_IP_PER_HOUR` (20) and `AI_CHECKS_PER_DAY` (400).

## Submitter screens, polish

- **Text differences** (`src/components/ad/text-diff.ts`) compare by word, with figures such as `$40,000` and `5.99%` as one token. A sentence with more than three changes, or a changed run over eight words, is shown whole: old struck through, then new. The reviewer's `DiffText` rebuilds both versions from its parts and uses the same function. Test: `npx tsx scripts/verify-diff.ts`.
- **Applied fixes** are marked "Fix applied, not yet re-checked" until a new check; the list itself only changes then.
- **Uploads with no title** and no typed text are renamed from the words the check read (`src/app/submit/title-from-file.ts`), which adds a `details_changed` event.
- **Slow checks:** `CheckProgress` changes its message after 20 seconds.

## Reviewer progress and throughput

- **Progress strip** (queue, `src/lib/reviewer-stats.ts`): decisions today and since Monday; ads this reviewer decided today, with a bar of how many of those waiting at 00:00 they have decided; beside it, approvals of the last 30 days reopened for any reason but an offer change, and the share of answered findings dismissed. Days are UTC. There is no "minutes to decide": no event records a review being opened.
- **Dashboard pace:** decisions per reviewer per day = decisions in the last 7 or 30 calendar days ÷ (reviewers with a decision in the last 30 days × Mondays to Fridays in the window). Working days to clear = queue × working days ÷ team decisions, over 30 days, rounded up, ignoring new arrivals.
- **AI banner** (`components/review/check-banner.ts`) tells "not attempted" from "failed" and "not set up" by the words `run-check.ts` records. `verify:review` fails if those words change there.
- **Offer changes:** the Re-reviews lane groups ads reopened by the same change, and after a decision the next ad comes from the same group.
- **`verify:review`** also starts a second server on a database with a changed offer. It blanks the AI keys, so `.env.local` is not used.
