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
Brand reference: 9a6c12f20d93 (resolve full SHA before copying assets).
The capability table is deliberately explicit about unfinished integration.
Every branch/PR remains in the manifests until independently classified;
unclassified means unresolved, never intentionally omitted.

## Capability map and implementation order

| Source                                                          | Capability                                                                                                                                                | Destination                                              | Validation needed                                                                                  | Disposition                                           |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| app main                                                        | Mature Ditto product, auth, chat, files, settings                                                                                                         | Existing src/                                            | Existing focused tests, simulator and packaged app                                                 | Foundation retained                                   |
| app #1494, Nick Allen, 004a62c060ad5a53720798557d5b7d79d6fd2ae4 | Electron shell, navigation/permission policy, auth popup, native commands, packaging/smokes                                                               | desktop/, src/lib/desktop\*, build scripts               | Port original focused tests; current-app packaged auth, passkeys, OAuth callback and install smoke | Inspect and port selectively; avoid old app snapshot  |
| desktop main                                                    | Local memory/index, channels/chat sync, browser, native Computer Use, Pi, Codex/Claude/Cursor/Grok, device network, remote control, Teleport, maintenance | desktop/runtime/, native bridge; existing Ditto surfaces | Source node tests, isolated data, real local harness, multi-harness/recovery                       | Bounded module extraction pending                     |
| desktop #31, Omar, ce5949545b3a1ca69f6e75d2b8b5a8ec4c687703     | Shared T3 provider runtime                                                                                                                                | desktop/runtime/provider adapters                        | Compare actual changed modules, protocol tests and real CLI sessions                               | Pending; reconcile with main provider runner          |
| desktop #32, Omar, d30f75371f4d6dfec39c394e58cda65adeacfec7     | Agent Computer Use                                                                                                                                        | Native consent/tool boundary                             | Fixture denials, real approved device use, revoke/recover                                          | Pending; reconcile latest source with main            |
| desktop #29, Omar, d734e95d6bb84dfb928d1efaaec0c87b2c9d7bab     | OmniSynth MCP tools                                                                                                                                       | Bounded native tool module                               | Tool contract and DAW fixture/real supported smoke                                                 | Pending                                               |
| desktop #16, Peyton, 04c20839c104247d069b3d7cd7228f7d1a5a369f   | Telegram build/fork operations                                                                                                                            | Native channel build/operations where applicable         | Inspect delta versus shipped channels                                                              | Pending disposition; no silent retirement             |
| desktop #35, 7dc5c038a0dcefa24db573fd9977079d4bcbf2d4           | Closed unmerged agent merge-command permissions                                                                                                           | Contributor guidance only if still applicable            | Inspect actual patch                                                                               | Unresolved; not product functionality                 |
| app #3539, 48053e4788 (full SHA in manifest)                    | Solid 2 RC                                                                                                                                                | Existing src/ after intended base reconciliation         | Framework migration owner's checks plus desktop tests                                              | Active independent work; do not overwrite             |
| app #3549, 4dd12c868980615335c9605790116c7d6b44c27b             | Agent message provenance                                                                                                                                  | Existing chat renderer/protocol                          | DITTO-1610 owner regression and latest backend save-path repair                                    | Active WIP, not completed; recheck before integration |
| All other branch/PR heads in manifests                          | Shipped, unfinished, competing, historical or asset-only work                                                                                             | Per-source destination required after delta inspection   | Exact patch, overlap, authorship, tests and drift                                                  | Unclassified; migration cannot be called complete     |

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

No merge, packaged build, install, remote transport, native auth, or live parity
has been established by the initial inventory commit.
