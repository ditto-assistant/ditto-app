# Memory selector loading — September 14, 2026

The real app opened an empty Main memory drawer that stayed blank. There were two separate UI problems: `useWorkspaceDirectory` waited for the companies query even though its data was unused, and `V2WorkspaceStrip` hid pending controls and had no error/empty feedback. The graph endpoint already supplies the company names and hierarchy needed by this selector.

## Changes

- Remove the unused companies dependency. Graph loading and errors now come only from the authoritative accessible-graphs query. Preserve its access refresh policy and pending-read guards; do not invent graph rows on failure.
- Keep the trigger and drawer mounted while loading. Show loading, error with Retry, and successful-empty states inside both selector presentations. Keep existing rows during failed background requests.
- Reconcile groups by group key and memories by alias, so successful refreshes update labels and permissions without replacing focused rows. Retry returns focus to the stable trigger before its button is removed.

## Verification

- Eight regressions were observed failing before their respective repairs: two directory dependency cases, four loading/error/empty UI cases, and two focus/identity cases.
- All 46 focused tests pass across the directory, accessible-graph, active-graph, and selector suites. The broader shell/Memories component checks also pass.
- A controlled 2.5-second companies delay previously hid ready graph rows for 2.52 seconds. After the repair, those rows remain available throughout the independent delay.
- Browser coverage exercises cold graph loading, independent company loading, error and Retry recovery, empty responses, repeated opening, and failed/successful background refreshes. It checks trigger and `#main-content` identity and focused-row retention.
- Existing drawer geometry, graph/filter navigation, and streaming return checks pass across mobile, tablet, and desktop. The drawer-specific checks were rerun after the row-identity repair.
- Production build, typecheck, touched-file lint, formatting, and diff whitespace checks pass.

The before/after regressions are retained in `useWorkspaceDirectory.test.ts` and `V2WorkspaceStrip.test.tsx`. Run those suites with `bun run test`, and run `bun run test:simulator-scroll` for drawer and shell integration checks. Timing logs and screenshots were local audit artifacts and are not bundled in this PR.

The real session at `http://localhost:3000` still reports a memory-loading error after Retry. The UI now exposes that failure instead of showing an empty drawer. Successful data recovery and timing were verified with controlled simulator responses; the live request failure itself is not resolved by this frontend change.
