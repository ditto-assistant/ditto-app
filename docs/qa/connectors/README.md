# Connectors implementation B

Approved in DITTO-1191; implements the directory part of DITTO-1141. Design reference: ditto-app#3400. This production PR is independent of the mockup picker shell. No backend changes.

## Scope and inventory

One Connectors destination replaces the Connected/Browse split with one alphabetical directory and All apps (default), Connected, Needs attention pills. Search defaults to the whole catalog. A selected scope persists while typing; Search all apps clears only status. Full provider/native categories remain canonical and searchable in a bounded popover. Full catalog pagination remains server-driven, alphabetical before pagination. A shared cursor boundary holds later native/issue rows until remaining provider pages can precede them.

The approved inventory contains **66 control families**. Five rendered Ditto app/access component families (invites, store discovery, spending grants, memory sharing, cross-app interoperability) are deliberately hidden, including their mounted queries. Existing APIs/components remain available to other surfaces. Existing inbound OAuth presentation is deferred; no synthetic DittoBench entry was added to production. One visible directory destination before/after; status tabs become optional filters.

| Inventory family                                                                     | Implemented destination or explicit deferral                                                 |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Connected view; existing and attention accounts                                      | Connected pill in one alphabetical feed                                                      |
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
| Alphabetical order across full catalog before pagination                             | A–Z feed, filtered before pagination                                                         |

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
