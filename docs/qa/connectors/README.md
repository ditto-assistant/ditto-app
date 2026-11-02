# Connectors implementation B

Approved in DITTO-1191; implements the directory part of DITTO-1141. Design reference: ditto-app#3400. This production PR is independent of the mockup picker shell. No backend changes.

## Scope and inventory

One Connectors destination replaces the Connected/Browse split with one directory and All apps (default), Connected, Needs attention pills. Per the owner's October 22 correction, Composio popularity replaces A–Z as the default order. The API ranks the complete provider catalog before pagination; the browser preserves that order, including display-name rewrites and subsequent pages. Native entries have no Composio rank and remain available after the loaded provider results. Search defaults to the whole catalog. A selected scope persists while typing; Search all apps clears only status. Full provider/native categories remain canonical and searchable in a bounded popover. The former alphabetical cursor hold is removed; search and browsing both expose every loaded match.

The approved inventory contains **66 control families**. Five rendered Ditto app/access component families (invites, store discovery, spending grants, memory sharing, cross-app interoperability) are deliberately hidden, including their mounted queries. Existing APIs/components remain available to other surfaces. Existing inbound OAuth presentation is deferred; no synthetic DittoBench entry was added to production. One visible directory destination before/after; status tabs become optional filters.

| Inventory family                                                                     | Implemented destination or explicit deferral                                                 |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Connected view; existing and attention accounts                                      | Connected pill in one feed; each provider stream retains its API order                       |
| Browse view; available apps                                                          | All apps pill; default search spans catalog                                                  |
| Needs attention view and count                                                       | Needs attention pill and Review actions                                                      |
| Search with debounce and empty state                                                 | One list; status/category/search compose; scoped empty result offers Search all apps         |
| Full provider/native category union; searchable picker                               | Searchable full API taxonomy plus native categories; no hardcoded category limit             |
| App count; loading status                                                            | Filtered result count; one feed                                                              |
| App icon/name/description/status                                                     | Compact app row                                                                              |
| Connected vs card layout; mobile rows                                                | One compact list; display toggle removed by owner                                            |
| Load more; pending/disabled pagination                                               | Load more; independently advances healthy and issue streams                                  |
| Review capability preview; close/Escape/focus return                                 | App detail                                                                                   |
| Tool count, trigger count and category facts                                         | Detail capability summary                                                                    |
| Continue/provider window; opening state                                              | Detail → connect                                                                             |
| Account list; masked identity/alias/label                                            | Detail → Accounts                                                                            |
| Rename label; save/cancel/pending/error                                              | Accounts                                                                                     |
| Use by default; default marker/pending                                               | Accounts                                                                                     |
| Add another account; max-connection limit                                            | App → Accounts                                                                               |
| Disconnect; deliberate confirmation; pending/error                                   | Accounts, visible confirmation                                                               |
| Provider disconnect warning and manage-access URL                                    | Account result                                                                               |
| Native provider selection; available auth models                                     | App detail                                                                                   |
| Read-only/read-write intent; Write access                                            | App detail → access                                                                          |
| Enable editing on eligible read-only connection                                      | Account → access review                                                                      |
| Active/resumable attempt; Check connection                                           | Account attempt status                                                                       |
| Denied/expired/cancelled authorization and retry                                     | Inline detail outcome                                                                        |
| Native feature-disabled existing-account management                                  | All/Connected → paused app detail                                                            |
| Unsupported app / TeamSnap ONE no-action notice                                      | Connect results notice                                                                       |
| Chat feature gate and provider gates                                                 | Preserve feature resolver                                                                    |
| Chat paid-plan loading/error/retry/upgrade gate                                      | Detail before authorization                                                                  |
| Chat history connection section                                                      | App → Chat history                                                                           |
| Reconnect Telegram/Slack; reconnect-required state                                   | Review → history                                                                             |
| Chat connection status and update mode                                               | History                                                                                      |
| Last update check; last import with messages; count                                  | History status                                                                               |
| History unsupported notice and setup guide                                           | History setup                                                                                |
| Provider schema choices and prompt fields                                            | Existing flow from detail                                                                    |
| Phone and verification code/password steps                                           | Existing provider flow                                                                       |
| QR generation/pairing emoji/waiting-phone/error                                      | Existing provider flow                                                                       |
| Cookie JSON credential field and instructions                                        | Existing provider flow                                                                       |
| Cancel/abort, connecting, choices-error/retry                                        | Provider flow controls                                                                       |
| /ditto Slack bot install/settings/uninstall                                          | App → bot, separate history                                                                  |
| /ditto Discord bot install/settings/uninstall                                        | App → bot, separate history                                                                  |
| No bot available message                                                             | App capability boundary                                                                      |
| GroupMe shared chat/agent connection                                                 | Single app detail                                                                            |
| GitHub connect/reconnect/disconnect and identity                                     | GitHub → Accounts                                                                            |
| GitHub linked Ditto accounts; current marker                                         | GitHub → Accounts                                                                            |
| GitHub install/manage installation; chosen repositories                              | GitHub → repositories                                                                        |
| GitHub repo search/language filter/name-updated sort/groups                          | GitHub → repositories                                                                        |
| GitHub tool access matrix/loading/error/retry                                        | GitHub → Agent tools                                                                         |
| Google Workspace service selection/select-all/clear-all                              | Google → services                                                                            |
| Google bundle progress/stop/waiting/signing-in/results                               | Google provider flow                                                                         |
| Google per-service account/default management                                        | Google → Accounts/services                                                                   |
| Legacy Google account list/service toggles                                           | Legacy Google detail                                                                         |
| Legacy Google disconnect all                                                         | Legacy detail → confirmation                                                                 |
| Offer retire legacy connection after new Google authorization                        | Separate explicit confirmation                                                               |
| App invitations; inviter; Accept; isolated-memory explanation                        | Hidden for now by owner instruction; no invitation/store/access queries mounted on this page |
| First-party Ditto apps; tagline; Open                                                | Hidden for now by owner instruction; no invitation/store/access queries mounted on this page |
| Spending grants; spend today; daily limit; expiry; revoke                            | Hidden for now by owner instruction; no invitation/store/access queries mounted on this page |
| Memory requests/requester/scopes/approve selected/decline                            | Hidden for now by owner instruction; no invitation/store/access queries mounted on this page |
| Connected memory grants; Open app/revoke scope/disconnect                            | Hidden for now by owner instruction; no invitation/store/access queries mounted on this page |
| Cross-app workspace read grants; grant/revoke                                        | Hidden for now by owner instruction; no invitation/store/access queries mounted on this page |
| Initial loading/skeleton with native rows retained                                   | Loading with retained data                                                                   |
| Partial catalog/status/native failures and retries                                   | In-place retry                                                                               |
| Empty connected/attention/catalog/search/category states                             | Scoped empty state → Search all apps or clear filters                                        |
| Close/back/Escape; focus trap and return                                             | Existing app dialog                                                                          |
| Notification/confirmation visibility while modal open                                | Existing dialog and confirmation flow retained; DITTO-1077 overlap fix remains separate      |
| Direct connector arrival and reload                                                  | Existing ?connect= slug review flow and /connections/apps deep link retained                 |
| Existing inbound Ditto OAuth connection; identity scopes; revoke confirmation/result | Hidden for now by owner instruction; no invitation/store/access queries mounted on this page |
| Full-catalog order before pagination                                                 | Composio popularity by default; filtered/ranked on the server before pagination              |

## Browser and test evidence

Synthetic simulator only; no real provider authorizations or production account changes. Initial simulator dependency compilation delayed loading, excluded from task timings.

- Desktop and 390px mobile: 12 rendered fixture rows, compact sizing and no page overflow; see geometry.json and captures. Existing account dialogs, permissions, feature gates and hosted provider flow are retained.
- Baseline connected rows are 100–120px and fail the new 72px density check. Full available fixture list on the new view is 72px per row. This is sample layout evidence, not proof for every possible translated name/provider schema.
- Category keyboard path: popover autofocuses category search, ArrowDown selects first matching choice, canonical value is returned, Escape/selection restore focus. Unit fixture contains 101 named categories plus All categories, with the final Sales & CRM canonical value searchable.
- Focused suites: 102 tests across catalog, full category picker, cursor merge, query-reset, native account settings and nav metadata passed. Typecheck passed; changed-source lint has zero warnings/errors. A further 209 tests across Settings, V2 navigation/account surfaces and WorkflowEditor passed (311 tests total). Full-repository pre-commit lint reports 24 existing warnings and zero errors; changed-source lint is clean.
- Separate DITTO-1077 modal/confirmation overlap bug is not claimed fixed here. Profile cleanup/deep-link shortcut improvements remain separate PR work. No merge, deployment or live activation performed.

## Blind first-click comparison

Fresh agents received identical tasks, no source access. These small automated samples include tool/lazy-load timing and learning effects; they do not establish an improvement.

| Task                 | Baseline first click / time / backtracks | B first click / time / backtracks | Outcome                                                        |
| -------------------- | ---------------------------------------- | --------------------------------- | -------------------------------------------------------------- |
| Find Notion setup    | More (miss), 32s, 1                      | More (miss), 21s, 1               | Both reached Connect Notion; no authorization                  |
| Find Google accounts | Settings, 18s, 1                         | Settings, 27s, 1                  | Both reached account details; service chooser caused backtrack |

## Handoff

Workspace: implement-connectors-20261021-164539-bce87b. Only cloned/changed repo: ditto-app. Branch: codex/implement-connectors, base main 85c367911af3. Root orchestration checkout and sibling sources remain unchanged.

Validation commands:

- bun run typecheck
- bun run lint (changed source files)
- bun run test src/components/apps/CatalogCategoryPicker.test.tsx src/components/apps/connectorDirectory.test.ts src/components/apps/AppCatalog.test.tsx src/components/apps/AppCatalog.query-reset.test.tsx src/components/modals/Settings/AppsTabContent.query-reset.test.tsx src/components/modals/Settings/settingsNav.test.tsx
- bun run capabilities:build (regenerates labels in the capability manifest)
- bun run format (changed files); git diff --check

Per DITTO-843, routine Depot CI is paused; local checks and browser QA are recorded instead. Existing simulator browser scripts were updated for the new label/default but were not separately executed.

## Hosted preview follow-up

PR #3408 head 4c152d5 deployed successfully at https://ditto-app-dev--pr3408-codex-implement-conn-x48ex1sm.web.app. Signed in with the minted hero account, whose roster reports ready and completed synthetic consent. Shared QA API build endpoint returned 1e0de4f79798ac87a72762a67eed0f473a16cc71, matching the account comment. The browser rendered 1427 combined catalog apps, Load more, and 99 category choices including All categories; CRM search retained both Crm and Sales & crm. Counts are a point-in-time shared-QA snapshot, not fixed product constants. A native status-refresh warning limits native-account proof on this backend. Actual authenticated browser API origin has not been independently captured; do not treat the deployment check alone as binding proof.

Hosted Escape reproduction found category dismissal also exiting the surrounding route. A regression fixture using the actual Settings hotkey registration order fails on the unfixed picker (the route closes once). The picker now registers as an active overlay root while open and consumes Escape through the shared popover primitive. This is separate from DITTO-1077 confirmation stacking.

## Noninteractive row coverage

The full hosted catalog exposed a second layout branch: no-auth apps and Coming soon notices use the noninteractive shared Settings row, which does not carry data-has-icon. Those rows were 100px on desktop (and taller on phones) while actionable rows were 72px. The directory now applies its grid to both shared row variants, keeping no-auth and Coming soon entries noninteractive. The existing simulator fixture /connections/apps?nativeState=write-upgrade exercises the same noninteractive Settings row through TeamSnap ONE. TeamSnap ONE measured 100px before the selector fix; follow-up geometry records the fixed desktop/mobile branch. Hosted no-auth entries (AllTrails MCP and Aiwyn Tax MCP) are additional real-catalog coverage targets.

## Review dispositions

- Hiding the five Ditto app/access component families is the owner's explicit scope, not an accidental regression. The obsolete invitation-row source-string test was retired with the hidden panel; provider/account controls remain mounted as before.
- Pagination cursors now require a loaded page for the current query, for both healthy and problem streams. The real-query pending-search test already passed before this defensive guard, so it is not claimed as a reproduced regression.
- Ten new directory/navigation strings are present across all nine supported locale catalogs, with category placeholders preserved and lockfile source hashes updated. Unrelated baseline extraction gaps were not included.
- The fresh hosted client served the 9a88237 overlay marker and confirmed Escape leaves the directory open and restores the category trigger. An older already-open client had retained the previous bundle.

Final affected validation: 122 focused tests across the catalog/category/cursor/reset/navigation/style suites passed, plus the previously passing 209 Settings/V2/WorkflowEditor tests: 331 total across 13 suites. Typecheck and changed-source lint passed again. No provider authorization or production mutation was performed.

### Follow-up review fixes

Review run `dbcea28a-0916-4303-a698-b6a0de6c12ff` at `9f5f056` posted two actionable medium findings. Both were reproduced before fixing:

- Search: the new catalog test fails on `9f5f056` because a matching native Zulip row sorts after the first provider page. Search now shows every available match immediately, retaining alphabetical sorting and the existing deduplication before the merge. Unfiltered browsing still holds later rows behind the shared pagination boundary. The test checks both behaviors without fetching another page.
- Status: a browser probe against an archived `9f5f056` simulator finds nine connected/needs-attention status labels with no rendered boxes. The fixed directory puts compact state beside the summary, preserving the right-hand action and leaving other SettingsAppRow callers unchanged. The same probe finds all nine rendered after the fix. See `review-status-geometry.json`.

Responsive fixture `/connections/apps?nativeState=write-upgrade`: 14 rows at each of 320, 390, 768, and 1280px; nine active state labels (five connected, four needs attention), zero clipped status labels, zero status/action intersections, zero page overflow, and 72px row heights. A long name that wrapped at 320px now truncates visually; the primary button retains its full accessible name. These fixtures cover native, provider, available, and coming-soon rows; pending state and translated strings were not separately measured in this sweep.

Validation for this follow-up: 123 focused tests across seven suites passed, typecheck passed, changed-source lint had zero warnings/errors, formatting and diff checks passed. The search test was observed failing before the fix; the status geometry negative control uses the exact reviewed source rather than a re-created CSS approximation. Fresh Ditto Review remains required on the pushed follow-up commit. The preceding run covered 23 of 39 files and was partial, so it is not evidence of a clean full review.

### Shared-row contract and review coverage follow-up

The next review (`0900c90a-0439-4d6e-9e2e-dceb1120b888`, source `d6fa935`) completed only 15 of 41 files: seven correctness slices were marked stopped, while all seven security/data slices completed. The console reports the generic limit message rather than a precise stop cause. This matches the symptom tracked by DITTO-1092; the exact cause of this run has not been established from runner logs. No review model, threshold, protection, budget, or repository setting was changed.

Two additional medium comments were addressed without expanding the compact layout. An explicit `availableLabel` is now honored by the shared summary-mode row contract; the new component test fails before the change and passes after. The existing catalog no-auth path already uses the noninteractive fallback and retains its Available label. Obsolete mobile-only copies of Reconnect/Review connection were removed because the actual row action is visible at every width. Summary copy intentionally remains one line; primary actions and active state remain visible. The additional low-severity finding about suppressed unselected-pill hover is fixed with an explicit scoped hover background.

Follow-up validation: 125 tests in eight focused suites passed, including both shared-row label/fallback cases. Typecheck and changed-source lint passed. Prior 209 Settings/navigation/workflow tests passed at `d6fa935`. Independent read-only audits are used to supplement the missing automated coverage; their results belong in the PR body and do not turn a partial bot run into a complete one.

### Independent audit: decorative action hit targets

Two read-only auditors reviewed source `1b454acc` against the task base. The catalog auditor found no medium/high defect. The surface auditor covered all 37 changed files outside `src/components/apps/**` and found a real mobile dead spot: the newly visible decorative action span sat in the shared primitive's pointer-active action slot, above the stretched row button.

Browser negative control at 390px: searching HubSpot produces one row; clicking the visible Review connection text leaves zero dialogs, and hit testing returns the handlerless span. Clicking the row body opens Manage HubSpot accounts, proving the fixture and handler work. The fix makes only wrappers containing the decorative action label pass pointer events through to the row button. The same-coordinate click now opens the manager on mobile, as does the text-center click at 1280px. A separate available native TeamSnap Classic Connect button retains its own pointer-active target and opens its account review. No provider connect submission or disconnect was made. See `review-action-hit-target.json`.

This is a CSS-only follow-up to the 125-test run; formatting and diff checks pass. Fresh independent audits and current-head Ditto Review are still required before reporting a clean review.

### Raw-cursor ordering counterexample (historical A–Z design)

The following evidence describes the earlier alphabetical design. The October 22 popularity change removes this cursor algorithm and replaces its tests with provider-order regressions; it does not weaken the old counterexample.

The automated review at `1f13a332` remained partial (16/43 files) and suggested presenting provider names before computing the pagination boundary. That suggestion was evaluated and rejected: the raw cursor is an intentional ordering hold. A raw page ending at WhatsApp cannot yet expose the later display name WhatsApp Business, because a valid next provider page may contain WhatsApp Automations. Exposing Business early would require inserting Automations before it; if page two still has a next cursor, a presented boundary even moves backward and makes Business disappear.

Two new AppCatalog cases cover this sequence for catalog and needs-attention sources. Both fail with the suggested presented-cursor mapping and pass with the existing raw-cursor implementation; both verify the held Business row is released in order after pagination completes. An independent auditor adjudicated the same counterexample and confirmed the hold. Current display rewrites only move names forward; a future backward rename requires sorting by authoritative display names upstream or a different paging design.

Production behavior is unchanged from `1f13a332`; only the explanatory comment, tests, and this record were added. The focused run now passes 127 tests across eight suites; typecheck, changed-source lint, formatting and diff checks pass. The two consecutive full 45-path source audits at `1f13a332` remain applicable to the unchanged product logic. A partial bot run is still not a full automated approval.

### October 22: default Composio popularity

The owner replaced the A–Z default with Composio popularity. `AppCatalog` now requests `sort=popular` and preserves the API's page order instead of sorting display names or withholding entries behind an alphabetical boundary. Native entries lack a Composio popularity rank and appear after the loaded provider entries. The Connected filter retains its two provider streams, with needs-attention entries before healthy entries and each stream preserving its API order. No popularity score is invented in the browser.

A real-query regression uses a deliberately nonalphabetical first page (Zoom, Airtable), loads Notion from a second cursor, and asserts both the rendered order and outgoing `popular`/cursor parameters. It fails on the earlier source and passes after this change. The alias cases also assert that WhatsApp Business remains in its provider position rather than being held or moved by its displayed name. Search, category filters and native account actions retain their existing coverage.

Validation: 142 affected tests across ten suites, `bun run typecheck`, changed-source `bun run lint`, `bun run format:check`, and `git diff --check` pass. The removed three-test suite exercised the retired alphabetical cursor helper; the real-query pagination regression is new. Existing screenshots and geometry above are historical layout evidence, not proof of the new ordering. No provider authorization, merge or production deployment was performed.
