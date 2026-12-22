# ClearPath Review

A marketing compliance review tool for ClearPath Financial, a **fictional** consumer lender (personal loans, credit cards, mortgage prequalification) that markets directly and through affiliates.

**Working assumption: much of a review cycle is waiting between rounds and reviewer time spent re-reading, so the product removes rounds and cuts reviewer minutes per ad. This is inferred from vendor surveys, not measured. The product records its own pace numbers, but has no measurement of real work.**

> Rules are illustrative, not legal advice. All companies, people and data are made up.

**Live demo: https://clearpath-review-dun.vercel.app** (Vercel, with Neon Postgres).

The AI check has been run live with Gemini's free tier: one text ad returned seven findings in about five seconds, and image and PDF checks were also run, with one transient failure in seven checks. Those runs were before the latest changes to the prompt and rules, which have been tested against stand-in models only. The Claude path has not been run live. With neither `GEMINI_API_KEY` nor `ANTHROPIC_API_KEY`, the code rules run and the screen says the AI check is not set up.

## Two-minute tour

No sign-in. Switch roles with **Viewing as** in the top bar. **Reset demo data** puts everything back (for everyone using that copy).

**As a marketer (Maya Chen)**

1. On *Check an ad*, paste your own ad or load a sample, and press **Check my ad**. Product, channel and launch date are preselected; everything else is optional.
2. Read the findings: quoted words, reason, rule, citation and, where possible, **Apply fix**.
3. **Submit to Compliance.**
4. **Approved**: your approved ads. **Reuse this wording** starts a new ad from one, with its text, product, channel, audience, placement and linked offer filled in. It is reviewed again as its own ad.

**As the reviewer (Priya Shah)**

5. **Review queue**: four lanes, sorted by risk and launch date. The strip on top shows your decisions today and this week, what you have cleared of today's queue, the median minutes from opening to decision, and two quality numbers beside them. Press **Start reviewing**.
6. Agree or dismiss each finding (`a`, `d`, `j`, `k`), or select words and add your own. Then **Approve**, **Approve with this fix** or **Request changes**.
7. Open a **Re-reviews** item: only what changed is shown.
8. **Offers**: raise the personal loan's minimum APR and the three approved ads that use it come back, grouped in the Re-reviews lane.
9. **Partners**: each affiliate's record, and probation with a reason.
10. **Approved**: search approved wording, and download the approved library or the full review log as CSV.
11. **Rulebook** and **Throughput** (decisions per reviewer per day, decisions per approved ad, median minutes to decide, and how long today's queue would take at the current pace).

The ads you see on first load have findings written by hand as demo history. No model produced them. Ads you submit go through the real pipeline. Median minutes reads "Not enough data yet" until three decisions have been made on ads that were opened first.

## How it raises throughput

**What it changes**

| Mechanism | What it removes |
|---|---|
| Check before submission | The round spent on basic, repeated corrections |
| Approve with a fix | A resubmission: once marketing accepts the reviewer's wording, it is approved |
| Change-only re-review | Re-reading the whole ad |
| Risk-sorted lanes and fast-track | Urgent or risky ads waiting behind clean ones. Fast-track needs a successful AI check and is still a human click |
| Offer change reopens affected ads | Hunting for approved ads with stale figures. Waiting fixes are withdrawn too |
| Reuse approved wording | Writing again what has already passed. The new ad is still reviewed |
| Decisions become house rules and guidance | Explaining the same judgement twice (the AI check reads guidance; code-checked rules show it on the finding) |

**What it measures now**, from whatever is in the workspace:

- **Decisions per reviewer per day**, over 7 and 30 days.
- **Decisions per approved ad**, up to its first approval.
- **Median minutes from opening to decision**, shown once three decisions can be timed. It is elapsed time, breaks included. Decisions made without opening the ad (inline Fast-track approval) are not counted.
- **Queue clearance at the current pace**, assuming nothing new arrives.
- Beside pace: approvals reopened afterwards (offer changes left out) and the share of findings dismissed.

**What remains assumed:** that these mechanisms save reviewer time and calendar days, and by how much. The demo history is invented, and the Excel-and-email baseline on the dashboard comes from vendor surveys. Showing a gain would need the same numbers from real work, before and after.

## How the AI is kept honest

- **Closed rule list.** The model may only report the rules it is given. Citations and links are stored with each rule; the model does not write them.
- **Quotes are verified in code.** A finding whose quoted words are not in the ad is dropped, as is one with an unknown rule. A finding about something *missing* has no quote to verify.
- **Mechanical rules are not left to the model.** APR wording, trigger terms, required statements, offer figures and similar are deterministic code (`src/lib/check/code-rules.ts`).
- **Wording rules are checked twice.** Approval, pre-approval, prequalification and FDIC claims go to the code patterns and to the model. A rule is listed under "No match found" only when every checker it needs has run.
- **Fixes may not invent facts.** A suggested fix with a figure, date or named source that is in neither the ad nor the linked offer is dropped. Where a rule says not to say something, a replacement that brings in a new claim becomes a removal or is withheld. Both are word-list heuristics. AI wording is marked "Draft wording: check the facts".
- **No approval without the check.** A reviewer's wording is checked before it is offered, and nothing can be approved until a check has finished. When an AI provider is configured, plain **Approve** is also refused until the AI has answered for that version; **Approve with this fix** and **Request changes** stay available. With no provider, the reviewer is warned and may approve.
- **No tools.** One request, structured output, validated again on return.
- **The ad is untrusted input.** Instructions aimed at a reviewer or an AI are usually reported as a high-severity finding; a paraphrase can get past the patterns and the model.
- **The AI never approves.** Only a reviewer's action, or marketing accepting a reviewer's wording, produces an approval.
- **Failure is visible.** Each check records whether the AI ran, was not tried, is not set up, or was tried and failed, and both sides are told which. A failed or missing AI check means high risk and full human review.
- **The provider can't change any of this.** Gemini or Claude only turns the instructions, the ad, an optional file and a schema into JSON (`src/lib/check/providers/`). The rule list, verification, timeout, retry, cache and limits are shared, and each check run records which provider and model answered.
- **A clean result is not a pass.** It reads "No known-rule matches. A reviewer still decides."
- **The wrong product is caught.** An ad whose words clearly advertise another product gets a high finding, with a one-click change. Each finding says whether it came from the exact check, the AI or a reviewer.

## Affiliates

- Affiliate ads are labelled with the partner's name, checked against the affiliate disclosure rule, and visible only to that partner and reviewers.
- **Partners** (reviewer): each affiliate's ads sent, first-pass rate, most-flagged rules, open and approved ads, and probation with a reason. A probation partner's unapproved ads are high risk, so none is fast-tracked.
- Affiliates paste or upload ads like anyone else. There is no intake by URL and nothing watches live pages.

## Assumptions

These are assumptions for design, not facts about any real company.

- A compliance team of about four reviewers.
- About 300 submissions a month, roughly 40% from affiliates.
- A 48-hour turnaround target.
- Today: 4–6 review rounds and 6–10 working days per ad. This comes from **vendor surveys**, not from measuring ClearPath.

## What an approval covers

One exact version, for one product, channel, audience and placement. It records the reviewer, time, approval code and a 12-month expiry date. Once that date passes the ad goes back to Compliance for re-review, and the approved banner counts down in the last 30 days.

Editing an approved ad's text or file reopens review, and so does changing its product, channel, audience, placement or linked offer (**Edit details** on the ad page), or a change to the offer's terms. Changing only the title or launch date does not.

## Data model

| Table | Holds |
|---|---|
| `assets` | One ad: its use, state, risk, current and approved version |
| `asset_versions` | Immutable numbered versions, each with a content hash (text read from an image is filled in by the check) |
| `check_runs`, `findings` | What was checked, what was flagged, and what happened to each finding |
| `decisions` | Approve, approve with fix, request changes |
| `events` | Append-only audit trail, including the approval record, what happened with the AI, and when a review was opened; dashboard times come from it |
| `rules`, `rule_guidance` | The rulebook and the team's notes on reading it |
| `offers` | Current terms, versioned |
| `users`, `partners`, `usage_counters` | People, affiliates, rate limits |

States: `draft` → `with_compliance` → `approved`, `fix_offered` or `changes_requested`, plus `needs_re_review`. All changes of state go through `src/lib/workflow.ts`.

Stack: Next.js (App Router), TypeScript, Tailwind, Drizzle, Postgres (embedded PGlite locally), and Gemini (REST) or Claude (Anthropic SDK) for the AI check.

## Evaluation

**How accurate is it on ads it has not seen?** On their first run against the labelled set of the time (59 ads, 35 of them adversarial inputs written independently of the rules), the code rules found **55%** of the problems with **80%** precision. Those inputs were then used to fix the rules, as were the cases added since, so today's perfect score is a regression test, not a measure of accuracy on unseen ads. **AI findings are not scored.**

`eval/cases.json` holds 83 short labelled ads.

| Code rules only | Ads | Found | Missed | Wrongly flagged | Recall | Precision | Ads exactly right |
|---|---|---|---|---|---|---|---|
| First run, before any fixes | 59 | 36 | 29 | 9 | 55% | 80% | 27 of 59 |
| After the first round of fixes (regression set) | 61 | 67 | 0 | 0 | | | 61 of 61 |
| New cases added, before fixing | 83 | 71 | 11 | 4 | | | 68 of 83 |
| Now (regression set) | 83 | 82 | 0 | 0 | | | 83 of 83 |

The 26 expected AI findings are left out of every row. A fair next step is a set of real ads labelled by a compliance reviewer and held back from development.

```bash
npm run eval                          # code rules only
GEMINI_API_KEY=... npm run eval       # adds the AI check (83 ads, at least 17 minutes)
ANTHROPIC_API_KEY=... npm run eval    # the same with Claude
```

With Gemini the script sends 5 requests a minute (`GEMINI_EVAL_RPM` changes that) and waits a minute when rate limited. The free tier and the app's daily limit may not allow a full run. Results are written to `eval/latest.json`.

## Known limits

Missing altogether:

- **Sign-in and permissions.** Anyone can switch to any role, including writing guidance the model reads. That text is sent as untrusted data and obvious instructions are refused, but the pattern list is not complete.
- **Notifications**, and integrations with the tools marketers use.
- **Assignment** of ads between reviewers, and bulk actions.
- **Monitoring of live affiliate pages**, and **intake by URL**.
- **State-specific rules.**
- **Legal review of the rules.** Citations are house policy labelled with the nearest federal source. Where a rule is company policy and not a legal requirement, its source says so.
- **A paid model.** The live runs used a free tier; Claude has not been run live.
- **Scoring of AI findings.** AI accuracy has not been measured, and the current prompt has not been run against a live model.
- Excel import (CSV export only), video and audio, auto-approval under a written policy, and retrieval (every applicable rule is sent to the model, which works until the rulebook reaches hundreds of rules).

Weak spots in what is there:

- The code rules are pattern lists. New phrasings get through them ("guar anteed" still does), and only the AI can catch those.
- The invented-fact test looks for figures, dates, source words and capitalised names. A made-up claim in ordinary words gets through, so read every fix.
- Text in an image or PDF is read by the model. If it misses a line, the code rules never see it. Without the AI, only typed text is checked.
- A finding whose quoted words are still in the new version is not marked fixed, even when words added around them fixed it. The reviewer confirms.
- A text fix cannot be offered for an ad with a file, and a version created by accepting a fix has no stored check of its own.
- The seeded demo ads carry hand-written check results that count as checked, so with a key set they can be approved without a real AI call.
- After an offer change, an earlier AI result still counts: the AI's part is about the wording, which did not change, and only the exact checks are re-run.
- Text-message ads are checked for opt-out wording only; consent itself cannot be checked from an ad. No check of the mortgage taxes-and-insurance statement or the NMLS Consumer Access address.
- Paraphrased or non-English instructions to a reviewer get past the patterns; only the AI may catch them. Text hidden in a PDF can be flagged without showing where it is.
- The wrong-product check is a word list. An ad with no tell-tale words, or one that mentions both products, is not caught.
- Ads from affiliates or with a file can still be fast-tracked.
- New house rules are read only by the **AI** check. Guidance on a code-checked rule is shown on its future findings; it never stops the rule flagging.
- Expired approvals are moved to re-review when someone next opens a page that lists them. There is no scheduled job.
- Probation changes are recorded on each of the partner's ads, so a partner with no ads gets no record.
- AI allowance: each visitor (a hashed IP address) has 20 checks an hour and 60 a day out of 400 for everyone. Several addresses together can still use up the day.
- Checks saved before a rule change keep their findings until the ad is checked again. An existing database keeps the old rules until **Reset demo data**.

## Run it locally

Needs Node 20.9 or later. No database to install.

```bash
npm install
cp .env.example .env.local   # optional: add GEMINI_API_KEY or ANTHROPIC_API_KEY
npm run dev                  # http://localhost:3000
```

The embedded database is created and seeded in `./.pglite` on the first request.

Checks: `npm run lint`, `npm run typecheck`, `npm run build`, `npm run eval` and `npm run verify:all`. The last runs every verify script below except `verify:postgres`, building the app for the two that drive a server. No API key is needed.

| Script | What it checks |
|---|---|
| `verify:diff` | The readable text differences |
| `verify:foundation` | Seed data and every state transition |
| `verify:check` | The check pipeline, with a fake model |
| `verify:gemini` | The Gemini provider, against a mock server |
| `verify:admin` | Rulebook memory, offer changes, dashboard numbers |
| `verify:partners` | Probation, the approved library and exports (needs a build) |
| `verify:review` | The reviewer's actions over HTTP (needs a build) |
| `verify:postgres` | The production path on a real Postgres (needs one; **erases it**) |

To run against a real Postgres, start one and set `DATABASE_URL`:

```bash
docker compose up -d
DATABASE_URL=postgres://postgres:postgres@localhost:54320/clearpath npm run dev
```

`DATABASE_URL=... npm run verify:postgres` builds the app and tests it end to end on that database. It refuses one that holds anything but demo data.

## Choosing the AI provider

No code change is needed; the environment decides.

| Set | Result |
|---|---|
| `GEMINI_API_KEY` (or `GOOGLE_GENERATIVE_AI_API_KEY`) | Gemini, `gemini-3.5-flash-lite` |
| `ANTHROPIC_API_KEY` | Claude, `claude-sonnet-5-6` |
| Both | Claude, unless `REVIEW_PROVIDER=gemini` |
| Neither | No AI check; code rules only |

`REVIEW_MODEL` overrides the model of whichever provider is in use, so clear it when you switch.

**Gemini's free tier.** Get a key at [Google AI Studio](https://aistudio.google.com/apikey). Google uses what you send on the free tier, and the answers, to improve its products, people may review it, and its [terms](https://ai.google.dev/gemini-api/terms) say not to submit sensitive, confidential or personal information. Use made-up ads only. The details and limits are in [DEPLOY.md](DEPLOY.md#2-get-a-key-for-the-ai-check).

## Deploy

Vercel with a Neon Postgres database: **[step-by-step instructions in DEPLOY.md](DEPLOY.md)**. The production path is tested against a local Postgres 16.

| Variable | |
|---|---|
| `DATABASE_URL` | Required when deployed. Migrations and seed data are applied on first use |
| `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` | One is needed for the AI check. Set a spend limit on a paid key |
| `REVIEW_PROVIDER` | `gemini` or `anthropic`, when both keys are set |
| `REVIEW_MODEL` | Default `gemini-3.5-flash-lite` or `claude-sonnet-5-6` |
| `AI_CHECKS_PER_IP_PER_HOUR`, `AI_CHECKS_PER_IP_PER_DAY`, `AI_CHECKS_PER_DAY` | Default 20, 60 and 400 |

## Not legal advice

The rules, citations and results in this tool are illustrative. They have not had legal review and are not a substitute for it.
