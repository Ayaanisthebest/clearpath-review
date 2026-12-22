# Deploy to Vercel

You need a GitHub account, a Vercel account (the free Hobby plan is enough) and, for the AI check, either a Google account (Gemini, free) or a Claude Console account (paid). The steps follow the Vercel, Neon, Gemini and Claude documentation as of December 2026. If a button has been renamed since, look for the closest match.

The app is deployed at https://clearpath-review-dun.vercel.app on Vercel with Neon. Run the checks in step 6 after any deployment.

## 1. Put the code on GitHub

On github.com create a new, empty repository (no README, no .gitignore). Then, in the project folder:

```bash
git remote add origin https://github.com/YOUR-NAME/clearpath-review.git
git push -u origin HEAD:main
```

On the Hobby plan, keep the repository under your personal GitHub account: Vercel cannot deploy a private organisation repository on Hobby. For a private repository, the commits must also be authored by you (`git log -1 --format=%ae` should show an email on your GitHub account).

## 2. Get a key for the AI check

One of the two is enough. Don't put it in any file in the repository.

### Free: Gemini

1. Sign in at [aistudio.google.com/apikey](https://aistudio.google.com/apikey), accept the terms if asked, create an API key and copy it.
2. Leave billing off to stay on the free tier.
3. In Vercel it goes in `GEMINI_API_KEY` (step 3). If the project is already deployed, add it under **Settings > Environment Variables** and **Redeploy** (step 5).

Leave `REVIEW_MODEL` unset. If it holds a Claude model name, remove it.

What the free tier means, as read on 22 December 2026:

- **Model:** the app uses `gemini-3.5-flash-lite`, which the [pricing page](https://ai.google.dev/gemini-api/docs/pricing) lists as free of charge on the free tier.
- **Limits:** requests per minute, input tokens per minute and requests per day, counted per project; the daily count resets at midnight Pacific time. The [rate limits page](https://ai.google.dev/gemini-api/docs/rate-limits) does **not** publish the free numbers for this model. Check yours in [AI Studio](https://aistudio.google.com/rate-limit). When a limit is hit, the app says so and the ad goes to full human review.
- **Your data:** Google uses free-tier content and answers to improve its products, and human reviewers may read it. Its [terms](https://ai.google.dev/gemini-api/terms) say not to submit sensitive, confidential or personal information. (The terms apply the paid-service data rules to users in the EEA, Switzerland and the UK.) The app asks Google not to store requests (`store: false`), which does not change the terms.
- **Who may use it:** the same terms require the paid service for an app offered to users in the EEA, Switzerland or the UK, say the API is for professional or business use rather than consumer use, and require users to be 18 or over.

**The Gemini path has been run live on the free tier, though not since the latest prompt change.** Do the checks in step 6.

### Paid: Claude, with a spend limit

Anyone with the URL can run AI checks, so set the limit before you share it.

1. Sign in at [platform.claude.com](https://platform.claude.com) and add billing if asked.
2. Open [Spend limits](https://platform.claude.com/spending/spend-limits). Next to **Monthly spend limit**, choose **Set limit** (or **Adjust limit**) and enter an amount you are happy to lose.
3. Optional, to cap this app separately: on [Workspaces](https://platform.claude.com/settings/workspaces) choose **Create workspace**, open it, then **Spend limits** and **Change limit**. (The default workspace can't have its own limit.)
4. On [API keys](https://platform.claude.com/settings/keys), pick the workspace, choose **Create key** and copy the key.

## 3. Import the project into Vercel

1. In the Vercel dashboard choose **Add New… > Project** (or go to [vercel.com/new](https://vercel.com/new)).
2. Connect GitHub if asked, and import your repository.
3. Leave the framework (Next.js), root directory and build settings as they are.
4. Under **Environment Variables**, add `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` with your key. Mark it as a **Secret** if offered.
5. Choose **Deploy**.

This first build should succeed, but the site will show an error until it has a database. That is expected.

## 4. Add the Neon database

1. Open the [Neon page on the Vercel Marketplace](https://vercel.com/marketplace/neon) (or your project's **Storage** tab) and choose **Install**.
2. Choose **Create New Neon Account**, then your Vercel team.
3. Pick the **Washington, D.C. (US East)** region. The app's functions run there (`vercel.json` sets `iad1`); a database somewhere else makes every page slower. To use another region, change both.
4. Leave **Auth** and other extras off (the app doesn't use them), pick the free plan and choose **Create**.
5. Connect the database to your project for **Production** and **Preview**. Leave **Custom Prefix** empty, so the variable is called exactly `DATABASE_URL`.

Under your project's **Settings > Environment Variables** you should now see `DATABASE_URL` (the pooled connection, which is the one to use) among others.

Preview deployments share the production database unless you switch on **Create database branch for deployment > Preview** when connecting.

## 5. Redeploy

Variables only reach new deployments. Open **Deployments**, choose the **…** menu on the latest one, then **Redeploy**.

The first request creates the tables and loads the demo data. There is nothing to run by hand.

### Optional variables

Add these under **Settings > Environment Variables**, then redeploy.

| Variable | Default | What it does |
|---|---|---|
| `REVIEW_MODEL` | `gemini-3.5-flash-lite` or `claude-sonnet-5-6` | Model used for the AI check |
| `REVIEW_PROVIDER` | `anthropic` when both keys are set | `gemini` or `anthropic` |
| `AI_CHECKS_PER_IP_PER_HOUR` | `20` | AI checks one visitor may run per hour |
| `AI_CHECKS_PER_IP_PER_DAY` | `60` | AI checks one visitor may run per day |
| `AI_CHECKS_PER_DAY` | `400` | AI checks all visitors may run per day |

## 6. Check the live site

Use the project's production address (shown on the project overview, usually `your-project.vercel.app`), and open it in a private window. The longer address of a single deployment may ask visitors to sign in to Vercel; don't share that one.

- [ ] The home page loads with its two buttons. The first load can take a few seconds.
- [ ] **Check an ad**: choose **Sample personal loan ad**, then **Check my ad**. Findings appear.
- [ ] **The AI really ran:** there is no notice saying the AI check could not run or is not set up, and the findings include one about false urgency ("Only 20 spots left"), which only the AI checks.
- [ ] Paste an ad of your own and check it.
- [ ] Upload an image of an ad, ideally 3 to 4 MB. It should show on the ad page with the text read from it.
- [ ] **Submit to Compliance**, switch **Viewing as** to Priya Shah, and find the ad in the **Review queue**. Agree or dismiss its findings and make a decision.
- [ ] **Rulebook**, **Offers** and **Throughput** open.
- [ ] **Reset demo data** removes your test ads.

If the AI notice appears, the line under it says why. Check the key is set for Production and that you redeployed after adding it, then the provider's own limit (Gemini's rate limits, or your Claude spend limit) and the app's hourly and daily limits. For any error page, open the project's **Logs** in Vercel.

## Reset the demo data

Choose **Reset demo data** in the top bar. It resets the database for everyone using the site. The rate-limit counters are kept on purpose.

If the database itself is in a bad state, open it from the project's **Storage** tab, run the statement below in the query editor, then load any page. This erases everything, including approval numbering and rate limits.

```sql
drop table if exists events, decisions, findings, check_runs, asset_versions, assets,
  rule_guidance, rules, offers, users, partners, usage_counters cascade;
drop schema if exists drizzle cascade;
```

Then redeploy, so that no running server thinks the tables still exist.

## Redeploy

- **After a code change:** `git push` to `main`. Vercel builds and publishes it. New database migrations in `drizzle/` apply on the first request.
- **After changing a variable:** **Deployments > … > Redeploy**.

## Limits that shape the app

| Vercel limit (Hobby) | Value | Effect |
|---|---|---|
| Request body | 4.5 MB | Uploads are capped at 4 MB |
| Function duration | 300 s | The check pages ask for 120 s; one AI attempt times out after 45 s |
| Function size | 250 MB | Far below it |

Source: [Vercel Functions limits](https://vercel.com/docs/functions/limitations).

## Test against your own Postgres first (optional)

```bash
docker compose up -d
DATABASE_URL=postgres://postgres:postgres@localhost:54320/clearpath npm run verify:postgres
docker compose down
```

The script **erases the database it is given**. It refuses to run if it finds anything other than untouched demo data, so don't point it at the live site.
