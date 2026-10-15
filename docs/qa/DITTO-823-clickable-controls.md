# DITTO-823: clickable billing controls

Peyton's release requirement: payment setup, configuration, save actions and
other launch controls must look clickable at rest in every theme. Hover alone
cannot communicate that an action exists.

## Implementation

- The app-wide shared outline Button now has an opaque raised fill, a visible
  ink-derived border and explicit label color in both modes. It no longer uses
  a translucent dark input background and an input-colored border.
- Shared buttons use a pointer cursor. Link-style actions remain underlined.
- Billing disclosures have a full boundary, fill, plus/minus indicator and
  keyboard focus outline. Plan options and provider rows use the same boundary.
- Auto-top-up is three steps: add a payment method, choose refill limits,
  authorize and enable. The payment button comes before the fields, because
  Stripe navigation would otherwise discard typed limits. Payment setup is
  explicit that no charge happens now; consent remains unchecked and required.
- The existing native billing exclusion and backend financial behavior are
  unchanged.

## Observed browser evidence

Candidate served locally from Vite against generation 916474b3 of pr-3260
through an exact preview-only local API adapter. This is UI evidence, not hosted
frontend deployment proof. The adapter changes neither preview CORS nor its DB.

| Scope                           | Evidence                                                                                                                                                                                                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Actual seeded Free billing page | Plans, credits, auto-top-up, usage, provider categories/rows/save expanded; 39 button/disclosure targets, no target below 44px and no horizontal target overflow at 390px; no horizontal target overflow at 320px.                                                                                                 |
| Shared component theme fixture  | Actual Button component plus production disclosure CSS; all five brand palettes, light and dark, at 1280px, 390px and 320px. 140 controls per width (shared buttons, disclosures and seven custom actions), including 10 disabled controls. No overflow.                                                           |
| Contrast                        | 130 enabled text samples per width: minimum 6.11:1. Primary/outline/disclosure boundaries: minimum 3.29:1 against surrounding canvas. Disabled controls excluded from contrast thresholds.                                                                                                                         |
| Keyboard                        | Tabbing from a disclosure reached the next button with :focus-visible and a rendered ring. Native details expansion worked.                                                                                                                                                                                        |
| Negative control                | Temporarily restored the original shared Button source: all 20 outline samples failed the 3:1 boundary check, and all 50 enabled button samples lacked the pointer cursor. Restored fixed source afterwards.                                                                                                       |
| Functional regression           | Existing AutoTopUpCard suite: 19 tests. Existing BillingTabContent, UsageTabContent, ResourcePlanCard, APIKeysTabContent and CreditTopUpCard suites: 143 tests. All pass. Three additional suites (chat setting controls, file suggestions and Appearance) add 24 passing tests, 186 total.                        |
| Static/build                    | Typecheck passes. Lint: zero errors, 17 existing warnings outside changed files. Development build passes. The unchanged AGENTS.md fails the repository-wide pre-commit format hook; changed-file format checks pass and publication bypasses only that hook. CI cost pause applies; no automatic CI pass claimed. |

## App-wide audit boundary and release gate

Inventory: 181 non-test TSX files consume the shared Button; 203 files contain
816 raw button elements. The shared fix reaches its consumers automatically.
98 raw buttons in 24 files have no local style attribute; audit them by checking
their ancestor-owned CSS rather than treating an absent class as a defect
(files/editor toolbars, chat cards, navigation and sheets use this pattern).

The source pass also identified weak standalone actions in chat settings receipts, file-conflict recovery, file suggestions and Appearance shortcuts. Their six CSS selector families now use the same visible fill/boundary, 44px targets and focus indicator. Navigation, icon controls and menus retain their own existing affordance.

The measured billing flow and shared theme primitive pass this round. This
does **not** certify every raw/custom action, hidden modal, native surface,
custom user palette or error state. Those remain part of Peyton's requested
app-wide release audit; do not call the whole release gate closed from these
billing measurements alone. Hosted frontend deployment/retest is also required
before describing these UI changes as live.

## Sandbox cleanup

The separate live $25 auto-top-up notification/replay test passed on backend
78dadb39. Three actual Stripe TEST event resends produced no second credit,
purchase or notification. Auto-top-up was disabled, the dummy card detached,
the wallet restored to $1 and the original disabled $25 cap restored.
Real test-payment audit history remains ($50 this month). Production untouched.
Review and infra#257 remain deferred/inactive.


## Follow-up app-wide pass (2026-10-15)

The original control work merged as #3297 (`388001a0`) into the launch branch.
Its Depot preview deployment completed for pr-3260. A guarded before/after
fingerprint was identical except observation time: backend `78dadb39`, generation
`916474b3`, DB/OID, ten accounts, credential digests, subscriptions, wallets,
feature flags, newsletter suppression and organization funding all survived.
The preview remains deliberately pinned to `codex/ditto823-billing-final-qa`;
repointing it to the older backend launch commit would invalidate preservation.
Account re-minting was suppressed only during this deploy, then the original
PR body was restored. No production deployment or mutation was performed.

Independent source audit inspected 27 files plus raw-control searches. It found
two remaining confusion families: file title rename triggers resembled static
headings, and Settings overview Manage/View all actions were transparent muted
text. The follow-up adds a persistent pencil and underline to editable titles,
with a truncating filename span; read-only titles retain static styling.
Settings/directory heading actions now have an ink-derived boundary, opaque fill,
44px targets and keyboard outline. Backend behavior is unaffected.

Affected existing suites: V2FilePreview, V2FilePreviewStyle, V2AccountSurface and
V2HomeSurface, 132 tests passing. Typecheck and development build pass. Lint
reports zero errors and 17 baseline warnings. Checks ran locally, one heavy
suite at a time, as required by the repository's DITTO-843 cost-pause guidance;
paused automatic validation and Ditto Review were not activated.

Follow-up hosted UI proof and independent audit rounds are recorded in the PR
and DITTO-823 comment. Source fixes alone do not establish deployed behavior.

A second independent audit found text-only shared ghost actions (for example,
"Email me a reset link instead"). Ghost labels now retain an underline at rest;
icon-only controls keep their icon affordance. This repairs the shared family
without adding boxes around navigation icons.

The second source round also found three plain-text Chat details image/resource
retry and pagination buttons. They now use the shared outline Button.

The blind hosted browser pass reached eight routes on current app assets
`main-DtWIeXDS.js`. Billing's numbered refill setup and controls were clear in
light/dark. Profile Manage independently reproduced the source finding.
New > Document failed live (HTTP 400, ref `db867jonsvoe4k72ha70`): the UI sent
`artifactType: "document"`, which the backend rejects. New documents now send
`markdown`; text uploads leave the type unset so the existing backend resolver
selects markdown/HTML/CSV from filename and MIME instead of rejecting them all
as `document`. Existing binary handling is unchanged. Two regression assertions
exercise actual creation/upload calls. Preview log evidence establishes the
failure; API-selected creation alone is not proof of the UI repair.

Profile's storage and plan rows now also display forward chevrons, addressing
the blind tester's hesitation that their status text could be static.

The artifact-contract audit caught a second-layer problem: arbitrary text paths
must end in .md; HTML requires .html. Text imports now explicitly select
markdown/HTML/CSV and add the corresponding suffix when needed, retaining the
original name as title and announcing the imported path. Markdown/HTML/CSV files
already using their native suffix keep it. Tests cover TXT, JSON and HTM as well
as CSV. Untitled paths use independent UUIDs, so a second document does not
collide with the first one on the same day; a two-create regression covers it.

Live contract smoke against exact pr-3260 backend 78dadb39: six payloads (two
empty markdown docs, TXT and JSON imports as markdown, HTM as HTML, CSV) each
created HTTP201, read HTTP200 and cleaned up HTTP204. This proves API acceptance,
not hosted UI execution. Negative control with original launch Library source:
all six new contract/collision tests failed; restored fixed source passes64
Library cases. An additional no-MIME HTM case covers extension-based detection.


### Standalone links and batch controls

The broader raw-control sweep found Tool picker All/None, Readable threads Clear
all and Space transfer cancellation using hover-only underlines. Corrected that
self-declared link/action pattern systematically: 35 class sites in 27 components
now show an underline at rest and thicken it on hover. Existing permanently
underlined classes were skipped. All/None also have explicit 44px targets.
Temporary-chat bulk deletion has a filled boundary and keyboard outline, with
its Studio override retaining 44px height. Standard hover/focus row-overflow
menus remain standard row-overflow menus.

This final styling delta changes class strings only. Changed-file formatting,
typecheck, lint (zero errors/17 baseline warnings) and development build pass.
No automatic validation, Review or production activation was performed.
