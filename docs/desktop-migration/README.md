# Ditto Desktop migration — DITTO-1606

Ditto-app is the product foundation. Its Solid UI, auth, chats, files, settings,
capability manifest and accessibility remain authoritative. Desktop systems
attach through a narrow native bridge. No t3code renderer, upstream app shell,
gitlink or submodule belongs in this dependency graph.

Peyton's October 28 instruction supersedes DITTO-1147's October 19 keep-the-fork
decision for this migration. The historical decision remains at
https://omniaura-team.atlassian.net/browse/DITTO-1147.
Parent: DITTO-1605; storage/organization: DITTO-1607; public readiness:
DITTO-1324 and DITTO-1273. This PR does not authorize repository archival,
visibility changes, credential revocation, data destruction or signed releases.
The engineering parent message was retrieved, but reported approval replies
were unavailable through the connector. Start authority is Peyton's direct request.

## Source coverage

The adjacent source manifests contain every branch and every all-state PR
returned by fully paginated GitHub REST enumeration on October 28.
They record source authors and exact source/base SHAs; they contain no patches
or credentials. Enumeration is not proof that a source has been ported.

| Repository    | Branches/pages | PRs/pages | Open | Closed unmerged |
| ------------- | -------------- | --------- | ---- | --------------- |
| ditto-app     | 540 / 6        | 2631 / 27 | 151  | 587             |
| ditto-desktop | 39 / 1         | 42 / 1    | 4    | 1               |

Foundation: ditto-app main 8ef2dd03468cb0498601acc0151e358adc40323d.
Desktop reference: main 3af5058c8a4308d303e682537bf053d5fbdbce65.
Brand reference: 9a6c12f20d93df1e3f13227823cde430a98e49ef.
The capability table is deliberately explicit about unfinished integration.
Every branch/PR remains in the manifests until independently classified;
unclassified means unresolved, never intentionally omitted.

## Capability map and implementation order

| Source                                                          | Capability                                                                                                                                                | Destination                                              | Validation needed                                                                                  | Disposition                                                                                                                               |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| app main                                                        | Mature Ditto product, auth, chat, files, settings                                                                                                         | Existing src/                                            | Existing focused tests, simulator and packaged app                                                 | Foundation retained                                                                                                                       |
| app #1494, Nick Allen, 004a62c060ad5a53720798557d5b7d79d6fd2ae4 | Electron shell, navigation/permission policy, auth popup, native commands, packaging/smokes                                                               | desktop/, src/lib/desktop\*, build scripts               | Port original focused tests; current-app packaged auth, passkeys, OAuth callback and install smoke | Selective shell integrated; passkey account chooser, device-code link and per-account keys wired (#3591); real passkey/account QA pending |
| desktop main                                                    | Local memory/index, channels/chat sync, browser, native Computer Use, Pi, Codex/Claude/Cursor/Grok, device network, remote control, Teleport, maintenance | desktop/runtime/, native bridge; existing Ditto surfaces | Source node tests, isolated data, real local harness, multi-harness/recovery                       | 43 modules extracted; coding/channel slice and local capabilities integrated (see below); accessibility helpers and Pi packaging pending  |
| desktop #31, Omar, ce5949545b3a1ca69f6e75d2b8b5a8ec4c687703     | Shared T3 provider runtime                                                                                                                                | desktop/runtime/provider adapters                        | Compare actual changed modules, protocol tests and real CLI sessions                               | Isolated worker and protocol fixtures integrated; live CLI accounts pending                                                               |
| desktop #32, Omar, d30f75371f4d6dfec39c394e58cda65adeacfec7     | Agent Computer Use                                                                                                                                        | Native consent/tool boundary                             | Fixture denials, real approved device use, revoke/recover                                          | Live + consent-gated Computer Use wired behind desktop_live_mode; real TCC/actions unproven                                               |
| desktop #29, Omar, d734e95d6bb84dfb928d1efaaec0c87b2c9d7bab     | OmniSynth MCP tools                                                                                                                                       | Bounded native tool module                               | Tool contract and DAW fixture/real supported smoke                                                 | Ported as bounded OmniSynth tools behind a per-account toggle (#3588); real DAW smoke pending                                             |
| desktop #16, Peyton, 04c20839c104247d069b3d7cd7228f7d1a5a369f   | Telegram build/fork operations                                                                                                                            | Native channel build/operations where applicable         | Inspect delta versus shipped channels                                                              | Credential validator/build helper retained; active local channel Go/UI integrated in draft                                                |
| desktop #35, 7dc5c038a0dcefa24db573fd9977079d4bcbf2d4           | Closed unmerged agent merge-command permissions                                                                                                           | Contributor guidance only if still applicable            | Inspect actual patch                                                                               | Inspected: old fork CLI permission only; current repository authorization retained                                                        |
| app #3539, 48053e4788 (full SHA in manifest)                    | Solid 2 RC                                                                                                                                                | Existing src/ after intended base reconciliation         | Framework migration owner's checks plus desktop tests                                              | Active independent work; do not overwrite                                                                                                 |
| app #3549, ccff898285d1bcd6b705fdf7a61988c03fc92b49             | Agent message provenance                                                                                                                                  | Existing chat renderer/protocol                          | DITTO-1610 owner regression and latest backend save-path repair                                    | Active WIP, not completed; recheck before integration                                                                                     |
| All other branch/PR heads in manifests                          | Shipped, unfinished, competing, historical or asset-only work                                                                                             | Per-source destination required after delta inspection   | Exact patch, overlap, authorship, tests and drift                                                  | Unclassified; migration cannot be called complete                                                                                         |

Incompatible alternatives require an explicit disposition from Peyton.
Examples already surfaced to the coordinating chat: #1405 explicitly competes
with #1392, #3280 explicitly says DO NOT MERGE, and encryption experiments
#2631/#2782/#3257/#3273 overlap. Inventorying those sources does not authorize
replacing current behavior with every historical variant.

## T3 systems boundary

Upstream inspected: pingdotgg/t3code at
9e09926d97824179d97311d1a810c6b5bb60d2d1 (October 28), MIT.
Current source has packages/contracts, shared, client-runtime, provider-core,
provider-specific adapters, tailscale and ssh; server orchestration lives in
apps/server/src/orchestration-v2, remote HostBridge and websocket services.
Tailscale/ssh/provider-core manifests are private workspace packages and depend
on other internal packages. They cannot simply be named as registry dependencies.
Confirm published package availability and dependency closure before choosing a
runtime; do not let a package import pull the upstream UI back into the app.

Prefer published compatible systems. For bounded vendoring, retain MIT text,
upstream/source commit, authorship, per-file original paths/hashes and adaptations.
Keep protocol adapters independent of Solid/React. Updates must be reviewable
against the pinned source and rerun contract, permission, recovery and transport
tests. Preserve Tailscale and t3connect transport behavior, environment-scoped
authorization, pairing/reconnect, receipt/replay protection, sessions/projects,
tool streams, files and interruption handling. A visual recreation is not parity.

## Data migration and rollback contract

Installed hey-ditto-local data and Keychain identity must survive. Development
must use an isolated task-owned home. Inventory formats and versions read-only,
then rehearse on fixtures. Never open the live SQLite database read-write during QA.
Use a copy-once staging destination, SQLite backup/snapshot semantics for WAL,
checksums/counts and a durable migration receipt. Never replace an existing
destination, follow unexpected symlinks, move credentials, delete source data,
or resume old running tasks automatically. Credential transfer is separately gated.
On interruption preserve the source and reject partial destinations until the
receipt is complete. Rollback opens the untouched old app/data; new-format writes
must not mutate the old data. Check local sessions, settings, files, provider
continuations and account boundaries before proposing a real cutover.

DITTO-1607 shares the project/session/artifact ownership and receipts boundary.
It must support bounded inventory and reviewable cleanup later; migration does
not grant arbitrary filesystem scanning, deletion or organization permissions.

## Release and cutover gates

1. Classify and reconcile every relevant source at exact heads; re-enumerate
   branches/PRs and fail on unreviewed drift. Record owned local WIP coverage.
2. Validate current app and extracted native systems independently, then together.
   Fixture tests must cover denied/unpaired environments, cross-account state,
   interrupted startup, reconnect, duplicate commands and multi-harness routing.
3. Run actual isolated local harness and unsigned packaged app/install smokes.
   Exercise auth, passkeys and OAuth callbacks with exact human steps where needed.
   Web preview evidence cannot establish any of those native claims.
4. Obtain explicit consent for any new Tailscale/t3connect enrollment, remote
   control, credential transfer or spend; validate on the company tailnet.
5. Review migration/rollback rehearsal and parity with owners, obtain current-head
   Ditto Review and required human approval. Automatic validation is paused under
   DITTO-843; affected local checks substitute for disabled jobs.
6. Prepare separate approvals for signing/publication, visibility and retirement.
   DITTO-1273/1324 credential/history/fork-CI gates remain independent. Retain
   old repository, branches and user data until authorized cutover is proven.

## Implemented native slice and observed checks

The app owns the Electron main/preload, navigation and permission policy, native
commands, packaging and the current Ditto renderer. The selective port of app
#1494 retains Nick Allen's attribution. A local coding panel is integrated into
the existing Ditto Code settings with shared components and durable drafts.
The host selects projects through a native folder dialog, persists task output
in isolated SQLite, limits concurrency, drains owned subprocesses and records
interrupted work without restarting it.

Desktop #32 supplies bounded native modules; copying a module does not mean its
feature is connected. Desktop #31 supplies the provider protocol worker and a
143-file dependency closure, with original paths, hashes, license and attribution.
Its Effect RC ABI is bundled into a separate worker process; current T3 transport
uses Effect 4.0.5 in the Electron main process. All four provider fixtures exercise
real child-process protocols, continuations, approval decisions and cancellation.
There is no upstream renderer or application snapshot in the app dependency graph.

The fixture-only migration module snapshots WAL-backed SQLite with backup semantics,
copies Pi transcripts into an exclusive destination and verifies a complete checksum
receipt. It excludes credentials, rejects symlinks and partial receipts and leaves
source data untouched. It is not wired to installed user data. It does not establish
a stopped-source cutover or complete identity/settings/channel migration.

Observed on October 28, with this checkout's pinned Node 22.23.4:

- Native suite: 130 tests, 128 passed, 2 optional Rust-binding skips.
- Desktop policy and T3 transport: 84 tests passed in 9 files.
- Billing tests: 49 passed, including the desktop portal handoff.
- App and desktop TypeScript checks passed; static desktop security audit passed.
- Actual Electron/current-app simulator smoke exercised project/task controls,
  reload-persistent draft and disabled run without a project. Geometry was measured
  in that fixture. Its baseline `/sessions/active` schema error remains separately
  tracked; it did not prevent the tested settings flow.
- An earlier native slice produced an unsigned macOS arm64 app and passed the
  packaged shell smoke. The expanded provider worker and canonical icon still
  require a rebuilt package and current-head smoke.

The icon source is the canonical brand-kit dark 1024 PNG. Existing app theme tokens
match the canonical kit; native window background uses the Carbon role tokens.
This does not establish all-theme or production brand acceptance. Companion brand
provenance: https://github.com/ditto-assistant/brand-kit/pull/28.

Unfinished: OS-profile versus cloud-account isolation and account switches; native
auth/passkeys/OAuth; actual installed CLI sessions; native tool/Computer Use consent
and helper packaging; channels, Pi and OmniSynth integration; Tailscale/t3connect
pairing and reconnect; full source dispositions; migration/cutover rehearsal; exact
current-head review and deployment. No remote enrollment or installed-data mutation
has occurred. The draft is not merge-ready and migration parity is not complete.

## Moving owner dependencies

The drift capture in `sources/drift-20261028.json` records 8 changes since the
initial inventory (including this migration's own branch/PR). The newer snapshot
contains 542 app branches and 2633 PRs; the initial snapshot is retained for audit.
The file-level sweep inspected 738 unmerged app PRs (36,956 file rows) and all 5
unmerged desktop PRs (158 file rows). After refreshing #3549/#3550/#3551/#3552, the durable TSV covers 740 app PRs
and 37,232 file records with zero observed head drift in the refreshed set. The
#1596 count disagreement is a same-path remove/add pair for CLAUDE.md: 548 rows
but 547 unique paths, matching GitHub's count. Three old PRs (#392/#389/#87)
still report changed_files=0 while returning 4/1/6 file rows. Their returned rows
are preserved; failed historical diff/compare retrieval does not resolve that
uncertainty. Enumeration is not reconciliation.
Local metadata inspection covered 59 relevant checkouts with zero dirty snapshots;
that is bounded point-in-time coverage, not proof that all disk WIP was inspected.

Owner heads observed during this round:

- app #3549: ccff898285d1bcd6b705fdf7a61988c03fc92b49; backend #3991:
  73dd17219e57c166188eba9140bbff48d70d897a. Backend #3991 subsequently merged as
  dd6ace0b38bbfe038acc468c80ba62689ce059a8; the owner reports served API and
  active worker health at that merge. App #3549 remains separate active WIP.
- app #3550: 8b97598ca7573036ca58439e7dfeaa211a938986; backend #3987:
  210ca4a1a2b10171194548ddfc1d30c227b0bc04.
- app #3552: fde1c3308ec3d425f0becab7b3698c47095e4cef.
- Solid 2 app #3539 remains a sequencing decision with Peyton; the app foundation
  choice is already settled and is not reopened by that decision.

Paired QA will carry reviewed exact owner backend commits into an isolated
preview-only companion branch, record the full commit list and use one backend
marker. That branch is not a product dependency shortcut. Final landing waits for
owner backend merges, then app #3549/#3550, then rebases this migration onto the
resulting main. Updated owner implementations win when heads drift. Both behaviors
must pass together. The `/sessions/active` fixture failure must be independently
reproduced; source inspection of #3550's new handler alone is not runtime proof.

## Local Telegram and Discord: required preservation

Peyton explicitly requires both of his local integrations to reach ditto-app main.
They remain required end-to-end parity, including native helpers, QR login and
expiry/cancellation, device credential storage, restore, directory/message reads,
explicit sends and receipts, source UI integration, and Discord's consented cloud
sync. Telegram cloud sync is not enabled by the source chat-sync provider allowlist;
that must not be invented as existing parity.

The desktop revision contains two copies of the native Go helpers. Its active
`build-channels.cjs` uses `apps/desktop/native/local-channels`, which contains fixes
absent from the top-level `native/` copies: generation-safe Discord login failures,
QR expiry, cached/concurrent Discord directory reads, structured REST errors and
Telegram restore-error propagation. The extracted `native-src` uses that active
copy. Provenance records the superseded top-level hashes. Both Go helper suites
pass with GOTOOLCHAIN=local and bounded Go build parallelism. PR #16's Telegram
build credential validator and four tests are preserved alongside the adapted
opt-in build helper. No cloud secret lookup, real login, Keychain access, message
send, credential transfer or legacy data activation was exercised.

PR #35 changes only the old fork's `.claude/settings.json` merge-command allowlist.
It adds no product capability; the owning app uses current repository authorization
rules instead. Its source remains inventoried. PR #16's obsolete fork CI/release
workflow changes remain archived source context; copying them into the app would
replace its own release ownership and is not part of local channel parity.

The expanded unsigned package was built, but its first launch failed before CDP.
Inspection found an invalid ASAR file layout (package.json extraction returned
another file's bytes). Source files were being edited during packaging; repeat
packaging from a stable source snapshot before interpreting this as a runtime
regression. The earlier packaged-shell pass does not validate this expanded build.
Electron run-as-node ASAR fixtures independently pass all six provider tests.
The host's project history check also fails with the scope-before-limit fix reverted.

## Native channel slice: integrated, private QA only

The source's Ditto-native Solid UI is now ordinary app source under `src/desktop`.
Its state and transport are independent modules; native UI loads behind a guarded
lazy boundary. The current sidebar, shared header, transcript/composer and surface
coordinator host the feature. There is no alternate T3 renderer or build-time
product overlay. Native drafts use the existing durable mirror with no cloud draft
endpoint. Provider access begins when the person manages a local service; merely
opening the shared app does not restore local credentials.

Native IPC exposes only enumerated chat/sync operations. Sends capture the selected
native account, destination, content hash and durable logical intent. Confirmed
receipts survive restart. An uncertain or crash-pending claim may recover only via
`message.receipt`; missing receipts stay fenced instead of submitting again. Both
Go helpers implement that read-only operation. Closing drains owned children and
prevents a queued operation from restarting a closed channel component.

Observed with disposable peers in the actual unsigned macOS arm64 package:

- Discord and Telegram rows, native transcripts, explicit sends and confirmed
  composer cleanup passed through the current shared UI.
- A simulated response lost after delivery retained the draft; retry performed
  one receipt lookup and no second outbound send, for each provider.
- Opening the app before managing either service made zero provider requests.
- Both Go helper suites passed, including receipt reads that cannot retarget a
  conversation; Discord's receipt fixture asserts GET of the original message.
- Seven affected web suites passed 692 tests. A pre-existing Shell fixture failed
  without QueryClient before the migration change; isolating its remote-session
  child restored the shell unit boundary. The native sidebar import regression
  was fixed by separating state and lazy UI, not by weakening its mocks.

Packaging now copies an immutable source/resource snapshot, bundles the activated
QR/archive dependency closures and marks them handled through the builder's
supported beforeBuild contract. The package contains zero root web node_modules;
its ASAR is approximately 9.2 MiB and the private app is approximately 301 MiB.
The native shell and packaged/current-app simulator flows pass. This supersedes
the earlier invalid-ASAR launch failure caused while packaging mutable sources.
Snapshot receipts record file hashes; this is still an unsigned internal build,
not publication, installation acceptance or real provider delivery.

The Discord helper no longer contains copyleft code. Its QR remote-auth login
and prepared-attachment upload, previously adapted from mautrix-discord under
the GNU Affero General Public License v3.0, were reimplemented from a
behavior-only clean-room specification
(`docs/desktop-migration/discord-sidecar-clean-room-spec.md`) on BSD-3-Clause
discordgo. Peyton's and Omar's original helper code is retained under the
repository license, with lineage in `desktop/runtime/DEPENDENCIES.md`. The
Claude SDK has its own Anthropic notice. DITTO-1273/app #360 track the review.
Final landing, signing and distribution remain gated. Local account QR approval,
real send acceptance, full data/identity migration, account-switch coverage and
other native capabilities remain unfinished.

## Local capabilities: activated, fixture QA only

`desktop/runtime/capability-host.cjs` activates the extracted local systems
behind one enumerated IPC channel (`desktop:capabilities`, registered by
`desktop/capabilities.ts`). Every call carries the signed-in Ditto uid. Each
account has its own directory under `local-capabilities/accounts/<sha256>`
holding its memory index, roots, settings, Pi runs and Pi model sign-in, plus
its own browser partition. Switching accounts cancels the previous account's
Pi task, closes its terminals and hides its browser; its data stays on disk.
Renderer verbs never name a filesystem path: folders come from native
choosers in the main process. The UI is in Settings → Ditto Code.

| Capability                                   | Source                                | State                                                                    |
| -------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------ |
| Local memory scan/search/roots/export        | main.cjs 620-686, memory.cjs          | Wired, fixture tested                                                    |
| Rust memory engine (ditto-harness.node)      | main.cjs 165                          | Wired and packaged when built (`desktop:build:memory-harness`); optional |
| Browser panel                                | main.cjs 404-416, browser.cjs         | Wired, per-account partition; fixture tested, no Electron run            |
| Agent browser for Pi                         | browser-agent.cjs                     | Wired into Pi tasks                                                      |
| Ditto Code (Pi) with memory context          | main.cjs 753-977                      | Wired via `pi-runner.cjs`, fixture tested; not in the private package    |
| Engine status/update                         | maintenance.cjs                       | Wired, fixture tested                                                    |
| Engine sign-in (Codex, Claude, Cursor, Grok) | main.cjs 521-539                      | Wired; opens the engine's own login in Terminal                          |
| Terminal                                     | terminal.cjs                          | Wired, fixture tested; node-pty packaged unpacked                        |
| Google Messages                              | channels.cjs, GoogleMessagesSignIn.ts | Excluded: AGPL via libgm; owner decision 2026-10-29                      |
| iMessage                                     | channels.cjs                          | Wired on macOS; reads need Full Disk Access                              |
| Grok binary packaging                        | build-channels.cjs                    | Wired, skipped unless the CLI is provided                                |
| OmniSynth tools (PR #29)                     | OmniSynthService.ts, tools.ts         | Wired as a per-account, off-by-default Pi extension                      |
| Discord/Telegram accessibility reply helpers | native/\*-accessibility               | Deferred                                                                 |
| Mac computer control in Pi tasks             | computer.cjs                          | Deferred to the Computer Use stack                                       |

Google Messages is not in the desktop build. Its only bridge is AGPL-3.0-only
through mautrix libgm and no permissive protocol library exists, so the owner
removed it (2026-10-29): no bridge build step, sign-in window, runtime module,
service allowlist entry or UI. The extracted modules are recorded as excluded
in the source manifests, and packaging refuses a stale bridge binary.

iMessage sends use the same durable intent claims as Discord and Telegram. It
has no read-only receipt lookup, so an uncertain send stays fenced and is never
submitted again; the person checks the conversation and sends a new message. iMessage keeps its existing rule that
only one-recipient direct chats with a verified handle can send.

OmniSynth: ditto-app has no MCP server host, so the five `omnisynth_*` tools
are a Pi extension. A per-task loopback bridge (`omnisynth-agent.cjs`, same
pattern as the agent browser) holds OmniSynth's discovery token; the sandboxed
agent gets only a random per-task token, revoked when the task ends. Tool names
and arguments are validated before they reach OmniSynth. When ditto-app gains
an MCP host, the same `OmniSynth` client can back an MCP toolkit for the other
coding engines without changing the access setting.

Accessibility reply helpers are deferred. In the source they are Swift
executables driven by T3's `DiscordAccessibilityTransport`; ditto-app has no
consumer, the Discord sidecar is being rewritten in a parallel stack, and the
Accessibility permission flow belongs with Computer Use. The narrow design is
a `channels.accessibility-reply` operation that builds the helpers with
`swiftc` into `native/bin`, packages them through the same filter, and asks for
Accessibility consent before the first reply.

Not proven: real accounts, real iMessage sends, real provider sign-in or CLI sessions, a real OmniSynth, the
Rust engine binding (not built here) and the packaged app with these
capabilities. Pi is not yet in the private package.

## Profile preservation rehearsal

The fixture-only copier now snapshots both local-memory and chat-sync SQLite
stores, Discord send receipts, packet assets and Pi transcripts. It hashes the
reviewed database/journal cohort and recovers SQLite only from a private copy;
it never opens the original database with SQLite. Same-sized source changes,
changed plans, insufficient free space, symlinks and unlisted destination files
fail closed. Unhandled profile entries remain explicit in the plan and receipt.
Credentials and provider logins are not copied or activated.

Nine fixtures pass under pinned Node 22 and Electron's embedded Node 24. A WAL
fixture fails with the previous copier restored because that implementation
creates shared-memory files beside the original source. The fixed fixture
checks the original database/WAL bytes and absence of a new source SHM file.
These are disposable fixtures: no real profile was inspected or migrated. The
copier has no application or IPC entry point, and receipts say rehearsal-only.
Full profile mapping, activation, rollback and real account acceptance remain
unfinished.

Major-feature content follow-through is deferred until parity/acceptance. The
migration agent owns the next blog/artwork and correct-account X Article draft
under the parent delivery tracking. No publication or scheduling is implied.

## Identity and multi-machine layer

`desktop/identity/` owns the desktop account link and everything keyed by it.
It registers one IPC channel (`desktop:identity`) with one call in `main.ts` and
one bridge entry in `preload.ts`. Operations are enumerated and revalidated in
the main process.

- **Account boundary (DITTO-1607).** The renderer says which Ditto uid is
  signed in. Each uid gets its own directory under `desktop-identity/accounts/`,
  named by a hash. That directory holds its `ditto_mcp_` device key and tailnet
  secrets, encrypted with safeStorage, with the uid inside the ciphertext, plus
  its host id and settings. Switching accounts stops the previous account's
  device connection, Remote Control and tailnet endpoint. Signing an account out
  deletes its directory. Status sent to the renderer never contains a key, token
  or device code.
- **Link.** The device-code flow from ditto-desktop `main.cjs`. The signed-in
  window approves its own code through `/api/v2/mcp/device-verify`, so the key is
  minted for the account it is stored under. If a poll is still in flight when
  the account changes, signs out or cancels, its key is discarded.
- **Devices, Remote Control and Teleport.** These use the extracted
  `devices.cjs` and `remote.cjs` with per-account keys and CLI state. Packaging
  bundles `ws` into `devices.cjs` and stages the pinned `@heyditto/cli` with its
  dependency closure under the app's unpacked `node_modules`. The same host
  connection can let Ditto start coding sessions on this computer; see
  [desktop-session-start.md](../desktop-session-start.md).
- **Tailnet (t3connect).** Enrolling requires explicit consent. It publishes a
  loopback endpoint with `tailscale serve` on port 47443, not 443. A ten-minute,
  single-use pairing code in the URL fragment is exchanged for a per-peer token.
  The peer stores that token encrypted, and the host keeps only its hash.
  Request ids are replay-cached, and remote engine updates are refused.
- **Passkeys.** Electron 42 cancels usernameless WebAuthn sign-in unless
  `select-webauthn-account` is handled. The shell now shows a native chooser for
  the app and its auth-provider origins only. The Touch ID platform authenticator
  (`app.configureWebAuthn`) stays off until a signed build supplies a
  `keychain-access-groups` entitlement through
  `DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP`.
- **Project persistence.** The selected project is stored with its realpath,
  device and inode. A folder that is deleted and recreated, swapped for a
  symlink, or removed while Ditto is closed is not reused.

`scripts/tests/desktop-identity-smoke.mjs` exercises these with a localhost
WebAuthn relying party, a fake Ditto API and relay, the mock keychain and an
isolated profile. Real accounts, real passkeys and real tailnet pairing remain
unproven.

## Computer Use and Live: wired, default deny

Desktop #32 (d30f753, including Live PRs #38-#45) is now connected rather than
only extracted. `docs/desktop-migration/sources/computer-live-port.json` records
each ported file with source and destination hashes; files deliberately not
ported, and why, are in `computer-live-dispositions.json`.

- Main: `desktop/computerLive.ts` registers one trusted-sender IPC channel with
  one call in `desktop/main.ts`; policy lives in
  `desktop/runtime/computer-live-host.cjs`. Preload: one frozen, enumerated
  `dittoDesktop.computerLive` object (`desktop/preloadComputerLive.ts`).
- Gates, in order: the per-user backend flag `desktop_live_mode` (off by
  default; served since backend #3795/#3975, API e4da108 on October 29) makes
  the feature available; Computer Use is enabled only from the native setup
  window after macOS Accessibility and Screen Recording are granted to the
  separate helper; Live requires both. Enable is remembered per Ditto account in
  `computer-local-policy.json` and restored at the next launch. Revoke (setup
  window Stop or the `revoke` operation), the emergency STOP and signing the
  account out forget it. The flag turning off and quit stop the helper but keep
  the choice; suspend and screen lock end Live only.
- Renderer: ditto-app's own LiveModeButton and `startLiveMode` drive the desktop
  aura when the flag is on (`src/desktop/liveLauncherState.ts`); the global
  shortcut is Cmd/Ctrl+Shift+L while available. Web orchestrator actions run
  through ditto-app's `createLiveClientActions` (`src/desktop/desktopLiveActions.ts`).
- Not activated: the cloud computer relay (backend #3477 is open and absent
  from the served API), so no computer lease leaves the device.
- Packaging: `desktop:build:computer` compiles the two Swift helpers. The
  third-party cua-driver engine is fetched only with `--with-engine` and is
  checksum-pinned. Everything is unsigned (ad-hoc at most); Developer ID
  signing, notarization and TCC entitlements are owner-gated.

Unproven: real TCC grants, real computer actions, and a real realtime session.
The packaged smoke checks only the packaged files and the default-deny bridge.
