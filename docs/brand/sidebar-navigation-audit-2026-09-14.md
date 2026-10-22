# Sidebar navigation repairs — September 14, 2026

The running V2 sidebar had different Settings headers depending on how Settings was opened. Direct entry omitted Back, inline entry put it before the title, and only the Chats header received the full-viewport width rule. Previously removed footer and spacing details had also returned.

## Repairs

- Both mobile Settings entry paths put Back immediately before X at the right edge. Back returns to the Chats sidebar and restores focus to Settings without closing the drawer or discarding the active conversation.
- Desktop Settings toggles back to Chats, matching the existing upstream V2 navigation fix in `d35294f51`.
- The mobile Settings footer no longer has a trailing arrow or its reserved grid column. The logo has one left inset rather than two nested insets.
- The existing mobile Chats toolbar stays on one row with four 44px controls. The full-width Settings header now uses the same right inset.
- Desktop toolbar gaps are 2px, allowing the full Chats title to fit at the supported 264px sidebar minimum while retaining control sizes.

## Verification

The normal app at `http://localhost:3000` was inspected before and after the changes, including inline Settings, direct Preferences entry, drawer reopening, Back, and the Chats header/footer. The user's Parchment theme and viewport were retained.

A separate simulator session exercised 96 navigation states at viewport widths 320, 390, 453, 768, 1023, and 1600: Settings and Preferences entry/return, close/reopen, Chats/Folders/Social switching, and contact-detail returns. After the minimum-width finding, nine additional checks covered sidebar widths 264/316/560 under Dark, Carbon Light, and Vermilion Dark. The minimum title width increased from 22px to 46px; its text no longer truncates, and the controls remain bounded and nonoverlapping.

- All 45 V2Shell tests pass, including four regressions demonstrated failing before the navigation changes.
- Seventeen applicable browser scenario executions pass across mobile, tablet, and desktop; eight platform-specific executions are skipped. These check Settings returns, adjacent Back/X geometry, menu behavior, the responsive breakpoint, stage reveal, shell identity, focus restoration, and reading position with and without streaming. The minimum-width scenario also verifies the full Chats title, nonoverlapping controls, a working menu, and width restoration through the real sidebar resizer.
- Production build, TypeScript check, changed-file formatting, and `git diff --check` pass. Full lint reports zero errors and two pre-existing import-order warnings in untouched files.

Reproduce the navigation checks with `bun run test:simulator-scroll` against the local simulator. The regression cases live in `V2Shell.test.tsx` and `scripts/tests/simulator-scroll-harness.ts`; screenshots and timing logs were local audit artifacts and are not bundled in this PR.

The normal app's existing backend content-loading failures are outside this navigation repair. Populated-content navigation was verified with simulator fixtures; this does not claim physical-device or backend availability testing.
