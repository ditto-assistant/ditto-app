# Mockup parity implementation — September 21, 2026

Worktree: `/Users/gothard/.codex/worktrees/ditto-mockup-integration/ditto-app`.
Branch: `codex/mockup-real-app-20260921`. Product: `http://localhost:3000/`, running through `just`; simulator: `http://127.0.0.1:3001/`.
Reference: `/private/tmp/ditto-design-studio-20260921`, unchanged.

This continues the existing dirty integration. It does not claim ownership of the whole branch diff. No commit, PR, merge, backend deployment, or production account mutation was performed.

## Visible layout correction after review

The user correctly identified that functional parity had retained too much of the old Files composition. The final pass restores the reference's page title and subtitle, consistent mobile18px/desktop38px insets, Browse your library heading above the category shelf, equal-height rectangular cards, library title with adjacent list/grid switch, and one coordinated search/filter toolbar. Mobile keeps its existing circular swipe/wheel/keyboard carousel, with explicit previous/next controls. Desktop retains horizontal shelf scrolling with working arrows. File rows are flat; folder locations remain visible and actionable filters. This removes the old storage-path tree as an extra step before opening a file.

Mobile title is27px, and desktop cards measure124px consistently. Browser inspection confirmed no horizontal page overflow at390/412 and1280px. The user's selected blue palette was preserved; the neutral screenshots use the existing Carbon palette.

## Implemented from the parity audit

- Conversation: real In this chat overview with active memory, loaded conversation artifacts, generated images, sources and recalled memories. Narrow screens use an overlay without navigating away or unmounting the conversation. Context closes on leaving conversation surfaces. File opening and closing retain existing unsaved-editor guards.
- Transcript: historical model identity only when recorded, concise recalled-memory/action summaries in Details, a direct Save as document action for document-shaped answers, optional new-chat starter actions that prefill without sending or replacing a draft.
- Files: list/grid, folder filter, visible current sort, local starred filter and file stars, metadata columns, clear filters, announced result counts, desktop library beside the document, mobile Add files, category controls, pinned folder shortcuts and restrained type colors.
- Agents: purpose-first rows, All/My assistants/Connected filters, visible Connect an agent, real knowledge/instructions/tools/model details, provider logos, creation Purpose and Instructions fields mapped to existing data.
- Connections/Friends: visible category chips, capability review before OAuth, quieter Friends hierarchy preserving requests, sharing and account actions.
- Settings/header: grouped mobile chooser, direct profile editing/reset, flatter company rows, clearer names/privacy/export navigation, memory heading and Close, keyboard navigation and focus return, one continuous header backing for memory/notifications, compact notification empty state.
- Shared: actual shortcut hints, local scoped folder pins, theme shortcut, artifact search, reduced-motion preference respecting the operating system, and keyed directory rearrangement animation.

## Deliberate product boundaries

- The existing composer and48px controls, connection/private toggle, streaming, Stop, attachments and queued drafts remain intact.
- Tasks remain real agent runs under Files; Projects remain generated apps/sites. The prototype's personal to-dos and organizational project collections are not copied over those product models.
- No fabricated collaborators, privacy claims, starter prompts per agent, historical model choices, generated follow-ups or source counts. Knowledge and provider capabilities come from actual saved data. The useful follow-up implemented is Save as document, not scripted advice.
- No fake Friends Message action: the prototype only navigated to sample content and did not implement direct messaging.
- Stars, pins and interface-motion preference are local to the browser. Stars/pins are scoped by user and memory; they are not advertised as server-synced.
- Conversation context covers loaded messages; pagination is disclosed. It is not an exhaustive server-wide conversation index.
- Existing artifact cards/editor remain real components. No invented cover/deck metadata was added to simulate the prototype's sample documents.
- Pulse remains enabled; flash/query overlays were muted temporarily through the local debug API. A reload can reset runtime visual flags.

## Final verification

- Full `bun run typecheck`: passed (`/private/tmp/ditto-parity-final-types.log`).
- Production build after source freeze: passed (`/private/tmp/ditto-parity-final-build.log`). Existing Browserslist age advisory only.
- Scoped root lint:0warnings/errors (`/private/tmp/ditto-parity-root-lint.log`); agents also linted owned files clean.
- `git diff --check`: passed.
- Root targeted suites:9 suites passed in `/private/tmp/ditto-parity-final-root-tests.log`; its2 stale file-tree assertions were then updated to check owner provenance on the actual file row, and both Files suites passed51tests in `/private/tmp/ditto-parity-final-file-tests.log`. The removed tree-expansion implementation test no longer applies to the flat library.
- Shell/desktop ownership:107tests passed (`/private/tmp/ditto-shell-final-tests.log`), including context-route visibility and mobile trigger-focus regressions, editor identity, drafts, gestures and resizing.
- Agents/connections/Friends/search:100tests passed (`/private/tmp/ditto-agent-parity-tests.log`).
- Settings/header:146tests plus16sidebar navigation tests passed; final mobile chooser12tests also passed.
- Context extraction/viewer/pane:25tests passed (`/private/tmp/ditto-context-review-tests2.log`).
- Scroll/interaction matrix:37 executed checks passed across390/768/1600px, plus2 expected desktop-only skips. The first run had3 HMR/setup interruptions; all3 passed isolated reruns after source freeze. Logs: `/private/tmp/ditto-parity-final-scroll.log` and `/private/tmp/ditto-parity-rerun-{mobile,tablet,desktop}.log`.
- Matrix includes refetch/reset while reading, stream completion and invalidation, older-message pagination, return navigation, Stop/queued draft, thread switching, image layout changes, connector focus and48px geometry, desktop resizing, Files filtering and shell identity.
- Browser checks: actual blue-theme Files mobile layout,1280px desktop folder shelf/columns/arrows,390/1440px Settings and header keyboard/focus, real simulator agent configuration and connection review, file stars persistence, split editor with unsaved content across resizing. Temporary QA tabs closed and viewport overrides reset.

The real authenticated app and persisted content loaded on localhost:3000. This UI pass did not send a real message, authorize a new connection, change company access, or establish successful upstream model generation.

## Compact Files header refinement

User review removed the redundant content-level Folders heading and description. Browse your library now shares one compact44px action row with Add files on mobile (New file/Upload on desktop) and the carousel arrows. The shell retains the page title. All actions and carousel behavior remain connected. Verified in the live412px page; typecheck and lint passed, ownership17tests passed, and Files filter/shell checks passed at390/768/1600px.

## Mobile Settings repair — September 21

The authenticated Usage screen at 412px reproduced internal overflow: a 344px panel contained 475px-wide content, so the right side of forms and controls was clipped. Simulator checks also reproduced section scroll carryover and expanded Companies controls leaving the viewport.

- Shared Settings grids now constrain intrinsic widths and allow form actions to wrap. Mobile uses the existing shell title instead of a duplicate Settings heading; Usage no longer adds a second horizontal gutter.
- Section navigation now sets the actual scroll position as well as the guard memory. First visits begin at 0; revisits restore that section's position. Verified Notifications 597 → Import 0 → Notifications 597.
- Usage provider editors respond to their container. Long provider names, credit controls and billing actions fit. Receipts and organization usage retain their data in stacked mobile rows.
- Companies detail/invite/domain rows shrink and wrap; Profile and Friends controls remain reachable.
- Feedback filters remain on one row; Dev addresses wrap; Code Mode explanations use full width; App development creation controls stack.
- Notification switches keep 44px-or-larger targets beside their labels. Removed the duplicate Tailwind translate offset that pushed checked thumbs outside their tracks.

Validation: mobile widths 320/390/412, tablet 768 and desktop 1440; 126 focused unit tests; final typecheck, targeted lint and production build passed. Simulator switch changes were restored. Real account, billing, keys and permission settings were not mutated. These are browser viewport checks, not physical-device acceptance.

Browser regression: 5 checks passed across mobile/tablet/desktop, with 1 expected desktop skip for the mobile picker. The shared shell stayed mounted; chat reading position survived Settings return. Appearance450 → Keyboard0 → Appearance450 passed at both mobile and tablet widths. Log: `/private/tmp/ditto-mobile-settings-scroll.log`.
