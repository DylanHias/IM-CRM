# Power BI Toggle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** The existing `syncScopePowerBi` setting becomes a real off switch: no Power BI calls, and "Unavailable" wherever Power BI data shows.

**Architecture:** Guards read `useSettingsStore.getState().syncScopePowerBi` at the API boundary and before token requests. Components subscribe to the same setting and swap figures for "Unavailable". Cached rows are never touched.

**Tech Stack:** TypeScript, React, Zustand, Vitest, RTL

**Spec:** docs/superpowers/specs/2026-12-18-powerbi-toggle-design.md

## Global Constraints
- Setting key stays `syncScopePowerBi`, default `true`; no new setting.
- Exact copy: "Unavailable"; "Power BI is turned off in Settings › Sync."
- Never delete cached data; never show a missing figure as zero.
- Each commit: version bump, `pnpm sync-version`, `.changelog/v{version}.md`.

## Review Focus
- Switched off with cached numbers present: no cached figure leaks anywhere.
- Switched off after "access denied" or while a sync runs: no new sync error.
- Switched off, then "Run full sync" from Debug (hardcodes `powerBi: true`): still no call.
- Toggled while a report is open: the account order updates without reopening.
- Deal figures on the same screens stay visible.

### Task 1: No calls while off (v2.52.0)
**Files:** Modify `src/lib/integrations/powerbi/{client,revenueService}.ts`, `src/lib/sync/syncService.ts`, `src/app/providers.tsx`, `src/components/revenue/RefreshButton.tsx`, `src/components/admin/{RevenueAdmin,PowerBiDiscovery,PowerBiSchemaViewer}.tsx`, `src/components/settings/SyncSettings.tsx`, `src/lib/settings/settingsIndex.ts`, `docs/help/sync.md`. Test: `powerbi/__tests__/client.test.ts`, `src/lib/sync/__tests__/customerChanges.test.ts`, `src/components/settings/__tests__/SyncSettings.test.tsx`, `src/components/revenue/__tests__/RefreshButton.test.tsx`.

**Produces:** `executeDaxQuery` rejects with `Power BI is turned off in Settings › Sync.` before `fetch`; `syncPowerBiArr()` resolves with no token request and no sync record.

- [ ] Tests: `executeDaxQuery` off rejects and `fetch` is not called, on calls it once; `syncPowerBiArr` off leaves `sync_records` empty and `customers.arr` unchanged; settings row "Power BI integration" toggles the key and disables the Power BI interval input; Refresh is disabled when off.
- [ ] Run them: the new "off" tests FAIL.
- [ ] Implement guards; launch refresh checks the setting before `getAccessToken`; admin buttons disabled when off.
- [ ] Run affected tests: PASS. Commit.

### Task 2: "Unavailable" labels (v2.52.1)
**Files:** Create `src/components/revenue/PowerBiUnavailable.tsx`. Modify `CustomerList.tsx`, `CustomerDetailClient.tsx`, `RevenueTabContent.tsx`, `effectiveArr.ts`, `GrowthTab.tsx`, `AccountsTab.tsx`, `reports/accounts.ts`, `docs/help/{customers,revenue-overview}.md`. Test: the matching `__tests__`.

**Interfaces:** `PowerBiUnavailable({ className?: string })` renders an EmptyState titled "Unavailable". `queryAccountsRanked(s, limit, offset, byName = false)`. `ArrSource` is `'powerbi' | 'synced' | 'none'`; the `synced` source label is "Power BI".

- [ ] Tests, each with cached figures present and the switch off: list row, Revenue tab, Growth and Accounts show "Unavailable" and no cached ARR; deal tiles and account names stay; `queryAccountsRanked(..., true)` returns names A to Z; toggling while Accounts is mounted reloads by name.
- [ ] Run them: FAIL.
- [ ] Implement. The Accounts data key includes the switch so a toggle reloads.
- [ ] Run affected tests, lint, type-check: PASS. Commit.
