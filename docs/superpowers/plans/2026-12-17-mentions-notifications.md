# @Mentions and Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Colleagues can @tag each other in activity descriptions and opportunity customer need; tags render as photo pills; the tagged person gets a bell notification + toast on their next sync.

**Architecture:** One `MentionEditor` (Tiptap + mention node + our own caret-anchored Radix menu) replaces the textarea and the rich editor in the four in-scope fields. Text is stored as plain `@First Last`; pure helpers convert stored text/HTML ⇄ editor HTML by matching names against the colleague list. During `syncD365`, the freshly fetched activities/opportunities (already the incremental batch) are scanned for the current user's name and written to a local `notifications` table that feeds a title-bar bell.

**Tech Stack:** Next.js 14 static export, React 18, Tauri, SQLite (tauri-plugin-sql), Tiptap 3.22.x, Radix Popover/DropdownMenu, Zustand, sonner via `notify()`, Vitest + RTL + jsdom.

**Spec:** `docs/superpowers/specs/2026-12-17-mentions-notifications-design.md`

## Global Constraints

- pnpm only. Run affected tests only: `pnpm vitest run <path>`.
- Strict TS, no `any`, named exports, `'use client'` on client components, `@/` imports, PascalCase `.tsx` / camelCase `.ts`.
- Never silent `catch`: `console.error('[tag] …', err)`. Tags used here: `[sync]`, `[db]`, `[auth]`, `[activity]`, `[opportunity]`. Add a new `[mention]` tag to the CLAUDE.md tag list in Task 3.
- Stored format: plain `@First Last`. Names always via `formatDisplayName` (`src/lib/utils/nameUtils.ts:5`); `cloud_belux_users.name` holds raw D365 `fullname` ("Last, First").
- Menu opens **above** the `@` (`side="top"`, `align="start"`), flips below on collision; focus never leaves the editor.
- Notifications: one per (`entity_type`, `entity_id`); silent (already read, no toast) on the feature's first scan and on any sync with no watermark; toasts via `notify()`, collapse to one "N new mentions" toast when > 3.
- Bell list: latest 30; prune > 90 days; badge hidden at 0, capped `9+`.
- Every commit: version bump in `package.json`, `pnpm sync-version`, `.changelog/v{version}.md` (version header line, plain hyphen bullets, no tech terms). First commit of this branch bumps minor → `2.47.0`; later commits patch. Stage specific files only. Commit only when Dylan has approved committing for this run.
- Before adding any D365 field to a `$select`, verify the exact name (memory: a wrong field 400s the whole query and sync's `.catch` returns `[]`).

## Review Focus

1. **Text with an `@` that isn't a tag** (emails like `jan@acme.be`, `@Tom` with no such colleague, `@Tom Stevensson`) must stay plain text, never a pill → tests in Task 2.
2. **Opening and re-saving an old description without touching it** must produce byte-identical stored text (no stray `<p>`, no `&nbsp;`, no lost line breaks in plain fields) → round-trip tests in Task 2 and Task 5.
3. **Full re-sync / first launch after update** must not toast or create unread notifications for old tags → test in Task 8.
4. **Your own edits coming back from D365** (you tagged someone, push, re-pull) must not notify you; a record that tags you but was last edited by you also doesn't → test in Task 8.
5. **Colleague list empty or not yet synced** (first launch, offline): editor still works as a plain editor, `@` opens an empty-state menu, stored text untouched → test in Task 5.

---

### Task 1: Graph photo spike (gate, throwaway, no commit)

**Files:** none committed. Scratch script in the session scratchpad only.

- [ ] **Step 1:** In the running dev app (`pnpm tauri dev`), from DevTools console or a temporary debug button, call `getAccessToken(['User.Read'])` (`src/lib/auth/authHelpers.ts:7`) and `fetch('https://graph.microsoft.com/v1.0/users/<colleague email>/photo/$value', { headers: { Authorization: 'Bearer ' + token } })` for one colleague who has a photo.
- [ ] **Step 2:** Record the result. `200` + image → Task 4 is in. `403`/`401` → **skip Task 4**; `Avatar` shows initials only. `404` = that colleague has no photo; try another.
- [ ] **Step 3:** Remove any temporary code. Report outcome to Dylan before continuing.

---

### Task 2: Mention text helpers (pure)

**Files:**
- Create: `src/lib/mentions/mentionText.ts`
- Test: `src/lib/mentions/__tests__/mentionText.test.ts`

**Interfaces:**
- Produces:
  - `interface MentionColleague { id: string; name: string; email: string | null; photo: string | null }` (`name` already formatted "First Last")
  - `type MentionSegment = { kind: 'text'; text: string } | { kind: 'mention'; colleague: MentionColleague }`
  - `splitMentions(text: string, colleagues: MentionColleague[]): MentionSegment[]`
  - `mentionsName(text: string, fullName: string): boolean`
  - `plainTextToEditorHtml(text: string, colleagues: MentionColleague[]): string` — escape HTML, each `\n`-separated line → `<p>…</p>` (empty line → `<p></p>`), mentions → `<span data-type="mention" data-id="{id}" data-label="{name}"></span>`
  - `richHtmlToEditorHtml(html: string, colleagues: MentionColleague[]): string` — same mention wrapping, applied to text nodes only (DOMParser), leaves other markup intact
  - `editorHtmlToRichHtml(html: string): string` — replaces every `span[data-type="mention"]` with the text node `@{data-label}`

- [ ] **Step 1: Write failing tests** covering:
  - `splitMentions('Went to A with @Tom Stevens', [tom])` → `[text 'Went to A with ', mention tom]`
  - longest match wins: colleagues `Tom Stevens` and `Tom Stevens-Jones`, text `@Tom Stevens-Jones` → mention of the latter
  - no match when followed by a letter/digit: `@Tom Stevensson` → single text segment
  - email not matched: `mail jan@Tom Stevens` (no whitespace/start before `@`) → text only
  - unknown `@Someone` → text only; empty colleague list → text only
  - `mentionsName('hi @Dylan Hias.', 'Dylan Hias')` → `true`; `'@Dylan Hiasx'` → `false`; case-sensitive: `'@dylan hias'` → `false`
  - `plainTextToEditorHtml('a <b>\n\n@Tom Stevens', [tom])` → `'<p>a &lt;b&gt;</p><p></p><p><span data-type="mention" data-id="t1" data-label="Tom Stevens"></span></p>'`
  - round trip: `editorHtmlToRichHtml(richHtmlToEditorHtml('<p>with <b>@Tom Stevens</b></p>', [tom]))` → `'<p>with <b>@Tom Stevens</b></p>'`
- [ ] **Step 2:** `pnpm vitest run src/lib/mentions` → FAIL (module not found).
- [ ] **Step 3: Implement.** Build one regex from colleague names sorted by length desc, regex-escaped: `(?<=^|[\s(\[{"'])@(NAME1|NAME2|…)(?![\p{L}\p{N}_-])` with flag `u`. Map matched name back to colleague (first wins on identical names — spec tolerates duplicates).
- [ ] **Step 4:** `pnpm vitest run src/lib/mentions` → PASS.
- [ ] **Step 5: Commit** (`feat(mentions): text helpers`, v2.47.0, changelog line: `- New: groundwork for tagging colleagues`).

---

### Task 3: Colleague directory with photos

**Files:**
- Modify: `src/lib/db/client.ts` (migration v55: `CREATE TABLE IF NOT EXISTS colleague_photos (user_id TEXT PRIMARY KEY, photo TEXT, fetched_at TEXT NOT NULL)`; same table in the fresh-schema block)
- Create: `src/lib/db/queries/colleaguePhotos.ts`
- Create: `src/hooks/useColleagues.ts`
- Modify: `CLAUDE.md` (add `[mention]` to log tags)
- Test: `src/lib/db/queries/__tests__/colleaguePhotos.test.ts`, `src/hooks/__tests__/useColleagues.test.ts`

**Interfaces:**
- Consumes: `MentionColleague` (Task 2), `queryAllCloudBeluxUsers` (`src/lib/db/queries/cloudBeluxUsers.ts:20`)
- Produces:
  - `queryColleaguePhotos(): Promise<Map<string, { photo: string | null; fetchedAt: string }>>`
  - `upsertColleaguePhoto(userId: string, photo: string | null, fetchedAt: string): Promise<void>` (`photo = null` records "no photo" so it isn't refetched daily)
  - `useColleagues(): { colleagues: MentionColleague[]; loading: boolean }` — joins users + photos, `name` through `formatDisplayName`, sorted by name; module-level cache invalidated by `invalidateColleagues(): void` (exported, called after sync)

- [ ] **Step 1:** Failing tests (db mock pattern from `src/lib/db/queries/__tests__/users.test.ts`): upsert uses `INSERT … ON CONFLICT(user_id) DO UPDATE`; `useColleagues` returns `{ name: 'Dylan Hias', photo: 'data:…' }` for a row named `'Hias, Dylan'` with a photo, `photo: null` without.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement migration, queries, hook.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** (patch bump).

---

### Task 4: Fetch colleague photos during sync (skip if Task 1 denied)

**Files:**
- Modify: `src/lib/auth/graphApi.ts` (add fetcher next to the existing `/me/photo` one at :52)
- Modify: `src/lib/sync/syncService.ts` (after `syncCloudBeluxUsers` in `runFullSync`, ~line 121)
- Test: `src/lib/auth/__tests__/graphApi.colleaguePhoto.test.ts`

**Interfaces:**
- Produces: `fetchUserPhoto(email: string): Promise<string | null | 'error'>` — data URL on 200, `null` on 404, `'error'` otherwise (logged `[auth]`); `syncColleaguePhotos(): Promise<void>` in syncService — for colleagues whose photo row is missing or `fetched_at` older than 7 days, sequential fetch; `'error'` results are not stored (retry next sync); never throws.

- [ ] **Step 1:** Failing tests with mocked `fetch` + `getAccessToken`: 200 blob → `data:image/jpeg;base64,…`; 404 → `null`; 403 → `'error'` and `console.error` called with `[auth]`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (reuse the blob→data-URL code from the existing `/me/photo` fetcher; extract a shared helper only if it is literally duplicated). Call `syncColleaguePhotos()` wrapped so a failure logs `[sync]` and continues, then `invalidateColleagues()`.
- [ ] **Step 4:** Run → PASS. **Step 5: Commit** (patch).

---

### Task 5: MentionEditor + pill + read-only renderer

**Files:**
- Add dep: `@tiptap/extension-mention` pinned to the same minor as installed `@tiptap/react` (check `pnpm list @tiptap/react`; it pulls `@tiptap/suggestion`). Before writing code, Context7 the installed version's Suggestion `render()` props (`clientRect`, `items`, `command`, `query`) and Radix Popover `Anchor` `virtualRef` for the installed `@radix-ui/react-popover` (upgrade within ^1 if missing).
- Create: `src/components/mentions/MentionPill.tsx` (avatar 16px + name; initials fallback), `src/components/mentions/MentionMenu.tsx`, `src/components/mentions/MentionEditor.tsx`, `src/components/mentions/MentionText.tsx`
- Modify: `src/components/ui/rich-text-editor.tsx` — becomes the rich mode of `MentionEditor` (keep the export `RichTextEditor` as a thin wrapper `mode="rich"` so other callers are untouched)
- Test: `src/components/mentions/__tests__/MentionEditor.test.tsx`, `src/components/mentions/__tests__/MentionText.test.tsx`

**Interfaces:**
- Consumes: Task 2 helpers, `useColleagues()` (Task 3)
- Produces:
  - `MentionEditor({ value, onChange, mode, placeholder?, className?, editorClassName?, autoFocus? }: { value: string; onChange: (v: string) => void; mode: 'plain' | 'rich'; … })`
    - plain: load via `plainTextToEditorHtml`, emit `editor.getText({ blockSeparator: '\n' })` with Mention `renderText: ({ node }) => '@' + node.attrs.label`; no toolbar; StarterKit with headings/lists/bold etc. disabled; auto-grows (min 3 lines); `spellcheck="true"` on the editable.
    - rich: load via `richHtmlToEditorHtml`, emit `editorHtmlToRichHtml(editor.getHTML())`; existing toolbar.
    - The external-`value` sync effect compares against the last emitted value (not `getHTML()`), so typing never resets the caret.
  - `MentionText({ text, mode }: { text: string; mode: 'plain' | 'rich' })` — plain: `splitMentions` → text + `MentionPill`, `whitespace-pre-wrap`; rich: sanitize as today, then replace mention matches inside text nodes with pills (render via `html-react-parser` only if already installed; otherwise walk DOMParser nodes to React elements).
- Menu behaviour (`MentionMenu`): Radix `Popover` controlled by suggestion lifecycle, `Popover.Anchor virtualRef` whose `getBoundingClientRect` returns `props.clientRect()`; `side="top" align="start" sideOffset={4} avoidCollisions`; `onOpenAutoFocus={e => e.preventDefault()}`; items filtered by case-insensitive prefix on first name, last name, or full name; max height ≈ 8 rows, scrolls; rows = avatar + full name + job title muted; `role="listbox"`/`role="option"`, `aria-selected`; ArrowUp/Down wrap, Enter/Tab pick, Escape closes; empty state "No colleagues found" (and "Colleagues load after the first sync" when the list is empty). Styling: reuse `DropdownMenuContent` classes from `src/components/ui/dropdown-menu.tsx`.
- Pill: `inline-flex items-center gap-1 rounded-full bg-accent text-accent-foreground px-1.5 py-px text-[0.95em] align-baseline`, rendered via `ReactNodeViewRenderer` in the editor and directly in `MentionText`; atom node so Backspace deletes it whole.

- [ ] **Step 1: Failing tests:**
  - plain round trip: render `<MentionEditor mode="plain" value={'line 1\n\nwith @Tom Stevens'} onChange={spy} />`, trigger an edit that adds `!` at the end → `spy` last called with `'line 1\n\nwith @Tom Stevens!'`
  - rich round trip unchanged: value `'<p>hi <strong>@Tom Stevens</strong></p>'` mounted and blurred without edits → `onChange` not called
  - typing `@to` opens a listbox with option `Tom Stevens`; ArrowDown + Enter inserts it → emitted plain value ends with `@Tom Stevens `
  - Escape closes the menu without inserting
  - empty colleague list → typing `@x` shows "Colleagues load after the first sync", value stays `'@x'`
  - `MentionText` plain: `'with @Tom Stevens'` renders text `with ` + an element with accessible name `Tom Stevens`; `'mail jan@acme.be'` renders no pill
  (jsdom lacks layout: stub `clientRect` to a fixed DOMRect; assert listbox presence, not position.)
- [ ] **Step 2:** `pnpm vitest run src/components/mentions src/components/ui/__tests__` → FAIL.
- [ ] **Step 3:** Implement. Suggestion `render()` bridges to React with a ref-held setter (`onStart`/`onUpdate` set `{ items, clientRect, command }`, `onKeyDown` delegates to the menu's handler, `onExit` clears).
- [ ] **Step 4:** Run → PASS, and existing `rich-text-editor` tests still PASS.
- [ ] **Step 5: Commit** (patch).

---

### Task 6: Use MentionEditor / MentionText in the four fields

**Files:**
- Modify: `src/app/(app)/customers/CustomerDetailClient.tsx:697-707, 800-810` (call textarea → `mode="plain"`; rich editor calls already go through `RichTextEditor`)
- Modify: `src/components/activities/ActivityForm.tsx:174` (plain for call, rich otherwise — match the type logic in CustomerDetailClient)
- Modify: `src/components/opportunities/OpportunityWizard.tsx:436` (customer need, plain); also any opportunity edit dialog that edits `customerNeed` (grep `customerNeed` in `src/components/opportunities`)
- Modify (display): `src/components/activities/ActivityPreviewDialog.tsx:79`, `src/components/activity/ActivityPage.tsx:317` → `MentionText mode="rich"` (or plain for calls); `src/components/opportunities/OpportunityDetail.tsx:127-141` → `MentionText mode="plain"` for customer need
- Modify: `docs/help/activities.md`, `docs/help/opportunities.md` (how to tag: type `@`, pick a colleague, they're notified after their next sync)
- Test: extend the existing tests of each modified component if present (`__tests__` next to them); otherwise one RTL test per form asserting the field renders a `MentionEditor` (role `textbox`) and submits plain `@Name` text.

- [ ] **Step 1:** Failing tests: ActivityForm (call) submit with typed text → payload `description` is plain text, no HTML; OpportunityDetail renders a pill for `customerNeed: 'need @Tom Stevens'`.
- [ ] **Step 2:** Run affected tests → FAIL. **Step 3:** Swap components; keep every adjacent element as is (UI rule in CLAUDE.md). **Step 4:** Run → PASS; `pnpm lint`.
- [ ] **Step 5: Commit** (minor-feature visible here; changelog `- New: tag a colleague with @ in activity descriptions and an opportunity's customer need`).

---

### Task 7: Last-editor on pulled records

**Files:**
- Modify: `src/types/entities.ts` — add `modifiedById?: string | null; modifiedByName?: string | null` to `Activity` and `Opportunity` (optional: only set on freshly pulled D365 records; **not persisted** — the scan in Task 8 uses the in-memory batch, so no DB columns. This replaces the spec's "add modified_on/modified_by columns": the fetched arrays already are the `modifiedon > watermark` batch.)
- Modify: `src/lib/sync/d365Adapter.ts` — add `_modifiedby_value` to the `$select` of `fetchPhoneCalls`, `fetchAppointments`, `fetchAnnotations`, `fetchOpportunities`; map at :230, :254, :276, :418 (`modifiedById: d365._modifiedby_value ?? null`, `modifiedByName: formatted value through formatDisplayName ?? null`)
- Test: `src/lib/sync/__tests__/d365Adapter.test.ts`

- [ ] **Step 0: Verify field name** against live metadata before editing: `GET /api/data/v9.2/EntityDefinitions(LogicalName='phonecall')/Attributes(LogicalName='modifiedby')` (and `appointment`, `annotation`, `opportunity`) returns 200. Add `modifiedby` rows to `docs/d365-schema.md` for those entities.
- [ ] **Step 1:** Failing tests: each mapper sets `modifiedById`/`modifiedByName` (`'Stevens, Tom'` → `'Tom Stevens'`); each fetch URL's `$select` contains `_modifiedby_value`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. **Step 5: Commit** (patch).

---

### Task 8: Notifications table + mention scan in sync

**Files:**
- Modify: `src/lib/db/client.ts` — migration v56: `notifications (id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, customer_id TEXT, title TEXT NOT NULL, snippet TEXT, author_id TEXT, author_name TEXT, created_at TEXT NOT NULL, read_at TEXT, UNIQUE(entity_type, entity_id))`
- Create: `src/lib/db/queries/notifications.ts`
- Create: `src/lib/mentions/scanMentions.ts`
- Modify: `src/lib/sync/syncService.ts` — in `syncD365` after opportunities are written (~line 296), before the watermark is set
- Test: `src/lib/db/queries/__tests__/notifications.test.ts`, `src/lib/mentions/__tests__/scanMentions.test.ts`

**Interfaces:**
- Consumes: `mentionsName` (Task 2), `modifiedById/Name` (Task 7), `getAppSetting/setAppSetting` (`src/lib/db/queries/sync.ts:55,64`), `notify()` (`src/lib/notify.ts`), `stripHtml` (`src/lib/utils/htmlUtils`)
- Produces:
  - `type NotificationEntity = 'activity' | 'opportunity'`
  - `interface AppNotification { id; entityType: NotificationEntity; entityId; customerId: string | null; title; snippet: string | null; authorId: string | null; authorName: string | null; createdAt; readAt: string | null }`
  - `insertNotificationIfAbsent(n: AppNotification): Promise<boolean>` (`INSERT OR IGNORE`, returns whether a row was added)
  - `queryRecentNotifications(limit = 30): Promise<AppNotification[]>`, `queryUnreadNotificationCount(): Promise<number>`, `markNotificationRead(id: string): Promise<void>`, `markAllNotificationsRead(): Promise<void>`, `pruneNotifications(olderThanDays = 90): Promise<void>`
  - `findMentionNotifications(input: { activities: Activity[]; opportunities: Opportunity[]; me: { id: string; name: string }; now: string }): AppNotification[]` — pure: activities match on `stripHtml(description)`, opportunities on `customerNeed`; skip when `modifiedById === me.id` (fall back to `createdById` when `modifiedById` is absent); `title` = activity subject / opportunity subject; `snippet` = first 140 chars of the plain text around the mention; author = modifiedBy (fallback createdBy). `entityId` = the **local** id the upsert assigned (look up via `remoteId` → local id map returned/available from the existing preload maps; if unavailable, the plan-executor resolves it with one `SELECT id FROM activities WHERE remote_id IN (…)`).
  - `scanMentionsAfterPull(input: { activities: Activity[]; opportunities: Opportunity[]; silent: boolean }): Promise<number>` — resolves `me` (`useSyncStore.getState().callerD365UserId` → `cloud_belux_users` row name via `formatDisplayName`; fallback MSAL `account.name` via `formatDisplayName`; neither → log `[mention]` and return 0), inserts; when `silent`, sets `read_at = now`; when not silent, toasts each new one via `notify('Tom Stevens tagged you', { description: title })`, or one `notify('3+ new mentions')`-style `notify(\`${n} new mentions\`)` when n > 3; runs `pruneNotifications()`; never throws (logs `[mention]`).
- `silent` = `!lastSyncTs || (await getAppSetting('mentions_initialized')) !== '1'`; after the scan, `setAppSetting('mentions_initialized', '1')`. Pass `[...phoneCalls, ...appointments, ...annotations]` and `opportunities`.

- [ ] **Step 1: Failing tests** (`findMentionNotifications`):
  - activity by Tom with `'<p>with @Dylan Hias</p>'`, me = Dylan → one notification, author `Tom Stevens`
  - same but `modifiedById === me.id` → none
  - `modifiedById` absent and `createdById === me.id` → none
  - opportunity `customerNeed: 'ask @Dylan Hias'` → one, `entityType: 'opportunity'`
  - `'@Dylan Hiass'` → none
  - `scanMentionsAfterPull` with `silent: true` → inserted row has `read_at` set and `notify` not called; with `silent: false` and 5 matches → `notify` called once with `'5 new mentions'`
  - re-running with the same record → `insertNotificationIfAbsent` returns false, no toast
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement migration, queries, scan, hook into `syncD365` (wrap so a scan failure logs `[mention]` and sync still succeeds). **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** (patch).

---

### Task 9: Bell in the title bar

**Files:**
- Create: `src/store/notificationStore.ts` (`interface NotificationState { items: AppNotification[]; unread: number; load(): Promise<void>; markRead(id: string): Promise<void>; markAllRead(): Promise<void> }`, no persistence)
- Create: `src/components/layout/NotificationBell.tsx`
- Modify: `src/components/layout/TitleBar.tsx` (bell immediately left of the Online pill, ~line 47)
- Modify: `src/lib/sync/syncService.ts` (call `useNotificationStore.getState().load()` after the scan)
- Modify: `src/app/(app)/customers/CustomerDetailClient.tsx` — read `activity` search param and open `ActivityPreviewDialog` for it
- Modify: `docs/help/getting-started.md` or `activities.md` (bell section)
- Test: `src/components/layout/__tests__/NotificationBell.test.tsx`

**Behaviour:** icon button (`Bell` from lucide, 14px, same hit size as title-bar controls) with badge (`unread`, hidden at 0, `9+`). Radix `DropdownMenu` using the existing `DropdownMenuContent/Label/Item/Separator` from `src/components/ui/dropdown-menu.tsx`, `align="end"`, width ~360px, max-height scroll. Header: "Notifications" + text button "Mark all read" (disabled at 0 unread). Row: author `Avatar` (photo from `useColleagues`, initials fallback), "**{author}** tagged you on {title}", muted snippet (1 line, truncate), relative time; unread rows show a dot and `bg-accent/40`. Empty: "No mentions yet". Click: `markRead` then `router.push(entityType === 'activity' ? \`/customers?id=${customerId}&tab=activities&activity=${entityId}\` : \`/opportunities?id=${entityId}\`)`; if the record no longer exists locally, `notify('This item no longer exists')` instead of navigating. Load on mount and after each sync.

- [ ] **Step 1: Failing tests:** badge shows `3` for 3 unread and is absent at 0; `12` unread → `9+`; opening shows rows with "Tom Stevens tagged you on Meeting · Acme"; clicking an activity row calls `markRead` and `router.push('/customers?id=c1&tab=activities&activity=a1')`; "Mark all read" calls `markAllRead`; empty list shows "No mentions yet".
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `pnpm lint`.
- [ ] **Step 5: Commit** (minor: `- New: a bell at the top shows when a colleague tags you, with a pop-up when it arrives`).

---

### Task 10: Final verification

- [ ] `pnpm vitest run src/lib/mentions src/components/mentions src/components/layout src/lib/sync src/lib/db/queries` → all PASS.
- [ ] `pnpm lint` and `pnpm exec tsc --noEmit` → clean.
- [ ] Ask Dylan before any Playwright/browser check; if approved: open a customer, add a call with `@`, confirm the menu opens above the caret, pill renders, preview shows pill; close browser.
- [ ] Dispatch `silent-failure-hunter` on the branch diff in parallel with the final code review (branch touches sync, DB, network).
