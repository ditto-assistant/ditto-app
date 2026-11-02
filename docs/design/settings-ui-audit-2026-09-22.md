# Settings UI/UX audit

Audit date: September 22, 2026. This is an audit and remediation backlog; no application code was changed during this pass.

## Assessment

Settings still feels like several different interfaces assembled inside one shell. The largest visual problem is inconsistent structure: headings, descriptions, fields, cards, and actions use different alignment and spacing rules. Reducing font sizes alone has left small text inside oversized rows. Several screens also put explanations or secondary configuration ahead of the task named in navigation.

There are functional issues underneath the visual problems. The highest-priority reproduced defect is clipped Appearance controls when both desktop navigation columns are present. Other confirmed findings include contradictory company eligibility, a broken saved-account image, and distorted avatars. Source review found save paths that can misrepresent what persisted, missing recovery states, and accessibility gaps.

No P0 issue was established. P1 below means a high-priority interaction obstruction; P2 means a functional, accessibility, or substantial usability defect; P3 means hierarchy, consistency, or polish.

## Coverage and evidence

- Live application: `http://localhost:3000`.
- Serving checkout verified through listener PID 39790: `/Users/gothard/.codex/worktrees/ditto-mockup-integration/ditto-app`.
- Branch: `codex/mockup-real-app-20260921`. This checkout has uncommitted work; this is a snapshot audit of the running working tree, not a claim about a deployed PR.
- All 15 visible Settings sections were inspected at 1280 × 720 and 390 × 844, including scrolling beyond the first screen.
- Additional checks: Appearance at 1024 × 768 with the app sidebar expanded; Appearance at 320 × 740; representative Tide light checks; nested Profile → Account settings; expanded viewer-company details; keyboard-shortcut capture and Escape cancellation.
- Three subagents reviewed account/billing, preferences/accessibility, and advanced/data/support source paths independently while the main agent inspected the browser.
- Screenshots were inspected during the live pass. This document records the reproduction conditions and measurements; it does not contain a saved screenshot bundle.

**Evidence labels:** **Live** means observed in the running browser; **Source** means the implementation path was inspected but the failure was not induced against the live account; **Conditional** means a particular flag, response, or permission combination is required and remains to be reproduced.

No purchases, account deletion, role changes, API-key writes, profile saves, imports, export downloads, or permission grants were performed. Native-device behavior, screen-reader output, RTL, 200% zoom, exhaustive theme contrast, and performance were not tested. Error cases below need controlled fixtures rather than destructive testing against this account.

## Priority defects

### F01 — P1 · Appearance controls are clipped at a normal desktop width

**Evidence: Live + Source.** At 1024 × 768 with the main app sidebar expanded, the sidebar occupies 326px and Settings content begins at x=550 with 474px available. Appearance controls for Density, Corner radius, Enter key behavior, Global font size, and Text spacing begin at x=788 and are 260px wide. Their right edge is x=1048: **24px beyond the viewport**. The end of choices such as “Enter starts a line” is visibly cut off.

The three-column row switches on according to viewport width, although the two navigation columns have consumed much of that width. Its minimum tracks cannot shrink enough.

**Owners:** `src/components/shell/app.css:19917–19929`, `V2StudioSettings.css:552–626`, `V2StudioSettingsLayout.tsx:159–172`.

**Fix direction:** choose the row layout using the actual content container width; stack the controls before their minimum tracks stop fitting. Do not hide the Settings navigation to compensate. Verify expanded/collapsed shell states at 760, 1024, and 1280px and with enlarged text.

### F02 — P2 · Companies says the quota is exhausted while showing unused capacity

**Evidence: Live + Source.** Companies displays “Team company limit reached” beside “0 of 1 used.” The account is a viewer member of a company; “Convert to company” remains available. Membership, ownership quota, and creation eligibility are being conflated.

**Owners:** `src/components/modals/Settings/CompaniesTabContent.tsx:1972–1976,2181–2185`.

**Fix direction:** determine creation eligibility from the owned-company entitlement, independently from membership. Use the same eligibility contract for create and convert. Show a specific actionable reason when creation is unavailable.

### F03 — P2 · Provider connection edits can report success without saving

**Evidence: Source.** For an already configured provider, editing only its base URL or template parameters and pressing Save without a replacement key sends only `{ provider, enabled }`, then reports an update. The edited connection fields are omitted. The current PATCH contract cannot carry these fields.

**Owners:** `APIKeysTabContent.tsx:301–343,644–702`; `src/api/keyStorage.ts:50–65`; `src/hooks/useKeyStorage.tsx:63–73`.

**Fix direction:** explicitly require a replacement key for connection edits under the existing API contract, or extend the update contract. Never show successful persistence for discarded edits. Add a configured-provider parameter-only regression case.

### F04 — P2 · Profile Save can partially persist without reconciling the form

**Evidence: Source.** Name, handle, and details save sequentially. Earlier successful writes are not reconciled into the local user cache until every later operation succeeds. If a later operation fails, server state and the displayed baseline can diverge.

**Owner:** `AccountTabContent.tsx:263–312`.

**Fix direction:** reconcile each successful field operation and identify the remaining failed field, or make the operation atomic. Verify with a controlled failure after the first successful write.

### F05 — P2 · The embedded Profile editor keeps its pre-save baseline

**Evidence: Source.** Successful embedded saves do not refresh the editing snapshot. Saving again can repeat mutations, and the editor's “current handle” can stay stale until reset or re-entry.

**Owners:** `AccountTabContent.tsx:249–255,693–702,750–766`; `src/components/shell/AccountSurface.tsx:960–962`.

**Fix direction:** replace the baseline after success without remounting the form or losing focus. Test save → save again and handle change → displayed current handle. **Reset changes itself is implemented correctly; this is not a broken-reset finding.**

### F06 — P2 · Receipt filtering can remove the filter while it loads

**Evidence: Source.** The app-filter options come from the current receipts response. The select exists only while that response has options; a cold filter request has no placeholder data, so the select disappears while pending and loses focus.

**Owners:** `ReceiptsSection.tsx:40–52,93–111`; `src/lib/queryClient.ts:173–183`.

**Fix direction:** keep the control mounted and retain its options independently of filtered results. A permanent recovery trap after an empty summary is **conditional and unproven**; the simulator ignores the filter and cannot validate that case. Verify delayed, empty, failed, and successful filtered responses.

### F07 — P2 · A failed saved-account avatar renders as a broken image

**Evidence: Live + Source.** Nested Profile → Account settings shows a broken saved-account image. The image had completed loading with `naturalWidth=0`. A present URL takes the image branch, but there is no load-error fallback.

**Owner:** `AccountTabContent.tsx:967–981`.

**Fix direction:** show the existing initials/avatar fallback on load error as well as missing URL. Keep the account name as the accessible identity; do not display the browser's broken-image icon.

### F08 — P3 · Shared icon sizing squashes account photos

**Evidence: Live + Source.** The nested identity photo is 22 × 40px and the saved-account photo 22 × 36px instead of square. Shared Settings icon CSS forces their wrapper to 22px wide, including bare/avatar wrappers, while image heights remain 40/36px.

**Owners:** `AccountTabContent.tsx:910–914,967–981`; `src/components/shell/SettingsPrimitives.tsx:99–107`; `V2StudioSettings.css:316–324`; `v2.css:12667–12689`.

**Fix direction:** scope icon dimensions to actual icons and give avatar slots an explicit non-shrinking square size. Verify identity, saved accounts, and ordinary settings icons together.

### F09 — P2 · Selected provider is not exposed programmatically

**Evidence: Source.** Provider selection changes classes but does not expose pressed/selected state or its relationship to the editor panel.

**Owner:** `APIKeysTabContent.tsx:82–91`.

**Fix direction:** use a consistent selection or tabs pattern with programmatic state and a named associated panel. Verify keyboard navigation and screen-reader announcement of the current provider.

### F10 — P2 · Voice model radios lack their group interaction

**Evidence: Source.** Live-model choice buttons expose `role="radio"` and `aria-checked`, but there is no labelled radiogroup and no roving arrow-key interaction; both remain separate Tab stops.

**Owner:** `VoiceSettingsContent.tsx:225–291`. The existing `RovingRadioGroup` in `PreferencesTabContent.tsx:93–175` is a reference pattern.

**Fix direction:** use a labelled group and the same keyboard model as Appearance's radio controls.

### F11 — P2 · Several failure states provide no usable recovery

**Evidence: Source; failures were not triggered live.**

| Surface            | Problem                                  | Owner                              | Recommended outcome                     |
| ------------------ | ---------------------------------------- | ---------------------------------- | --------------------------------------- |
| Providers          | “Try again” text without Retry           | `APIKeysTabContent.tsx:452–462`    | Scoped retry preserving drafts          |
| Billing            | Tier-query warning without Retry         | `BillingTabContent.tsx:337–348`    | Reload tiers without resetting the page |
| Voice preview      | Failure only logs to console             | `VoiceSettingsContent.tsx:159–201` | Visible error beside the failed preview |
| Voice loading      | “Try again later” without Retry          | `VoiceSettingsContent.tsx:313–330` | Explicit reload action                  |
| Voice empty result | No supported voices yields an empty list | `VoiceSettingsContent.tsx:334–343` | Explain the empty state and next step   |

### F12 — P2 · Company empty states can conceal missing data

**Evidence: Source.** Invite/domain queries use empty fallbacks on failure, making unavailable lists look empty or disappear. Members also seed an empty successful result and can initially say “No members yet” before the first real response.

**Owners:** `src/hooks/useCompanies.ts:74–81,101–129,173–180,508–514`; `CompaniesTabContent.tsx:789–797,876–896,1006,1523–1585,2070–2124`.

**Fix direction:** distinguish initial loading, successful empty, and failure, while retaining existing data on background failure. A settled members 403 already has an explicit error path; the live viewer's empty members list is not proof that permission errors are masked.

### F13 — P2 · Company role controls allow overlapping writes and misleading failure state

**Evidence: Source.** Role selects remain interactive during mutation. Rejection shows a toast but has no explicit failed-selection rollback; overlapping changes can be queued.

**Owner:** `CompaniesTabContent.tsx:825–845`.

**Fix direction:** lock or serialize per member and restore the server role on failure. Validate with delayed and rejected fixture responses, not real membership changes.

### F14 — P2 · Organization usage can disappear without explanation

**Evidence: Source.** Missing balance/allowance/usage responses produce no loading/error/retry UI, while the owner transfer action can still appear without that financial context.

**Owner:** `OrgUsageSection.tsx:118–230`.

**Fix direction:** show unavailable versus loading versus retained stale data and offer recovery. Review backend policy before deciding whether a transfer action should be disabled.

### F15 — P2 · Cross-page actions do not consistently respect feature availability

**Evidence: Conditional source paths, not reproduced in the current flag configuration.**

- Privacy always offers Manage sharing, but its `groups` destination is gated by `FLAG_DEDICATED_GRAPHS`. When unavailable, the active-tab guard can redirect to an unrelated visible AI tab. Owners: `Settings.tsx:180–188,403–408`; `settingsNav.tsx:80–85`.
- App development can be enabled by `FLAG_APPS` while Companies is disabled by `FLAG_COMPANIES`. “Create a company” then promises an unavailable destination. Owners: `AdminTabContent.tsx:1775–1778,1800–1815`; `settingsNav.tsx:80–85`.

**Fix direction:** make dependencies explicit or provide a useful unavailable state. Test both flag combinations and deep links. Do not simply remove navigation for accounts that should have access.

### F16 — P2 · Keyboard and Notifications bypass localization

**Evidence: Source.** Labels, descriptions, status messages, and errors are raw English while surrounding Settings navigation uses the translation system.

**Owners:** `KeyboardShortcutsTabContent.tsx:76–99,122–137,226–257`; `NotificationsTabContent.tsx:44–67,109–126,209–258`; `src/hooks/useNotificationInbox.ts:49–116`.

**Fix direction:** translate user-facing copy and notification metadata through the normal `msg`/`T` path. Verify a non-English locale and longer translated labels afterward.

### F17 — P3 · Current subscription and draft selection are visually conflated

**Evidence: Source.** The “Current plan” badge is nested inside the selected-plan state. Selecting another card removes the subscribed-plan marker. For existing customers, Manage subscription opens a generic portal rather than carrying that selected tier forward.

**Owner:** `BillingTabContent.tsx:421–430,479–510`.

**Fix direction:** keep current subscription status independent of draft selection and clarify what selection does before portal handoff. Preserve native external-browser billing behavior.

### F18 — P2 · Browser notification status suggests an action that is not available

**Evidence: Live.** Notifications says device notifications are available in native apps, but also shows a checkmark with “Waiting for notification access.” On the browser page there is no corresponding permission action to resolve this waiting state.

**Owner:** `src/components/modals/Settings/NotificationsTabContent.tsx`.

**Fix direction:** display an explicit platform-unavailable state in the browser; reserve waiting/connected status for a device flow that can actually complete. Avoid a success-looking icon beside unresolved status.

## Page-by-page layout and usability notes

These are additional live design findings, not assertions that every observed choice is a functional bug. Every row below was reviewed on desktop and phone.

| Screen                         | What is wrong                                                                                                                                                                                                                                                                                                                                                                                                                 | Direction                                                                                                                                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Profile**                    | Summary and permanently exposed editor repeat name/handle/profile information. Upload/Remove sits detached from the avatar. Desktop content was 1292px tall within a 720px viewport before accounting for nested account management. Field widths and left edges vary. Secondary services/storage/account actions follow a long editor. The language select is 38px tall on phone, below the project's 44px target guideline. | Use one identity/editing hierarchy; keep avatar actions next to the avatar. Group services and account/security separately. Give controls consistent widths based on their content and maintain touch targets.                                                 |
| **Profile → Account settings** | Repeats profile identity and public-profile information already shown in the parent screen, then places sign-in/security last. Broken/squashed photos make the account chooser harder to recognize (F07/F08).                                                                                                                                                                                                                 | Avoid duplicating the parent editor. Put sign-in/security and saved-account management under clear separate headings with correctly sized avatars.                                                                                                             |
| **Companies**                  | The quota contradiction (F02) is the main blocker. Conversion/creation messaging precedes the user's existing company and does not explain the distinction between member and owner capabilities. A viewer has little guidance about which company actions are available.                                                                                                                                                     | Lead with current memberships, show the role and capabilities, then offer eligible creation/conversion actions. State the actual limit reason once.                                                                                                            |
| **Plans & usage**              | Stacks page title, usage overview, account/live labels, inference/storage summary, policy explanation, provider categories, and repeated BYOK explanation before the provider editor. The first provider area began around y=640 on desktop and below the initial phone viewport. Current plan, top-up, and receipts are farther down despite the page name. Nested key/enabled/editor cards add unnecessary layers.          | Start with current plan, balance, and usage. Put optional provider configuration in a separate compact section. State the billing policy once, near the relevant choice. Keep the bounded provider list.                                                       |
| **Plans & usage: plan copy**   | Visible plan names include Flex/Plus/Pro/Legend, but benefits refer to “Everything in Spark” and “Everything in Strong.” The displayed catalog is internally inconsistent. Receipt summaries can show four decimal places while rows show $0.00, obscuring tiny nonzero charges.                                                                                                                                              | Align benefit references with the actual catalog. Use consistent precision or an explicit “less than” amount for tiny charges. Verify whether benefit copy comes from the backend before changing frontend labels.                                             |
| **Appearance**                 | Mixes themes, visual density, composer Enter behavior, language, voice/model navigation, accessibility, and a large Custom instructions/Instruction keeper section. Agent-specific sync state and apply-target controls do not belong in a page named Appearance. The selected advanced theme requires opening More themes.                                                                                                   | Keep visual preferences together. Move response instructions and behavioral settings to an appropriate destination, preserving discoverability. Surface the current theme compactly. Fix F01 before making cosmetic spacing changes.                           |
| **Appearance: narrow phone**   | At 320px, the Dark card starts at x=256 and ends at x=368 inside a 288px theme scroller, so it is initially partially hidden. Horizontal scroll reveals it fully at x=192–304. This is a functioning carousel, not inaccessible overflow, but its scroll affordance is weak.                                                                                                                                                  | Either fit three compact choices or make horizontal continuation obvious. Retain keyboard access and a visible selected state.                                                                                                                                 |
| **Keyboard**                   | Phone layout puts shortcut chips below the description in tall rows even for short commands. This makes scanning and comparing eight bindings take several screens.                                                                                                                                                                                                                                                           | Pair command and shortcut on the first line when space permits; put help text underneath. Keep the working Escape-to-cancel capture behavior.                                                                                                                  |
| **Voice & audio**              | Large mode cards and explanatory copy appear before the voices; the first voice appears around y=680 on phone. The selected voice is in the second group among roughly 30 options, with no concise current-voice summary or search at the top.                                                                                                                                                                                | Show the current mode/voice first, then compact mode controls and a searchable/grouped voice list. Keep preview controls associated with each voice and expose preview failures (F11).                                                                         |
| **Notifications**              | Label-to-toggle distance becomes excessive on wide desktop rows. Browser-only state is confusing (F18). The long set of notification categories is otherwise readable but could use clearer grouping.                                                                                                                                                                                                                         | Keep switches in a predictable control column close enough to their labels, group related notification kinds, and make platform availability explicit.                                                                                                         |
| **Import**                     | Lengthy graph/MCP and JSON instructions precede the actual import action. The “Paste into any LLM” source reads like an export step until the user understands the multi-step process. A large prompt/code block pushes Paste JSON down the phone page. It also refers to a nonexistent “Passport tab”; navigation says Export & backup.                                                                                      | Lead with import source and input. Reveal the LLM-transfer recipe as guided steps/help. Use the exact destination name. Owner for the name mismatch: `ImportTabContent.tsx:480–485`, `settingsNav.tsx:422–427`.                                                |
| **Export & backup**            | Repeats export explanations, then presents four metrics as separate full-width rows. Download is below the first phone screen. Detailed manifest/signature/hash implementation is always prominent after the primary action.                                                                                                                                                                                                  | Put the actionable export summary and Download together. Use a compact metrics group and disclose technical verification details. The estimate does finish loading; this is a hierarchy issue, not a stuck-loader defect.                                      |
| **Privacy & account**          | Repeats the page title as a section heading and mostly links to Sharing and Exports, alongside account deletion. Other privacy/security controls live deep under Profile. On phone the routine navigation actions and destructive action have similar full-width prominence.                                                                                                                                                  | Gather privacy/security tasks coherently, reduce repeated headings, and isolate account deletion in a clearly secondary danger section. Preserve its confirmation.                                                                                             |
| **Code Mode**                  | A settings choice is presented inside a long scripting-reference page with rationale, examples, and a tool catalog. Users must process documentation to understand the actual switch and its automatic activation rule.                                                                                                                                                                                                       | Put the setting and concise behavior explanation first; make the scripting reference expandable or separately navigable. Clarify the relationship between the toggle and automatic activation.                                                                 |
| **App development**            | Navigation says App development; the page says Developer. The current account has a company membership but sees “Choose a company first” and Create a company without a clear ownership/role explanation. That path meets the contradictory Companies quota.                                                                                                                                                                  | Use one title and explain eligible-company requirements. Offer a useful company choice or access guidance; reconcile F02/F15 before changing visuals.                                                                                                          |
| **Dev**                        | This page is more coherent after its local redesign, but its inset header/form layout differs from the other Settings pages. It demonstrates that the shared alignment rules are still not applied consistently. A wide desktop still gives simple endpoint rows substantial empty space.                                                                                                                                     | Treat its clean section grouping as a starting point, then apply shared header/inset/control rules deliberately. Keep the surface filling the available pane; size the controls, not a large outer right gutter. No new Dev functional failure was reproduced. |
| **Feedback**                   | Empty state tells the user to tell Ditto about a problem but provides no direct Start report/Open chat action. “Resolved” count and “Closed” filter use different terms. Four filters dominate an empty report list.                                                                                                                                                                                                          | Add a direct report-start action, use consistent status vocabulary, and simplify the empty state until reports exist.                                                                                                                                          |
| **About**                      | About Ditto heading, Ditto identity, version, What's new action, and embedded release history repeat the same hierarchy. The action duplicates the already-present release notes.                                                                                                                                                                                                                                             | Present product/version once and choose one clear release-notes entry point. Keep expandable history and links.                                                                                                                                                |

## Shared design problems

### D01 — P2 · No consistent horizontal alignment system

In the 1280px pass, multiple shared headings/forms began at x=358, directly at the Settings navigation's color boundary. Dev used an additional 20px inset. Plans introduced another inset for its overview, then returned to the outer edge for provider content; Code Mode used another content width. These are competing grids, not intentional hierarchy.

Use one content inset for page headings, section labels, and form groups. Full-pane surface color should reach the top bar and right edge; content padding should live inside that surface. Preserve the Settings navigation and give titles breathing room from it. Avoid restoring a large empty outer right gutter.

### D02 — P2 · Compact typography is paired with oversized structure

Small labels/helper text sit inside tall rows, stacked introductions, and nested cards. This creates both poor legibility and excessive scrolling. Profile, Plans, Keyboard, Import, and Export show this clearly. The remedy is to remove repetition and align related controls, not keep shrinking text or touch targets.

### D03 — P3 · Too many containers and dividers imply equal importance

Provider key configuration, Dev/endpoint summaries, usage, and data-transfer pages often wrap small groups inside multiple bordered sections. Frequent full-width rules compete with the content. Use borders to separate genuine groups and reserve card emphasis for a meaningful selection or independent object.

### D04 — P2 · Page names do not reliably predict where controls live

Appearance contains agent instructions; Privacy lacks much of account/security management; Plans places provider setup ahead of plans; Code Mode is primarily documentation. App development/Developer and Export & backup/Passport use competing names. Improve task grouping and naming before tuning individual card padding.

### D05 — P3 · Save semantics vary without enough local guidance

Appearance saves immediately, Profile has Save/Reset, provider editors can show an apparently available Save with no obvious dirty state, and Dev applies with a reload. Some variation is necessary, but each section should clearly communicate what is saved, what remains a draft, and when a reload is required. Fix F03–F05 first; presentation cannot compensate for incorrect persistence.

## What worked and should be preserved

- All 15 visible Settings destinations remained reachable; the mobile section selector preserved access to the full navigation.
- At 390px there was no document-wide horizontal overflow in the inspected pages. Child clipping at another width still matters (F01).
- The provider list is now bounded and independently scrollable, addressing the earlier monolithic-list problem.
- Keyboard shortcut capture entered its listening state and Escape cancelled it successfully.
- Appearance radio controls expose their selected state; notification switches and Profile fields generally have useful accessible labels.
- Export estimates resolved and enabled the export action after loading.
- Dev's selected backend, read-only share field, and compact section structure remained understandable at phone size.
- Destructive account/company flows have confirmation paths in source. Native billing's external-browser handoff must remain intact.

## Findings deliberately excluded or qualified

- A large Profile/Dev top gap seen immediately after navigation settled away. It is not recorded as a permanent spacing defect.
- The 320px theme chooser is scrollable; Dark can be revealed. It is not recorded as an unreachable option.
- One-pixel proxy inputs inside labelled controls are not treated as one-pixel touch targets.
- A temporary Export skeleton is not a stuck state; it completed.
- Profile Reset is not broken; the source defect is the retained baseline after a successful embedded save.
- The live viewer company's “No members yet” is not sufficient evidence of a masked permission failure.
- No contrast failure, performance regression, or native behavior regression is claimed without measurement.

## Recommended work order and acceptance checks

1. **Repair shared fit and image sizing:** F01, F07, F08, D01. Keep both desktop navigation columns and test their expanded/collapsed combinations. Check every section again at 320, 390, 760, 1024, and 1280px, plus enlarged text.
2. **Make state truthful:** F02–F06, F11–F14, F17–F18. Use fixtures for delayed/failed responses, save-then-reopen, and save-then-save-again. Never test role, billing, or key mutations on the real account merely for visual QA.
3. **Fix semantic interaction:** F09, F10, F15, F16. Verify keyboard-only use, selected announcements, flag-off navigation, and a non-English locale.
4. **Restructure the pages:** D02–D05 and the page-by-page notes. Start with Plans, Profile, Appearance, and Import/Export, where task discovery and excess scrolling are most pronounced.
5. **Finish visual QA:** light/dark theme pairs, focus visibility, contrast measurements, 200% zoom, RTL, and native-specific notification/billing checks. Confirm scroll and focus survive navigation and background updates.

All component references without a full prefix in this document are under `src/components/modals/Settings/`; V2 layout/CSS references are under `src/components/v2/`. References describe the serving worktree captured above and may move as existing uncommitted work changes.

## Remediation checkpoint

This checkpoint separates the original September 22 browser/source snapshot above from later code. The original evidence and reproduction conditions remain unchanged; its findings are not a current-state claim by themselves.

### Original snapshot

The audit was captured from the serving working tree identified under **Coverage and evidence**. It records the observed defects and source risks at that time, including F01's measured clipping. Findings labelled Live, Source, or Conditional retain those meanings and were not retroactively rewritten.

### Committed baseline: `31b81830b`

The committed remediation baseline includes shared Settings layout/compactness work and updates across Account, Companies, Providers, Dev, Notifications, Voice, Usage, Import/Export, and Code Mode documentation. It also includes the pending-user billing-layout stabilization, focused tests, and simulator stability harness changes. PR #2860 merged this baseline into `v2` as `3379d69f4`; their source trees match. This is not proof that every original finding is closed or that the merged code is deployed.

### Current follow-up working tree

Changes made after that baseline include a modest desktop inner inset for Settings section headings and content; adjacent avatar actions while preserving the current inline Profile editor; a compact Export summary with technical details disclosed; feedback empty-state navigation; company eligibility messaging; localized, compact keyboard rows; a selected-voice summary and searchable voice list; and receipt formatting for very small charges. The existing notification hook and its current workflow notification kinds are preserved. These are code changes under review, not deployment claims.

### Remaining work and acceptance boundary

- **Appearance information architecture:** response/custom instructions still sit within Appearance. Keep them discoverable while choosing an appropriate existing destination or progressive disclosure; no relocation/new route is claimed here.
- **Plan benefit copy and feature labels:** benefit text and feature labels are sourced verbatim from the subscriptions API. Resolve inconsistencies at that source or agree on a safe presentation contract before changing frontend copy; do not silently paraphrase catalog claims.
- **Locale and platform acceptance:** `msg`/`T` wiring is not proof of completed translations. Verify a real non-English locale and longer strings. Native notification/billing behavior, RTL, 200% zoom, measured contrast in light/dark themes, and screen-reader output remain unverified.
- **Original findings:** do not close remaining F/D items from visual changes alone. Use the original evidence labels and controlled fixtures for delayed/error states, and record new live measurements when a finding is rechecked.

### Validation status

Local validation completed:

- Regular production and production simulator builds, typecheck, changed-file lint, and formatting pass.
- The full suite passed 8,208 tests across 631 files, with 6 skipped. A later Profile scroll fix passed all 32 focused Account tests, including two new regressions for pending data and account isolation.
- Nine selected production-simulator stability scenarios pass: Account, Usage, Keyboard, App development, Export, Voice, Settings-to-composer focus, and the 320px/390px layout gates. The combined final run passed eight; Account passed separately after its obsolete Cancel-button cleanup was updated for the new disclosure. Scroll, focus, draft, and DOM-preservation assertions were retained.
- A real browser check caught Profile's identity summary collapsing during a query reset and moving the editor by 94px. The fix retains displayed identity only for the same authenticated user; the final browser probe keeps scroll at 846px through pending, settled, and normal refetch states with no DOM removal or lost input focus.
- Manual production-simulator checks at 320, 390, 1024, and 1280px cover the changed layouts in light/dark appearances: Export's Download action is visible on the initial phone screen, voice search preserves the selected voice, closing/reopening Profile preserves its draft, Escape cancels shortcut recording with focus retained, and the desktop header/body inset leaves both navigation columns visible.

These checks use simulator fixtures. Live sign-in, payment/export operations, native devices, translation coverage, contrast measurements, RTL, and 200% zoom remain outside this validation. No production account or billing data was mutated.

## October 8 ownership rebase

The branch now contains only the original follow-up commit and scoped repairs on current main. The existing inline Profile editor, current notification kinds, and main Settings spacing are preserved. Identity retention is keyed by account and cleared when a settled profile is empty. Earlier September simulator results above describe the original branch; they do not establish QA of this rebased head. Current-head validation is recorded in the PR.
