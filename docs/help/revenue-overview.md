# Reports

**Reports** in the sidebar answers four questions about your business, one per tab: how revenue is moving, what is in the pipeline, how your accounts are doing, and how much work you have put in.

Two controls at the top apply to every tab.

- **Mine / Team** — whose figures you are looking at. **Mine** is your own accounts and your own deals. **Team** is every account in Benelux, not only the ones your team owns, which you can narrow to Belgium, the Netherlands or Luxembourg — while deals and activity under Team can only ever be the synced Cloud Belux team's.
- **Period** — the last 3, 6 or 12 months, or a complete calendar quarter inside the last 12 months.

Every figure comes from data already on your device, so Reports works offline. Refresh it with a sync.

## Growth

Where revenue went this period.

- **ARR today** — what your accounts bring in right now, with how many accounts have no matching revenue record
- **Net ARR movement** — new sales and upgrades less downgrades and cancellations
- **New opportunities** and **Won** — what you created and what you closed in the period
- Charts for where the revenue moved, which accounts grew or shrank, opportunities created per month, and won against lost with the win rate on top

## Pipeline

What is open right now.

- **Open pipeline** — the value and number of open deals
- **Weighted forecast** — the same deals with each one's stage probability applied
- **Average deal size** — the open deals that carry a value, so it does not reconcile with the Won tile on Growth
- **Win rate** — Win rate is by value, not by number of deals: euros won divided by euros won plus lost
- Charts for the pipeline by stage, by vendor and by sell type, what is expected to close per month, and the deals whose account has heard nothing for more than 30 days, from anyone

Deals whose expected close date has already passed get their own **Overdue** bar instead of being buried in a past month, and deals with no close date at all are counted underneath the chart rather than dropped.

## Accounts

Who you look after.

- **Accounts with ARR** out of the accounts in scope
- **Top-10 concentration** — how much of the revenue sits with the ten biggest
- **No open opportunity** — accounts with nothing in the pipeline, which is where there is room to work
- **Not contacted in 90 days**, counting accounts you have never contacted separately
- Accounts ranked by revenue, with open deals and last contact on the same line, and revenue split by segment, industry or country

## Activity

How much work went in.

- **Activities logged**, compared with the window of the same length just before
- **Accounts touched** out of the accounts in scope
- **Follow-ups completed** out of those due or completed in the period
- **Activities per won deal**
- Activity over time split by type, and accounts grouped by how long ago you last spoke to them

## What the numbers mean

**Revenue and pipeline are not subsets of one another.** Revenue figures cover every account in the region, whether or not anyone on the team owns them. Pipeline, won and lost, and activity cover only deals and activities belonging to team members whose records are synced. An account can carry revenue with no deal behind it, and a deal can sit on an account with no revenue yet.

**Under Mine, ownership is read differently per figure.** Revenue and account figures follow who owns the account. Deal figures follow who owns the opportunity. Activity figures follow who logged the activity. An account counts as contacted when *anyone* has logged something against it — coverage asks whether the account has been looked after, not by whom.

**Nothing goes back further than 12 months.** That is as far as the revenue data reaches, so no longer period is offered.

**The current month is left out** of every trend and every period total. It is not finished yet, and including it makes the last point on every chart look like a collapse.

**Money is counted in euros only.** Deals in another currency are counted and reported as excluded rather than converted, because no exchange rate is available in the app.

**Snapshot figures ignore the period.** Open pipeline, account counts, coverage and revenue today are all point-in-time and say so on the tile. Filtering them by a period would change what they mean.

**Stage conversion and deal velocity are not shown.** Opportunities carry no stage history, so there is no record of when a deal entered or left a stage. Any conversion rate or average days-in-stage figure would have to be guessed, and a guessed figure on a report is worse than no figure.

**A missing figure never reads as zero.** Where something cannot be computed — no deals closed, no revenue match, no value entered on a deal — the tile says so in words instead of showing 0.

**Revenue figures can be unavailable.** If you turned Power BI off in **Settings > Sync**, every ARR figure shows **Unavailable** and the account list is sorted by name. Deals, activities and contact dates keep working.
