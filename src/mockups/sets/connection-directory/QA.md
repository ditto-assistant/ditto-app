# Mockup QA — October 21, 2026

## Current B: one alphabetical list and Spotify-style pills

This round supersedes B's tile/list toggle and stacked Your connections/Connect an app sections. Earlier screenshots/checks below are historical. B now has one compact list, sorted before pagination, with All apps (default), Connected and Needs attention pills. The 99-category picker remains separate.

- Typecheck, repository check (24 existing warnings, zero errors), mockup build and the Impeccable detector (`[]`) passed.
- At 1440px, Show more exposed all 13 synthetic provider rows in one feed, ordered Discord → GitHub → Google Workspace → Google Workspace (legacy) → GroupMe → Outlook → Paused app → Resend → Slack → TeamSnap Classic → TeamSnap ONE → Telegram → WhatsApp. All measured 72px high. Connected returned six existing connections, including two needing attention; Needs attention returned the two expected rows.
- A deliberate Connected search for GroupMe showed the scoped empty state. Search all apps retained GroupMe and returned its Connect result. With category Email plus Connected and query Outlook, the same action retained both query and category and returned Outlook.
- At 390px, all three pills fit on one line, each 44px tall. All six Connected rows measured 72px; page horizontal overflow was zero. The initial 16px pill text wrapped the third pill; explicit 14px type and tighter horizontal padding corrected that prototype layout.
- Current screenshots: `review/alphabetical-list-desktop.png` and `review/connected-pills-mobile.png`; geometry/order evidence: `review/pills-checks.json`. Mobbin reference links and interpretation are in MOBBIN.md.

App metadata/results remain synthetic samples; this does not prove production server sorting, cursor pagination, real provider access or comparative findability. Production implementation remains on hold.

## Full category scale correction

Read-only browser inspection of the signed-in `app.heyditto.ai/connections/apps` showed 99 category labels, 1,430 apps in Browse and 55 Email results. The horizontal strip measured 12,150px within 880px. Only public category labels/counts were saved; no account details or production screenshots were committed.

The revised A/B/C use the full 99-label snapshot in a searchable picker. It is a design fixture, not a live provider query. Typecheck, touched-source lint (zero warnings) and mockup build passed.

Built-browser checks:

- 100 choices mounted: All categories plus 99 observed labels. The list scrolls vertically inside a bounded popup, with zero horizontal page overflow at 1440px and 390px.
- Desktop popup measured 384 × 414 at x896/y13 within a 1440 × 900 viewport. Mobile popup fit within 390 × 844. The first attempt extended to y=-89; enabling viewport-aware sizing corrected it. This was a prototype-only geometry correction, not a production overlay fix.
- Category search `email` yielded Drip emails, Email, Email newsletters and Transactional email. ArrowDown moved into/between the options; Enter chose Email. Focus returned to the category trigger after the closing animation.
- Email displayed the synthetic Google Workspace, Outlook and Resend examples. App-name search `outlook` narrowed to Outlook; switching Tiles/List retained both filters.
- Escape retained the chosen category and returned focus. `AI safety` found the full long label and selecting it caused no mobile overflow. A nonsense category query displayed the explicit no-match state.
- Evidence: `review/categories-desktop.png`, `review/categories-mobile.png`, `review/category-checks.json`. Source metadata and future production acceptance requirements are in README.md.

No production directory implementation, category API wiring, canonical key export, live connection change or full-catalog result QA is claimed. Earlier fixture counts below are historical; the current app sample is 13 providers plus optional DittoBench.

## Selected B refinement

Peyton selected B and the compact LangChain reference. Refined source passed typecheck, repository check (24 existing warnings, zero errors) and a mockup build. Browser checked emitted assets, with no concurrent source mutation during the build.

- Desktop measured 1440 × 900: three columns, first tiles 365px wide and 102px tall; zero page overflow. Screenshot `review/compact-tiles-desktop.png`.
- Tiles → List preserved a GroupMe search, returned the same Connect result, removed tile elements and wrote `?view=list`. Reload kept List selected. Returning to Tiles wrote `?view=tiles`.
- Default/empty fixtures hide standalone Ditto apps/access and DittoBench. The explicit OAuth fixture adds DittoBench to Your connections with **Access to Ditto**, not a new discoverable app.
- Mobile measured 390px: all tile bounds stayed inside the viewport; zero overflow. With DittoBench open, revoke confirmation was inside the dialog, elementFromPoint reached it, and focus moved to Keep connection. Revoke removed its tile while retaining the dialog receipt, which was focused and on top. Screenshot `review/dittobench-mobile.png`.
- Permissions are explicitly synthetic. No live OAuth authorization or revocation occurred.

The earlier checks below document the original round. Their 64-row inventory is superseded by the 65-row map and owner-directed deferrals in README.md/inventory.json.

## Initial round

Checks exercise a synthetic design study. They do not establish real provider authorization, successful sends, production notification stacking or comparative findability.

- `bun install --frozen-lockfile`: completed.
- `bun run typecheck`: completed with no diagnostics.
- `bun run check`: completed; 24 existing repository warnings, zero errors; all files formatted. No warnings in this set.
- `bun run build:mockups`: built the simulator-only picker. Browser uses the emitted assets through Vite preview, not a concurrent source/dev build.
- Pinned Impeccable detector on this set: `[]`. One initial inspection/fix batch corrected font scope, scenario filtering and account feedback; a confirmation pass follows.
- CI/Depot preflight not launched: this clone's AGENTS.md explicitly pauses automatic lint/test jobs under DITTO-843 and says to run affected checks locally.

Built-in browser inspection:

| View  | Mobile width | Initial row coverage                                      | Desktop width observed | Page horizontal overflow |
| ----- | -----------: | --------------------------------------------------------- | ---------------------: | -----------------------: |
| Today |          390 | 6 connected/problem app rows; GroupMe absent until Browse |                   1440 |                        0 |
| A     |          390 | 5 disconnected/unsupported app rows                       |                   1440 |                        0 |
| B     |          390 | 11 connected/new/unsupported rows                         |                   1107 |                        0 |
| C     |          390 | 7 master-list app buttons + Show more                     |                   1107 |                        0 |

The inspector's viewport changed during the desktop batch; the table records measured innerWidth, not the requested width. Desktop and mobile screenshots were inspected. Native screenshot scaling after viewport overrides can disagree with CSS dimensions; DOM viewport metrics and tab screenshots were used. Keyboard activation was used where pointer automation failed to hit a control after a resize.

Observed interactions:

- C: select Google Workspace, switch default Personal → Work, rename Work → Coaching work; visible account/default text changed.
- C: disconnect confirmation can be cancelled, retaining both accounts.
- C: GroupMe review → waiting → cancellation shows no new account connected, and keeps history/tools separate.
- C: prototype `?connector=groupme` opens the selected detail after reload; at 390px the master list has no visible GroupMe button while the detail is open.
- A: Manage connections opens the account list using keyboard activation.

Final confirmation pass:

- Played loading/error/recovery in all four versions, then exercised no-connections plus chat-disabled fixtures in each. GroupMe disappeared, the unsupported ONE notice remained, and page overflow stayed zero at measured 390px.
- Opened B's Google account dialog at 390px. Disconnect moved focus to **Keep account**. Preview failure retained accounts and displayed feedback inside the dialog. Successful demo disconnect removed Work, left Personal, kept the dialog open, and moved focus to the receipt.
- For both failure and success, `closest('[role="dialog"]')` was present and `elementFromPoint` hit the feedback itself: it was on top, not hidden by an overlay. Page overflow remained zero. This verifies the prototype response placement, not the shared production notification queue.
- The 64-row in-picker map scrolls within its container at 390px and does not create page overflow.
- C's GroupMe direct entry survived reload; mobile list buttons were hidden while detail was open.
- B's final desktop confirmation measured **1440 × 900**, zero overflow, with Ditto Brand Local heading type.
- B search for GroupMe returns the Connect result and labels the empty management section **No connected apps match**; Sports filters to Classic plus the unsupported ONE notice. Zero page overflow.
- Evidence: `review/checks.json`, `review/disconnect-mobile.png`, `review/one-directory-desktop.png`.

Limitations: Google per-service controls, GitHub repository/tool panels and Ditto memory/spending grants are explicit location previews, not full working backend workflows. The Today baseline uses the real current AppCatalog with synthetic nativeApps props, while its account detail/access contents are shared prototype components. Full app shell, OAuth, physical devices and live feature entitlement are not tested.
