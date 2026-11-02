# Approved mockup integration — September 21, 2026

## Working copy

- Worktree: `/Users/gothard/.codex/worktrees/ditto-mockup-integration/ditto-app`
- Branch: `codex/mockup-real-app-20260921`
- Base commit: `9653269dd`
- Approved standalone reference: `/private/tmp/ditto-design-studio-20260921`, port 3016.
- Existing unfinished changes were copied from `ditto-v2-chat-workbench-recovered-20260920` before integration: 90 tracked changes and 5 untracked files. Do not treat the entire working-tree diff as this integration or stage it indiscriminately.
- Primary checkout and standalone mockup remain separate and unchanged by this integration.

## Running

Run `just` in this worktree. The real authenticated product is served at http://localhost:3000/ using the staging Vite recipe. The same origin is needed for the existing local authentication session. Port 3001 is a separate simulator for QA, not the product.

## Visible changes

The approved layout now uses the real product: a labeled, resizable sidebar, quiet header, attached memory and notification cards, less decorative chat presentation, grouped settings navigation, Files category rail and mobile carousel, agent list/detail layout, and connected-app tabs. Existing composer behavior and real data/actions are retained.

A subsequent cleanup removes the legacy animated mobile-menu tiles, duplicate headings and account shortcuts, oversized profile layout, overlapping folder-caption plaques, and displaced recent-chat action buttons. Live-mode avatars are not used as the home logo or assistant metadata logo.

The neutral palette applies to Carbon; an existing selected Tide or accessibility theme is preserved. Pulse remains enabled. Its visual flash and query overlays were temporarily muted through its local debug API, without a source-code disable.

## Validation after the final product changes

- `bun run typecheck`: passed.
- `bun run build`: passed; `/private/tmp/ditto-studio-build-final.log`.
- Focused unit tests: 11 files, 188 tests passed; `/private/tmp/ditto-studio-unit-final.log`.
- Final simulator matrix: 34 executed checks passed, 2 desktop-only resize checks skipped at mobile/tablet widths, 0 failures; `/private/tmp/ditto-studio-scroll-final.log`.
- Matrix covers initial positioning, refetch/reset while reading, streaming completion and invalidation, older-message pagination, returning to a conversation, Stop/queued draft retention, thread switching, image layout changes, connector input focus, and desktop sidebar resizing.
- Browser checks covered 390, 1280 and 1440 pixel widths, mobile drawer, Files carousel, Agents, full Models catalog, Connections, Account, and memory/notification cards including Escape focus return.
- The real localhost:3000 account and stored conversation loaded. No real messages were sent. Some live API fetch errors were observed, so successful new provider generation is not claimed.

No merge or PR was created for this integration.

## Subsequent parity implementation

The remaining mockup interaction work and final Files layout correction are recorded in [mockup-parity-implementation-20260921.md](mockup-parity-implementation-20260921.md), including current validation and product boundaries. The earlier checks above describe the prior integration pass.
