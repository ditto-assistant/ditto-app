# Connection directory design round — DITTO-1191

Peyton: “I hate Browse and My apps.” Finding a service to connect must be obvious on first arrival, with existing accounts easy to manage. Additional report: disconnect notifications/confirmations get covered by the account modal.

This is a decision artifact. No version has been selected or promoted to product code. Mockup sets are never merged.

## Scope and ownership

- [DITTO-1141](https://omniaura-team.atlassian.net/browse/DITTO-1141) remains the canonical discoverability issue. Peyton rejected and closed [Alan's PR #3391](https://github.com/ditto-assistant/ditto-app/pull/3391); this round does not revive it or absorb its unrelated Telegram work.
- [DITTO-1192](https://omniaura-team.atlassian.net/browse/DITTO-1192) owns combining Customize and Settings. Every option sits under **Settings → Apps & services**. The picker does not migrate other settings.
- [DITTO-1077](https://omniaura-team.atlassian.net/browse/DITTO-1077) already tracks the hidden disconnect confirmation. This study shows inline confirmation and in-view feedback, including a failure preview. Production stacking is not claimed fixed.
- Connector-specific production routing is owned by the parallel deep-links chat. No routing files change. Prototype-only `?connector=groupme` opens the same detail on load/reload.
- Picker infrastructure is reused unchanged from open [PR #3358](https://github.com/ditto-assistant/ditto-app/pull/3358), head `131458842`, merged into this draft branch as a dependency. All authored UI is confined to this set.
- Brand-kit reference: `d156d346eb72` (`v2026.09.10-17-gd156d34`); use the app's already-vendored theme roles and Ditto Brand Local faces. No assets or global design contract changed. Brand-kit clone is read-only.

## Structural findings and acceptance

1. **New connections are hidden at arrival.** AppsTabContent starts with directoryView=connected; AppCatalog starts with status=connected. The unfamiliar Browse action is required before seeing a disconnected app. Every proposal exposes a connection action immediately.
2. **Search silently inherits the current directory view.** Searching Connected cannot find a new app. Proposal searches span all apps; intentional attention filters remain visible. A searches all apps when text is entered, even from Manage.
3. **Memory and spending permissions live under Browse.** AppsTabContent mounts Ditto apps/access only when directoryView=browse, even though grants are management work. A puts these under Manage; B and C keep them reachable on the shared page.
4. **One service can supply history, agent tools and a bot through different controls.** Each detail preserves distinct sections and account identity. GroupMe's shared chat/agent connection remains one setup.
5. **Disconnect must remain actionable with a dialog open.** Confirmation, cancel, failure and success feedback must be visible and focusable inside/above the account view. The prototype keeps destructive confirmation in the account section and outcomes inside that detail, not solely in a background notification.
6. **Two settings destinations confuse the surrounding journey.** Fit a coherent Settings home; full consolidation remains DITTO-1192.

These are structure/interaction findings. No first-click speed or usability improvement has been measured.

## Options

| Option              | Structure                                                                                       | Top-level list destinations | Total destination families\* | Tradeoff                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------- | --------------------------: | ---------------------------: | ------------------------------------------------------------------------------------------------------ |
| Today               | Connected / Browse / conditional Needs attention; separate provider dialogs; Browse-only access |                           3 |                           11 | New-app discovery is hidden behind a view switch.                                                      |
| A · Connect first   | Connection setup by default; separate Manage page                                               |                           2 |                           10 | Most explicit setup journey; adding another account/access management requires switching jobs.         |
| B · One directory   | One searchable page with Your connections, Connect an app, and Ditto apps & access              |                           1 |                            9 | Both jobs visible; long connected lists put the catalog lower down. Header Connect action jumps there. |
| C · Connection desk | App list + selected detail on desktop; list → detail on mobile                                  |                           1 |                            9 | Strong direct entry/account work; narrower list and more mobile back navigation.                       |

\*Count convention: list views plus 6 provider-detail families (Composio, native, chat, GitHub, Google bundle, legacy Google), 1 capability-review family and 1 access group. Provider-specific forms remain descendants of those families. C integrates the detail visually but retains the same provider subviews. This is a source destination taxonomy, not a count of mockup React components.

Recommendation: **B** gives new and returning users both jobs in one place and preserves the list grammar. Its primary header Connect action must remain visible when connections grow. A is stronger if first-time setup is the dominant goal; C is stronger for repeated account operations. Peyton chooses; no implementation issue is created until the choice.

All proposals resolve findings 1–5 by design; finding 6 is only accommodated. Acceptance still needs production wiring and comparative first-click trials after selection.

## Source inventory and nothing-dropped map

Inspected 64 control/flow families. Personal account holders use the directory; service account identity, workspace scope, membership, plan checks and backend permission gates must remain authoritative. Frequency below is a design estimate, not usage telemetry.

Sources: `src/components/apps/AppCatalog.tsx`, `NativeAppConnectionDialog.tsx`, `GoogleWorkspaceBundle.tsx`, `src/components/modals/Settings/{AppsTabContent,ChatAppDialog,useChatApps,GoogleWorkspacePanel,GitHubLinkedAccounts,AppSpendingGrants,AppDataSharing,CrossAppInterop,SettingsAppShell}.tsx`. GitHubPanel is defined inside AppsTabContent. Provider field schemas remain dynamic; none are replaced with a fixed generic credential form.

| #   | Control / conditional flow                                    | Today                                        | Job                                   | Frequency  | A                                | B                              | C                              |
| --- | ------------------------------------------------------------- | -------------------------------------------- | ------------------------------------- | ---------- | -------------------------------- | ------------------------------ | ------------------------------ |
| 1   | Connected view; existing and attention accounts               | AppCatalog → Connected                       | Manage existing accounts              | Each visit | Manage list                      | Your connections               | List filter                    |
| 2   | Browse view; available apps                                   | AppCatalog → Browse                          | Connect a new app                     | Setup      | Connect page                     | Connect an app section         | All apps list                  |
| 3   | Needs attention view and count                                | AppCatalog → conditional tab                 | Repair access                         | As needed  | Manage → attention               | Visible Review rows            | Attention filter               |
| 4   | Search with debounce and empty state                          | AppCatalog → search                          | Find an app                           | Each visit | Global results within either job | Both sections                  | All apps list                  |
| 5   | Category chips; dynamic categories                            | AppCatalog → categories                      | Narrow apps                           | Often      | Search filters                   | Search filters                 | List filters                   |
| 6   | App count; loading status                                     | AppCatalog → results status                  | Understand results                    | Often      | Results status                   | Section status                 | List status                    |
| 7   | App icon/name/description/status                              | AppCatalog → rows/cards                      | Recognize an app                      | Each visit | App row                          | App row                        | App row + selected heading     |
| 8   | Connected vs card layout; mobile rows                         | AppCatalog → conditional results             | Scan apps                             | Each visit | Real rows                        | Real rows                      | Master list                    |
| 9   | Load more; pending/disabled pagination                        | AppCatalog → result footer                   | Reach long tail                       | Sometimes  | Show more                        | Show more                      | Show more                      |
| 10  | Review capability preview; close/Escape/focus return          | AppCatalog → inline preview                  | Review before authorization           | Setup      | App detail                       | App detail                     | Inline detail                  |
| 11  | Tool count, trigger count and category facts                  | AppCatalog → capability preview              | Understand capabilities               | Setup      | Detail capability summary        | Detail capability summary      | Detail capability summary      |
| 12  | Continue/provider window; opening state                       | AppCatalog → connect                         | Authorize a provider                  | Setup      | Detail → connect                 | Detail → connect               | Detail → connect               |
| 13  | Account list; masked identity/alias/label                     | AccountManagerDialog                         | Identify correct account              | Often      | Detail → Accounts                | Detail → Accounts              | Detail → Accounts              |
| 14  | Rename label; save/cancel/pending/error                       | AccountManagerDialog                         | Name an account                       | Sometimes  | Accounts                         | Accounts                       | Accounts                       |
| 15  | Use by default; default marker/pending                        | AccountManagerDialog / native drawer         | Choose default account                | Sometimes  | Accounts                         | Accounts                       | Accounts                       |
| 16  | Add another account; max-connection limit                     | AccountManagerDialog                         | Connect more accounts                 | Sometimes  | Manage → app → Accounts          | App → Accounts                 | Selected app → Accounts        |
| 17  | Disconnect; deliberate confirmation; pending/error            | AccountManagerDialog / native drawer / chat  | Remove provider access                | Rare       | Accounts, visible confirmation   | Accounts, visible confirmation | Accounts, visible confirmation |
| 18  | Provider disconnect warning and manage-access URL             | NativeAppConnectionDialog                    | Finish revocation                     | Rare       | Account result                   | Account result                 | Account result                 |
| 19  | Native provider selection; available auth models              | NativeAppConnectionDialog                    | Choose supported connection method    | Setup      | App detail                       | App detail                     | App detail                     |
| 20  | Read-only/read-write intent; Write access                     | NativeAppConnectionDialog                    | Authorize least access                | Setup      | App detail → access              | App detail → access            | App detail → access            |
| 21  | Enable editing on eligible read-only connection               | NativeAppConnectionDialog                    | Expand access deliberately            | Rare       | Account → access review          | Account → access review        | Account → access review        |
| 22  | Active/resumable attempt; Check connection                    | NativeAppConnectionDialog / catalog          | Resolve pending authorization         | As needed  | Account attempt status           | Account attempt status         | Account attempt status         |
| 23  | Denied/expired/cancelled authorization and retry              | NativeAppConnectionDialog / chat             | Recover without false connected state | As needed  | Inline detail outcome            | Inline detail outcome          | Inline detail outcome          |
| 24  | Native feature-disabled existing-account management           | AppCatalog / native drawer                   | Remove paused access                  | Rare       | Manage → paused app              | Your connections → paused app  | List → paused app              |
| 25  | Unsupported app / TeamSnap ONE no-action notice               | AppCatalog → rollout-gated metadata          | Understand availability               | Setup      | Connect results notice           | Connect results notice         | Disabled list item             |
| 26  | Chat feature gate and provider gates                          | AppsTabContent / useChatApps                 | See only allowed integrations         | Each visit | Preserve feature resolver        | Preserve feature resolver      | Preserve feature resolver      |
| 27  | Chat paid-plan loading/error/retry/upgrade gate               | ChatAppDialog                                | Check entitlement before setup        | Setup      | Detail before authorization      | Detail before authorization    | Detail before authorization    |
| 28  | Chat history connection section                               | ChatAppDialog                                | Bring history into Ditto              | Setup      | App → Chat history               | App → Chat history             | App → Chat history             |
| 29  | Reconnect Telegram/Slack; reconnect-required state            | ChatAppDialog                                | Resume history updates                | As needed  | Review → history                 | Review → history               | Attention → history            |
| 30  | Chat connection status and update mode                        | ChatAppDialog → history details              | Understand sync                       | Often      | History                          | History                        | History                        |
| 31  | Last update check; last import with messages; count           | ChatAppDialog → history details              | Check import progress                 | Sometimes  | History status                   | History status                 | History status                 |
| 32  | History unsupported notice and setup guide                    | ChatAppDialog → history                      | Understand provider limitations       | Setup      | History setup                    | History setup                  | History setup                  |
| 33  | Provider schema choices and prompt fields                     | ChatAppDialog → connect flow                 | Authorize provider-specific setup     | Setup      | Existing flow from detail        | Existing flow from detail      | Existing flow from detail      |
| 34  | Phone and verification code/password steps                    | ChatAppDialog → provider flow                | Authorize phone session               | Setup      | Existing provider flow           | Existing provider flow         | Existing provider flow         |
| 35  | QR generation/pairing emoji/waiting-phone/error               | ChatAppDialog → provider flow                | Pair device                           | Setup      | Existing provider flow           | Existing provider flow         | Existing provider flow         |
| 36  | Cookie JSON credential field and instructions                 | ChatAppDialog → Google Messages flow         | Connect supported browser session     | Setup      | Existing provider flow           | Existing provider flow         | Existing provider flow         |
| 37  | Cancel/abort, connecting, choices-error/retry                 | ChatAppDialog → multi-step form              | Stop or recover setup                 | Setup      | Provider flow controls           | Provider flow controls         | Provider flow controls         |
| 38  | /ditto Slack bot install/settings/uninstall                   | ChatAppDialog → bot                          | Use Ditto inside Slack                | Setup/rare | App → bot, separate history      | App → bot, separate history    | App → bot, separate history    |
| 39  | /ditto Discord bot install/settings/uninstall                 | ChatAppDialog → bot                          | Use Ditto inside Discord              | Setup/rare | App → bot, separate history      | App → bot, separate history    | App → bot, separate history    |
| 40  | No bot available message                                      | ChatAppDialog → bot conditional              | Avoid false capability claim          | Setup      | App capability boundary          | App capability boundary        | App capability boundary        |
| 41  | GroupMe shared chat/agent connection                          | AppCatalog / native drawer                   | Avoid duplicate setup                 | Setup      | Single app detail                | Single app detail              | Single app detail              |
| 42  | GitHub connect/reconnect/disconnect and identity              | AppsTabContent → GitHubPanel                 | Connect code account                  | Setup      | GitHub → Accounts                | GitHub → Accounts              | GitHub → Accounts              |
| 43  | GitHub linked Ditto accounts; current marker                  | GitHubLinkedAccounts                         | Understand disconnect scope           | Rare       | GitHub → Accounts                | GitHub → Accounts              | GitHub → Accounts              |
| 44  | GitHub install/manage installation; chosen repositories       | GitHubPanel                                  | Control repository reach              | Setup/rare | GitHub → repositories            | GitHub → repositories          | GitHub → repositories          |
| 45  | GitHub repo search/language filter/name-updated sort/groups   | GitHubPanel                                  | Find repository                       | Sometimes  | GitHub → repositories            | GitHub → repositories          | GitHub → repositories          |
| 46  | GitHub tool access matrix/loading/error/retry                 | GitHubPanel                                  | Choose agent tools                    | Setup/rare | GitHub → Agent tools             | GitHub → Agent tools           | GitHub → Agent tools           |
| 47  | Google Workspace service selection/select-all/clear-all       | GoogleWorkspaceBundleDialog                  | Choose Google services                | Setup      | Google → services                | Google → services              | Google → services              |
| 48  | Google bundle progress/stop/waiting/signing-in/results        | GoogleWorkspaceBundleDialog                  | Connect services as a sequence        | Setup      | Google provider flow             | Google provider flow           | Google provider flow           |
| 49  | Google per-service account/default management                 | GoogleWorkspaceBundleDialog / catalog        | Manage service account identity       | Often      | Google → Accounts/services       | Google → Accounts/services     | Google → Accounts/services     |
| 50  | Legacy Google account list/service toggles                    | GoogleWorkspacePanel                         | Maintain old connection               | Rare       | Legacy Google detail             | Legacy Google detail           | Legacy Google detail           |
| 51  | Legacy Google disconnect all                                  | GoogleWorkspacePanel                         | Remove legacy access                  | Rare       | Legacy detail → confirmation     | Legacy detail → confirmation   | Legacy detail → confirmation   |
| 52  | Offer retire legacy connection after new Google authorization | AppsTabContent → recommendation              | Avoid duplicate tools/accounts        | Setup      | Separate explicit confirmation   | Separate explicit confirmation | Separate explicit confirmation |
| 53  | App invitations; inviter; Accept; isolated-memory explanation | Browse → MyInvites                           | Accept app invitation                 | Rare       | Manage → Ditto apps & access     | Ditto apps & access            | Ditto apps & access            |
| 54  | First-party Ditto apps; tagline; Open                         | Browse → DiscoverApps                        | Use an approved app                   | Sometimes  | Manage → Ditto apps & access     | Ditto apps & access            | Ditto apps & access            |
| 55  | Spending grants; spend today; daily limit; expiry; revoke     | Browse → AppSpendingGrants                   | Control credit access                 | Rare       | Manage → apps using credits      | Apps using credits             | Apps using credits             |
| 56  | Memory requests/requester/scopes/approve selected/decline     | Browse → AppDataSharing                      | Approve memory access                 | Rare       | Manage → app data sharing        | App data sharing               | App data sharing               |
| 57  | Connected memory grants; Open app/revoke scope/disconnect     | Browse → AppDataSharing                      | Inspect or remove access              | Rare       | Manage → app data sharing        | App data sharing               | App data sharing               |
| 58  | Cross-app workspace read grants; grant/revoke                 | Browse → CrossAppInterop                     | Control cross-app reading             | Rare       | Manage → cross-app access        | Cross-app access               | Cross-app access               |
| 59  | Initial loading/skeleton with native rows retained            | AppCatalog / AppsTabContent                  | Wait without losing context           | As needed  | Loading with retained data       | Loading with retained data     | Loading with retained data     |
| 60  | Partial catalog/status/native failures and retries            | AppCatalog / AppsTabContent                  | Recover without erasing usable apps   | As needed  | In-place retry                   | In-place retry                 | In-place retry                 |
| 61  | Empty connected/attention/catalog/search/category states      | AppCatalog → empty branches                  | Understand absence and next action    | As needed  | Empty with Connect action        | Empty with apps below          | Empty with Connect action      |
| 62  | Close/back/Escape; focus trap and return                      | All shared app dialogs                       | Leave safely                          | Each visit | Existing app dialog              | Existing app dialog            | Back on mobile; inline desktop |
| 63  | Notification/confirmation visibility while modal open         | User report / DITTO-1077                     | Disconnect without hidden decision    | As needed  | Inside account view              | Inside account view            | Inside account view            |
| 64  | Direct connector arrival and reload                           | Parallel routing work; no route changes here | Open named app from onboarding        | Setup      | Named app detail                 | Named app detail               | Selected app workspace         |

The non-directory AppCatalog mode also offers Featured, sort, status/category dropdowns and list/card preference; these are already hidden when connectionDirectory=true. This round neither deletes them nor adds them as directory complexity.

Scattered jobs: 3 (find/connect, inspect permissions, repair access). Name ambiguity: 2 (Browse hides a connection action; “apps” can mean provider accounts or Ditto app grants). One mixed-purpose group: Browse contains discovery plus existing credit/memory grant management. Provider-specific settings remain grouped by the app; moving their controls must not broaden authority.

Rare/destructive work stays in app details or Ditto apps & access. Disconnect/revoke retains explicit confirmation and its exact account/workspace scope; adding/editing permissions is a separate provider approval. Connecting an app does not approve a send.

## Prototype coverage and limits

The same 11 synthetic apps and account records feed every option. Today renders the current AppCatalog from main `20316308e581` through its nativeApps interface. Its directory filtering, search, category and display are real. Provider detail actions and the Browse-only access section are mockup content shared with the alternatives; Today is **not** a full production Settings-shell replay. This avoids inventing a simplified catalog baseline while making no real account calls.

Working prototype interactions: search/categories, setup/management navigation, list pagination, app details, two accounts, rename/default, disconnect confirmation/cancel/success/failure preview, review/wait/cancel/retry authorization, history update switch, separate bot section, readonly/write choice, paused account management and no-action unsupported app. Ditto app grants, Google service controls, repository settings and schema-driven auth are location previews with explicit text; their backend workflows are preserved in the map and are not reimplemented.

“No connections” changes the shared fixtures; “Chat feature enabled” hides unconnected gated chat apps while retaining manageable existing accounts. Actual entitlement checks are **not** bypassed or simulated as live proof. Play/Restart/scrub exercises retained-data loading → error → recovery; it does not simulate successful OAuth.

All source changes are mockups only. No merge, production deployment, activation, external send, account credential or live data mutation.

## Run and version URLs

```sh
bun install --frozen-lockfile
MOCKUPS_PORT=3047 bun run mockups
# Built assets used for the browser check:
bun run build:mockups
MOCKUPS_PORT=3047 bunx vite preview --config vite.config.mockups.ts --host 127.0.0.1
```

- [Today](http://127.0.0.1:3047/mockups/connection-directory/today)
- [A · Connect first](http://127.0.0.1:3047/mockups/connection-directory/connect-first)
- [B · One directory](http://127.0.0.1:3047/mockups/connection-directory/one-directory)
- [C · Connection desk](http://127.0.0.1:3047/mockups/connection-directory/connection-desk)
- [Direct GroupMe example](http://127.0.0.1:3047/mockups/connection-directory/connection-desk?connector=groupme)

The local server is a review convenience. The pushed branch/draft PR is the durable source. A clone on another machine can reproduce these URLs by running the command above.

## Validation

See QA.md for observed browser checks and check results. Production provider authorization, sends, shared notification stacking, full Settings consolidation and measured findability remain outside this mockup proof.

Workspace: `/Users/peyton/code/ditto/heyditto-stack/workspaces/connection-directory-mockups-20261021-011049-164e16`; clones: ditto-app (changed) and brand-kit (read-only); shared task branch `mockup/connection-directory`. Preserve the workspace/server for the owner review.
