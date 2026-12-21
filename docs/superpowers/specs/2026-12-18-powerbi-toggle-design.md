# Power BI integration toggle: design

Status: approved 2026-12-18

## Intent
Let each user choose whether the app uses Power BI. Off means no Power BI API calls, and every place that shows Power BI data says it is unavailable.

## Goals
- One switch: the existing `syncScopePowerBi` setting, relabelled "Power BI integration". Off for new installs; on for anyone who already synced with an earlier version (decided once at startup and saved). Added 2026-12-21 at the user's request.
- Off blocks every call: scheduled sync, full sync, launch refresh, manual refresh, admin tools.
- Off shows "Unavailable" instead of cached numbers; on restores them at once from the local database.

## Non-goals
- Deleting cached Power BI data.
- Changing opportunity ARR or the dashboard's Lifetime ARR (both come from deals).
- Changing the D365 or push scopes.

## Constraints
- UI reads Power BI data from the local database only.
- A missing figure must never read as zero.
- Users who already have the switch off will see "Unavailable" after updating.
- "Reset to defaults" in Sync settings turns Power BI off.

## Approaches
1. **Make the existing switch a real off switch (picked).** One source of truth, no migration.
2. Add a separate master toggle. Rejected: two switches for one thing can contradict each other.
3. Clear cached data when switched off. Rejected: switching back on needs a full download.

## Design
- **Calls:** `executeDaxQuery` refuses when the setting is off. The launch refresh and `syncPowerBiArr` return before requesting a token or writing a sync record.
- **Settings:** renamed row; refresh interval disabled while off; settings search index updated.
- **Customers:** list, header and Revenue tab show "Unavailable" for ARR. The Revenue tab says Power BI is turned off in Settings and disables Refresh.
- **Mislabelled source:** `customers.arr` is written by the Power BI sync (the D365 adapter always maps it to null), so it is hidden too, and its "Dynamics 365" label is corrected.
- **Reports:** only ARR tiles and panels in Growth and Accounts show "Unavailable". The account list stays, sorted by name, without ARR.
- **Iris:** nothing to do. The assistant is no longer in the app; its query file is only imported by tests.
- **Admin:** Power BI tools disabled while off.
- **Help:** sync, customers and any reports text updated.

## Left to the builder
Component structure, exact wording beyond the above, and test layout.
