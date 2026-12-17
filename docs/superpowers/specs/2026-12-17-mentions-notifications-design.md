# @Mentions and Notifications — Design

Date: 2026-12-17
Status: Draft, awaiting approval

## Intent

Colleagues should be able to tag each other in activity descriptions and an opportunity's customer need ("Went to customer A with @Tom Stevens"). In the app the tag shows as a highlighted pill with the colleague's profile photo and properly formatted full name. The tagged person gets a notification in the app. Dynamics keeps plain, readable text so the record still makes sense to people who only use D365.

## Goals

- Typing `@` in any supported field opens a colleague menu anchored at the caret, **above the `@` on the line being typed** (flips below when there's no room). Typing filters it (`@tom` → Tom Stevens); arrow keys, Enter/Tab to pick, Escape to close, mouse click to pick.
- The menu lists the same colleague list used by the customer CSM filter: `cloud_belux_users` (refreshed each D365 sync, `src/lib/db/queries/cloudBeluxUsers.ts`).
- Picking inserts a pill: `(photo) First Last`. Names formatted with `formatDisplayName` (`src/lib/utils/nameUtils.ts:5`), never "Last, First".
- Identical experience in every supported field: pills while typing, Backspace deletes a whole pill.
- Pills also render in read-only views (activity preview/page, opportunity detail, list previews show `@First Last` as text where HTML is stripped).
- Saved to D365 as plain text `@First Last`.
- Tagged user gets: a notification in a bell dropdown in the title bar, and a toast (via existing `notify()` in `src/lib/notify.ts`, which already honours mute/quiet hours) when the sync brings in a new tag.
- Colleague profile photos downloaded and cached locally; initials fallback.

## Non-goals

- Real-time delivery. There is no shared backend; notifications arrive on the recipient's next sync (default every 30 min, on launch, or manual).
- Tags in follow-ups, close description, or any field other than those listed below.
- Comment threads on opportunities.
- Notifications for things other than tags (assignments, due dates).
- Email/Teams notifications or OS-level notifications beyond what `notify()` already does.
- A full notifications page in the sidebar.

## Anti-goals

- A flood of notifications on first launch or after a full re-sync (`resetSyncWatermark`).
- Being notified twice for the same tag because a record was edited or re-pulled.
- Mangled D365 text (HTML or markup like `@[Name](id)` leaking into plain-text fields).
- Breaking existing editing: autosize, spellcheck, save/cancel flows of the converted fields.

## Constraints

- Only shared backend is D365. Detection happens client-side during sync.
- Stored text has no ids, so mentions are re-identified by matching `@Full Name` against the colleague list on display and on scan.
- Sync coverage: activities of all owners for local customers are pulled; opportunities only for Cloud Users – Belgium / Cloud Belux Sales owners (`syncService.ts:228-234`). Tags on opportunities outside that set are not seen. Accepted.
- Static Next.js export; no `node:` imports. Tauri guard via `isTauriApp()`.
- Graph token currently only has `User.Read`. Graph docs (profilephoto-get) list `User.Read` as sufficient for delegated work-account reads of `/users/{id|upn}/photo/$value`; tenant policy may still deny — must be verified with a spike first.
- Design system: existing `dropdown-menu.tsx` / `popover.tsx` (Radix), tokens and `cn()`; title bar pill style in `TitleBar.tsx`.

## Approaches

Considered for the input:

- **A. One custom mention editor built on Tiptap, used in every field (chosen).** Our own menu, pill NodeView, positioning (Radix `Popover.Anchor virtualRef` fed by the suggestion's caret rect, `side="top"`, collision flip) and keyboard handling. Plain mode (no toolbar, plain-text output) for call descriptions and customer need; rich mode keeps the existing toolbar for meeting/visit/note. Only way to get pills while typing in both field kinds; Tiptap is already installed; atomic delete for free. Cost: two fields stop being native textareas; adds `@tiptap/extension-mention` (MIT, uses `@tiptap/suggestion`).
- **B. Custom textarea mention box everywhere.** Rejected: rich fields lose formatting, no photo pill while typing (overlay technique can't fit avatars without caret drift), fragile atomic delete.
- **C. Tiptap mention in rich fields + custom textarea popup in plain fields.** Rejected: two implementations, inconsistent experience.

Chosen: A, by Dylan.

For the inbox: bell in the title bar with a dropdown (chosen) vs a sidebar Notifications page (rejected: sidebar churn for low volume).

## Design

### Fields in scope

| Entity | Field (local → D365) | Current editor | Mode |
|---|---|---|---|
| Activity: call | `activities.description` → phonecall `description` | Textarea | plain |
| Activity: meeting/visit | `activities.description` → appointment `description` | `rich-text-editor.tsx` (Tiptap, HTML) | rich |
| Activity: note | `activities.description` → annotation `notetext` | rich-text-editor | rich |
| Opportunity | `customer_need` → `customerneed` | Textarea (`OpportunityWizard.tsx:436`) | plain |

Editor sites: `CustomerDetailClient.tsx:697-707, 800-810`, `ActivityForm.tsx:174`, `OpportunityWizard.tsx:436`, plus any opportunity edit dialog editing customer need.

### Storage format

- Plain fields: plain text, mention serialised as `@First Last`, paragraphs joined with `\n`.
- Rich fields: existing HTML; mention serialised as the plain text `@First Last` inside the HTML (no custom tags or data attributes), so D365 and other clients see readable text.
- On load, text is parsed into mention nodes by matching `@` + a colleague's formatted full name (longest match first, case-sensitive, word boundary after). Unmatched `@Something` stays plain text.

### Mention editor component

- `MentionEditor` (client component) wrapping Tiptap with a minimal schema + our Mention node. Props: `value`, `onChange`, `mode: 'plain' | 'rich'`, plus existing placeholder/disabled props. Rich mode reuses the current toolbar from `rich-text-editor.tsx` (fold mention support into that component rather than duplicating it).
- Plain mode: auto-grows like the textarea it replaces, `spellcheck` on, Enter inserts a line break.
- Menu: colleague rows with avatar + full name, filtered by case-insensitive prefix match on first name, last name or full name; max ~8 visible, scrollable; keyboard nav with `aria-activedescendant` / listbox semantics; focus stays in the editor.
- Pill: inline, rounded, accent background, 16px avatar + name. Same component used in read-only rendering.

### Read-only rendering

- A `MentionText` renderer turns stored text/HTML into pills for the activity preview/page (`ActivityPreviewDialog.tsx:79`, `ActivityPage.tsx:317`) and opportunity detail (`OpportunityDetail.tsx:127-141`). HTML continues to be sanitised as today.
- Lists that strip HTML keep showing plain `@First Last`.

### Colleague photos

- Spike first, as its own gating phase: call `GET /users/{email}/photo/$value` with the existing `User.Read` token for one colleague. If denied, skip the photo-fetch work entirely; avatars use initials.
- If allowed: during sync (after the colleague list refresh), fetch photos for colleagues whose photo is missing or older than 7 days; store as a data URL in a separate `colleague_photos` table (`user_id`, `photo`, `fetched_at`), because `cloud_belux_users` is deleted and re-inserted on every refresh. 404 = no photo, remember that to avoid refetching daily. Failures logged with `[sync]`, never block sync.
- If denied: initials-only avatars, no consent change in this project.

### Detection and notifications

- **Last editor (Claude's call):** map D365 `_modifiedby_value` (+ FormattedValue, run through `formatDisplayName`) onto pulled activities and opportunities as in-memory `modifiedById/Name`. Not persisted: the fetched arrays in `syncD365` already are the `modifiedon > watermark` batch, so the scan runs on them directly and no `modified_on` column is needed. Verify the field names against `docs/d365-schema.md` before adding to `$select` (a wrong field 400s the whole query). Follow the positional-SQL rules in CLAUDE.md and add `MARKERS` for the new opportunity columns. The **author** of a tag is the last editor (`modified_by`), not the creator: tags are often added in a later edit.
- New table `notifications`: `id`, `entity_type` ('activity' | 'opportunity'), `entity_id`, `customer_id`, `title`, `snippet`, `author_id`, `author_name`, `created_at`, `read_at`. Unique on (`entity_type`, `entity_id`). `title` and `snippet` are snapshots taken at notification time (Claude's call), so the bell renders without joins.
- **Scan scope (Claude's call):** after each pull, scan activities and opportunities whose `modified_on` is newer than the sync watermark that was in effect before this pull, using the same watermark the pull itself used. Skip rows where `modified_by_id` is the current user.
- Match `@<current user's formatted full name>`. Current user's name: the `cloud_belux_users` row for `callerD365UserId`; fallback to the MSAL account display name through `formatDisplayName` if the user isn't in that list.
- Create a notification only if the mention is present and no notification exists yet for that record. One notification per record (Claude's call): a later edit or a second person tagging you on the same record doesn't notify again. Acceptable for v1.
- **No backfill / no flood (Claude's call):** on the feature's first run, and whenever the watermark is reset, the scan inserts any matches it finds as **already read** (silent, no toast). A record that already mentioned you therefore never pops up later as new. Only scans during normal incremental syncs create unread notifications.
- Shared first names are a non-issue: the menu shows every match (avatar + full name) and typing part of the last name narrows it (`@tom st`). Only identical full names are ambiguous in stored text; tolerated, both people match (Claude's call; rare in a team this size).
- Clicking a notification whose record no longer exists locally: mark read, show a "This item no longer exists" toast (Claude's call). Rows older than 90 days are pruned.
- After the scan, fire one toast per new notification via `notify()` (collapse to "N new mentions" when more than 3).
- Tags you add locally to your own record don't notify anyone until the record is pushed and the other person syncs. That's inherent and fine.

### Bell in the title bar

- Bell icon button to the left of the Online pill in `TitleBar.tsx`, with an unread-count badge (hidden at 0, `9+` cap).
- Click opens a Radix dropdown (existing `dropdown-menu.tsx` styling, same as other context menus): header "Notifications" + "Mark all read"; rows show author avatar, "**Tom Stevens** tagged you on Meeting · Acme", snippet, and relative time; unread rows have a dot/tinted background; empty state "No mentions yet".
- Clicking a row marks it read and navigates to the activity / opportunity.
- List shows the latest 30; older ones are pruned after 90 days.

### Docs

- New help section in `docs/help/activities.md` and `docs/help/opportunities.md` (how to tag), plus `docs/help/settings.md` if notification settings are touched.

## Left to the builder

- Exact Tiptap wiring (extension-mention vs a hand-rolled node on `@tiptap/suggestion`), as long as the behaviour above holds; check that the installed 3.22.x API exposes `clientRect`.
- Whether to bump Tiptap packages together if extension-mention needs a matching version.
- Where the scan hooks into `syncService.ts` and where the colleague-photo fetch lives.
- Exact migration number.
- Visual details within the design system tokens.

## Open risk

- Graph photo access for other users under the Ingram tenant — verify with the spike before building the photo part.
