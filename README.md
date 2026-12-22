# ClearPath Review

A marketing compliance review tool for ClearPath Financial, a **fictional** consumer lender (personal loans, credit cards, mortgage prequalification) that markets directly and through affiliates.

**Working assumption: much of a review cycle is waiting between rounds and reviewer time spent re-reading, so the product removes rounds and cuts reviewer minutes per ad. This is inferred from vendor surveys, not measured, and the product does not yet measure throughput itself.**

> Rules are illustrative, not legal advice. All companies, people and data are made up.

**Live demo: https://clearpath-review-dun.vercel.app** (Vercel, with Neon Postgres).

> The AI check has been run live with Gemini's free tier: one text ad returned seven findings in about five seconds, and image and PDF checks were exercised by a reviewer, with one transient failure in seven checks. Those runs were before the latest changes to the prompt and rules, which have been tested against stand-in models only. The Claude path has not been run live. With neither `GEMINI_API_KEY` nor `ANTHROPIC_API_KEY`, the code rules run and the screen says the AI check did not.

## Two-minute tour

No sign-in. Switch roles with **Viewing as** in the top bar. **Reset demo data** puts everything back (for everyone using that copy).

**As a marketer (Maya Chen)**

1. **Paste your own ad** on *Check an ad* and press **Check my ad**. Product, channel and launch date are preselected; everything else is optional. Sample ads are there too.
2. Read the findings: quoted words, reason, rule, citation and, where possible, **Apply fix**.
3. **Submit to Compliance.**

**As the reviewer (Priya Shah)**

4. **Review queue**: four lanes, sorted by risk and launch date. Press **Start reviewing**.
5. Agree or dismiss each finding (`a`, `d`, `j`, `k`), or select words and add your own. Then **Approve**, **Approve with this fix** or **Request changes**.
6. Open a **Re-reviews** item: only what changed is shown.
7. **Offers**: raise the personal loan's minimum APR and the three approved ads that use it come back.
8. **Rulebook** and **Throughput**.

The ads you see on first load have findings written by hand as demo history. No model produced them. Ads you submit go through the real pipeline.

## How it raises throughput

| Mechanism | What it removes |
|---|---|
| Check before submission | The round spent on basic, repeated corrections |
| Approve with a fix | A resubmission: once marketing accepts the reviewer's wording, it is approved |
| Change-only re-review | Re-reading the whole ad |
| Risk-sorted lanes and fast-track | Urgent or risky ads waiting behind clean ones. Fast-track needs a successful AI check and is still a human click |
| Offer change reopens affected ads | Hunting for approved ads with stale figures. Waiting fixes are withdrawn too |
| Decisions become house rules and guidance | Explaining the same judgement twice (the AI check reads guidance; code-checked rules show it on the finding) |

## How the AI is kept honest

- **Closed rule list.** The model may only report the rules it is given. Citations and links are stored with each rule; the model does not write them.
- **Quotes are verified in code.** A finding whose quoted words are not in the ad is dropped, as is one with an unknown rule. A finding about something *missing* has no quote to verify.
- **Mechanical rules are not left to the model.** APR wording, trigger terms, required statements, offer figures and similar are deterministic code (`src/lib/check/code-rules.ts`).
- **Wording rules are checked twice.** Approval, pre-approval, prequalification and FDIC claims go to the code patterns and to the model. A rule is listed under "No match found" only when every checker it needs has run.
- **Fixes may not invent facts.** A suggested fix with a figure, date or named source that is in neither the ad nor the linked offer is dropped. This is a heuristic.
- **A reviewer's wording is checked before it is offered**, and nothing can be approved until a check has finished.
- **No tools.** One request, structured output, validated again on return.
- **The ad is untrusted input.** Instructions aimed at a reviewer or an AI are usually reported as a high-severity finding; a paraphrase can get past the patterns and the model.
- **The AI never approves.** Only a reviewer's action, or marketing accepting a reviewer's wording, produces an approval.
- **Failure is visible.** No key, rejected key, timeout, rate limit, safety block or "this is not an ad I can assess" gives a clear message, high risk and full human review.
- **The provider can't change any of this.** Gemini or Claude only turns the instructions, the ad, an optional file and a schema into JSON (`src/lib/check/providers/`). The rule list, verification, timeout, retry, cache and limits are shared code both go through, and each check run records which provider and model answered.
- **A clean result is not a pass.** It reads "No known-rule matches. A reviewer still decides."
- **The wrong product is caught.** An ad whose words clearly advertise another product gets a high finding, with a one-click change. Each finding says whether it came from the exact check, the AI or a reviewer.

## What an approval covers

One exact version, for one product, channel, audience and placement. It records the reviewer, time, approval code and a 12-month expiry date. Once that date passes the ad goes back to Compliance for re-review, and the approved banner counts down in the last 30 days.

Editing an approved ad's text or file reopens review, and so does changing its product, channel, audience, placement or linked offer (**Edit details** on the ad page), or a change to the offer's terms. Changing only the title or launch date does not.

## Assumptions

These are assumptions for design, not facts about any real company.

- A compliance team of about four reviewers.
- About 300 submissions a month, roughly 40% from affiliates.
- A 48-hour turnaround target.
- Today: 4–6 review rounds and 6–10 working days per ad. This comes from **vendor surveys**, not from measuring ClearPath.

The dashboard shows that baseline beside numbers computed from the demo data. The demo history is invented, so the comparison shows what would be measured, not a proven improvement.

## Data model

| Table | Holds |
|---|---|
| `assets` | One ad: its use, state, risk, current and approved version |
| `asset_versions` | Immutable numbered versions, each with a content hash (text read from an image is filled in by the check) |
| `check_runs`, `findings` | What was checked, what was flagged, and what happened to each finding |
| `decisions` | Approve, approve with fix, request changes |
| `events` | Append-only audit trail, including the approval record; dashboard times come from it |
| `rules`, `rule_guidance` | The rulebook and the team's notes on reading it |
| `offers` | Current terms, versioned |
| `users`, `partners`, `usage_counters` | People, affiliates, rate limits |

States: `draft` → `with_compliance` → `approved`, `fix_offered` or `changes_requested`, plus `needs_re_review`. All changes of state go through `src/lib/workflow.ts`.

Stack: Next.js (App Router), TypeScript, Tailwind, Drizzle, Postgres (embedded PGlite locally), and Gemini (REST) or Claude (Anthropic SDK) for the AI check.

## Left out, and next

Left out on purpose:

- Real sign-in and permissions. Anyone can switch to any role.
- Monitoring of live affiliate pages.
- Notifications, and integrations with the tools marketers use.
- Retrieval: every applicable rule is sent to the model, which works until the rulebook reaches hundreds of rules.
- Auto-approval of exact matches under a written policy.
- Video and audio.

Known gaps:

- New house rules are read only by the **AI** check. Guidance on a code-checked rule is shown on its future findings; it never stops the rule flagging.
- Expired approvals are moved to re-review when someone next opens the queue, an ad or My submissions. There is no scheduled job.
- Images and PDFs are read by the AI. Without it, only typed text is checked.

## Known limits

- The code rules are pattern lists. New phrasings get through them, and only the AI can catch those.
- AI accuracy has not been measured, and the current prompt has not been run against a live model.
- The invented-fact test looks for figures, dates, source words and capitalised names. A made-up claim in ordinary words gets through, so read every fix.
- Text in an image or PDF is read by the model. If it misses a line, the code rules never see it.
- A finding whose quoted words are still in the new version is not marked fixed, even when words added around them fixed it. The reviewer confirms.
- A text fix cannot be offered for an ad with a file, and a version created by accepting a fix has no stored check of its own.
- No check of the mortgage taxes-and-insurance statement or the NMLS Consumer Access address.
- Anyone can act as the reviewer, including writing guidance the model reads. That text is sent as untrusted data and obvious instructions are refused, but the pattern list is not complete.
- Citations are house policy labelled with the nearest federal source and have not had legal review.
- No state-specific or SMS rules (no TCPA consent or STOP wording).
- Affiliates have no intake by URL, and nothing monitors live pages.
- No notifications, assignment, search or bulk actions, and no sign-in.
- Throughput gain is not measured. The demo history and its baseline comparison are invented or from vendor surveys.
- Code rules still miss spaced-out or hyphenated words, "F.D.I.C. insured", "when you apply you're approved instantly", and an email that says you cannot unsubscribe.
- Code rules still flag "unlike lenders who advertise no credit check loans", and miss affiliate disclosures worded "receives compensation" or "pays us".
- Paraphrased or non-English instructions to a reviewer get past the patterns; only the AI may catch them. Text hidden in a PDF can be flagged without showing where it is.
- The wrong-product check is a word list. An ad with no tell-tale words, or one that mentions both products, is not caught.
- Ads from affiliates or with a file can still be fast-tracked.
- One visitor can use up the day's AI allowance (20 an hour against 400 a day).
- Checks saved before these changes keep their findings until the ad is checked again. An existing database keeps the old wording of the intro-rate rule until **Reset demo data**.

## Run it locally

Needs Node 20.9 or later. No database to install.

```bash
npm install
cp .env.example .env.local   # optional: add GEMINI_API_KEY or ANTHROPIC_API_KEY
npm run dev                  # http://localhost:3000
```

The embedded database is created and seeded in `./.pglite` on the first request.

Checks: `npm run lint`, `npm run typecheck`, `npm run build`, `npm run verify:foundation`, `npm run verify:check`, `npm run verify:gemini`, `npm run verify:admin`, and `NEXT_DIST_DIR=.next-review npm run build && npm run verify:review`.

To run against a real Postgres instead, start one and set `DATABASE_URL`:

```bash
docker compose up -d
DATABASE_URL=postgres://postgres:postgres@localhost:54320/clearpath npm run dev
```

`DATABASE_URL=... npm run verify:postgres` builds the app and tests it end to end on that database. It **erases** the database, and refuses one that holds anything but demo data.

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

Vercel with a Neon Postgres database: **[step-by-step instructions in DEPLOY.md](DEPLOY.md)**.

The production path is tested against a local Postgres 16. It is deployed at https://clearpath-review-dun.vercel.app on Vercel with Neon.

| Variable | |
|---|---|
| `DATABASE_URL` | Required when deployed. Migrations and seed data are applied on first use |
| `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` | One is needed for the AI check. Set a spend limit on a paid key |
| `REVIEW_PROVIDER` | `gemini` or `anthropic`, when both keys are set |
| `REVIEW_MODEL` | Default `gemini-3.5-flash-lite` or `claude-sonnet-5-6` |
| `AI_CHECKS_PER_IP_PER_HOUR`, `AI_CHECKS_PER_DAY` | Default 20 and 400 |

## Evaluation

**How accurate is it on ads it has not seen?** On their first run against the labelled set of the time (59 ads, 35 of them adversarial inputs written by an independent reviewer), the code rules found **55%** of the problems with **80%** precision. Those inputs were then used to fix the rules, so today's perfect score on them is a regression test, not a measure of accuracy on unseen ads. **AI findings are not scored.**

`eval/cases.json` holds 61 short labelled ads.

```bash
npm run eval                          # code rules only
GEMINI_API_KEY=... npm run eval       # adds the AI check (61 API requests, about 13 minutes)
ANTHROPIC_API_KEY=... npm run eval    # the same with Claude
```

With Gemini the script sends 5 requests a minute (`GEMINI_EVAL_RPM` changes that) and waits a minute when rate limited. The free tier and the app's daily limit may not allow a full run.

Results are written to `eval/latest.json`.

**Code rules only:**

| Code | Ads | Found | Missed | Wrongly flagged | Recall | Precision | Ads exactly right |
|---|---|---|---|---|---|---|---|
| First run, before the review's fixes | 59 | 36 | 29 | 9 | 55% | 80% | 27 of 59 |
| Now (regression set, used to write the fixes) | 61 | 67 | 0 | 0 | | | 61 of 61 |

- The 26 expected AI findings are left out of both rows.
- A fair next step is a set of real ads labelled by a compliance reviewer and held back from development.

## Affiliates, approved ads and Excel

- **Partners** (reviewer): each affiliate's ads sent, first-pass rate, most-flagged rules, open and approved ads, and probation with a reason. A probation partner's open ads are high risk, so none is fast-tracked.
- **Approved**: search approved wording by words in the ad, product, channel, partner or approval code. It shows what each approval covers. Submitters see only their own and can copy wording into a new check.
- **CSV export** (reviewer): the approved library and the full review log, for the audit trail and for teams that work in Excel. There is no Excel import.

## Checker changes, third pass

This section replaces the older statements above where they differ.

- **Code rules now catch** claim words split by spaces, dots or hyphens ("g u a r a n t e e d", "F.D.I.C. insured"), "when you apply you're approved instantly", and an email saying you cannot unsubscribe. They no longer flag "unlike lenders who advertise no credit check loans", "receives compensation" or "pays us" disclosures, or a "Manage preferences" footer. Other splits, such as "guar anteed", still get past them.
- **Rules say only what their sources say.** Where a rule is company policy and not a legal requirement, its source reads "ClearPath policy (see …)". The payment trigger rule covers all four terms in 12 CFR 1026.24(d)(1). Text ads have an opt-out rule (ClearPath policy; consent itself cannot be checked from an ad). An existing database keeps the old rules until **Reset demo data**.
- **AI fixes:** where a rule says not to say something, a replacement that brings in a new claim becomes a removal, or is withheld. This is a word-list heuristic.
- **AI allowance:** each visitor (a hashed IP address) has 20 checks an hour and 60 a day (`AI_CHECKS_PER_IP_PER_DAY`), out of 400 a day for everyone. One address can no longer use up the day; several together still can.

**Evaluation, code rules only, 83 ads.** The new cases were written from the reviews and then used to make the fixes, so the "after" row is a regression test, not a measure of accuracy on unseen ads. AI findings (26 expected) are not scored.

| Code | Found | Missed | Wrongly flagged | Ads exactly right |
|---|---|---|---|---|
| Before this pass | 71 | 11 | 4 | 68 of 83 |
| After | 82 | 0 | 0 | 83 of 83 |
