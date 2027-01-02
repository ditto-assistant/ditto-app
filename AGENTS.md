# Ditto App - Development Guide

Deep reference docs (load only when working on those areas):

- [PR previews, backend pinning, test accounts & hosted QA](docs/pr-previews.md)
- [Solid 2 & Solid Query v6 contracts, `useDittoQuery` & decision tree](docs/solid-query.md)
- [Versioning, semantic-release, Android & iOS version derivation](docs/versioning-and-releases.md)
- [UI stability contracts](docs/ui-stability-ci.md) · [Release notes & backfill](docs/release-notes.md)

## CI & Validation Baseline (DITTO-843)

Heavy PR CI (unit tests, simulators, native mobile, knip, faircopy) remains paused (`.yml.disabled`); `.github/workflows/ci-fast.yml` runs `oxfmt --check`, `oxlint`, `tsgo` and the startup size limit on PRs. `bun run build && bun run check:startup-js` measures the JavaScript the app downloads before it can show itself; load anything the first screen does not need with `lazy()` or `import()`. Run affected unit/contract tests on an Omni Aura Boat sandbox and record scope/results in the PR.

To measure every screen, run `bun run perf:screens` (options are at the top of `scripts/tests/screen-perf-sweep.mjs`).

To measure Sovereign Memory on the device, run `bun run perf:sovereign` (options are at the top of `scripts/tests/sovereign-perf/run.mjs`).

For navigation, feed, composer or shell work, compare `bun run perf:navigation` before and after on the same machine. Install Chromium once with `bunx playwright install chromium --only-shell`. The command builds the simulator and checks 25 switches offline with a seeded cache. To repeat against that build, run `node scripts/tests/navigation-budget.mjs`. Compare visible text presentation, DOM readiness, request counts and simulated response bytes. Investigate actions at or above 100 ms and report outliers separately. Shared CI uses wider failure ceilings. See Daily navigation performance in Actions for the scheduled run and manual dispatch. For packaged startup and @ search, run `bun run perf:desktop`. It reports shell and option DOM readiness, visible mention label presentation, script count and file searches over three fresh browser contexts. The simulator cannot verify installed Mac presentation.

The core `main` validation baseline is maintained **green** (treat failures on your branch as real regressions):

- `bun run typecheck` (`tsgo -p . && tsgo -p apps/auth`, covers `src/` and `scripts/`)
- `bun run lint` / `bun run lint:fix` (`oxlint -c .oxlintrc.json`)
- `bun run format:check` / `bun run format` (`oxfmt`)
- `bun run test` (Vitest; never run against a symlinked `node_modules`)
- `bun run test:lint-rules` and `bun run capabilities:check`
- `bun test ./scripts/ci ./scripts/tests/ui-stability-mutation-utils.test.ts ./scripts/tests/backroomPreviewOAuth.test.ts ./scripts/tests/sessionCookieScope.test.ts ./scripts/tests/shareBridgeDiagnosis.test.ts`
- Build: `bun run build` (assume the user's dev server is already running)

Pre-existing violations remain in paused audits (`check:notification-surfaces`, `check:feed-scroll-writers`, `check:simulator-coverage`).

## Graphs & Companies — GLOSSARY

- **graph:** backend `apps` row `kind='graph'` (`kind='app'` is an app). FE types: `AppResponse` (`appID`, `name`, `kind`, `parentAppID`) and `CompanyGraph` (`appID`, `kgID`, `role`, `isMain`).
- **kg_id:** `app_<appID>_<ownerUid>` (`""`/`main` = user's main memory). Pass `useActiveGraphKgID()` as v5 `?graph=`, not the alias.
- **company:** owns graphs via `resource_acl`; members inherit role (**Viewer** read + read-only keys, **Editor** read/write, **Admin/Owner** manage). `kind` is `'company'` vs `'personal'`.
- **graph key:** CI/agent MCP key scoped to one graph.
- **FE index:** API (`src/api/companies.ts`, `src/api/appStore.ts`, `src/api/accessibleKnowledgeGraphs.ts`, `src/api/knowledgeGraphs.ts`), Hooks (`src/hooks/useCompanies.ts`, `src/hooks/useAppStore.ts`, `src/hooks/useAccessibleKnowledgeGraphs.ts`, `src/hooks/useActiveGraph.ts`), UI (`KnowledgeGraphsTabContent.tsx`, `GraphKeyThreadEditor.tsx`, `CompanyInviteAccept.tsx`; org admin & developer consoles live in `ditto-assistant/console`).

## PR Previews & Releases (summary)

- **Default PR preview:** uses prod API (no minted accounts). Add `[backend:main]` or `[backend:<branch>]` to the PR title for an isolated backend with a synthetic-only database, 72-hour expiry, and minted test accounts. Use `[backend:preview/pr-N]` to share an existing PR backend. Old `qa`/`staging-N` markers are retired. **Public PR hygiene:** do not post temporary preview URLs (including `.web.app` channels), test account email addresses, or test credentials in public PR descriptions, comments, or logs. See [docs/pr-previews.md](docs/pr-previews.md).
- **Inference host:** API-key inference targets `https://router.heyditto.ai` (from `GET /api/v5/inference/endpoints` `baseUrl`, fallback `INFERENCE_BASE_URL_FALLBACK`).
- **Merging:** merge through the Ditto merge queue: `heyditto merge <number>`, `@ditto merge` in a comment, or the MCP tool `update_merge_queue`. It waits for the approval and the checks, merges, and follows the web deploy. It comments when it needs you, so stop watching the PR. A failed web deploy stops other merges; add the fix with `@ditto merge fixes-base`. Settings: `.ditto/merge-queue.toml`.
- **Releases:** conventional PR titles (`<type>(<scope>)?: <subject> [DITTO-123]`) drive `semantic-release` on `main`. Android & iOS versions are derived automatically — never hand-edit literal `versionCode`/`versionName`. See [docs/versioning-and-releases.md](docs/versioning-and-releases.md).

## Project Structure & Key Files

- `src/api/` (Zod-validated clients), `src/components/` (`ui/` shadcn primitives, `ChatFeed.tsx`, `ComposeModal.tsx`, `SendMessage.jsx`, `ui/modals/Modal.tsx`), `src/control/` (`agent.js`, `templates/`), `src/hooks/` (Solid Query hooks, `useModal.tsx`, `useConversationHistory.tsx`), `src/screens/`, `src/styles/variables.css`, `src/types/`, `src/utils/`.

## Adding a Settings tab (6 required places)

Miss any one and the tab falls through to `general` or fails `capabilities:check`:

1. `src/hooks/useHomeScreen.ts` — add id to `SettingsSurfaceTab` union **and** `normalizeSettingsSurfaceTab`.
2. `src/components/modals/Settings/settingsNav.tsx` — add nav item.
3. `src/components/modals/Settings/settingsPages.ts` — add the page with `lazy()` and list it in `pages`. Never import a page statically in `Settings.tsx`: every other page would pay for it.
4. `src/components/modals/Settings/Settings.tsx` — add to `tabContent()` `switch` **and** render `<Switch>` `<Match when={settingsSurfaceTab() === "<id>"}>`.
5. If gated, filter out of `<For>` nav list AND guard tab content against deep links.
6. `src/capabilities/prose.ts` — add `AuthoredSettingsTab`, run `bun run capabilities:build`, and sync to backend `pkg/capabilities/manifest.json`.

## Solid 2 & Solid Query v6 Contracts (summary)

Full contracts & `useDittoQuery` reference: [docs/solid-query.md](docs/solid-query.md) and [`.agents/skills/solidjs-patterns/rules/ditto.md`](.agents/skills/solidjs-patterns/rules/ditto.md).

- **New hooks:** prefer `useDittoQuery` (`@/lib/useDittoQuery`) for Ditto API GETs with Zod schemas; `useInfiniteQuery` for pagination; `useMutation` / `optimisticMutate` (`@/lib/optimisticMutate`) for writes.
- **Optional vs required data:** use `queryData(query)` (`@/lib/queryData`) when missing data is normal; raw `.data` reads suspend unless inside local `Loading`/`Errored` boundaries (`untrack` does not opt out). `fallback` masks `isError` — omit on content surfaces needing error UI.
- **Boundary ownership & stability:** keep focused chrome, composer, and scroll containers outside unrelated `Loading` regions so `#main-content` never remounts (`devMainContentGuard.ts`). Run `bun run test:simulator-stability:ci` for shell/focus changes and `bun run test:simulator-scroll:ci` for ChatFeed-adjacent changes (add simulator mocks for new queries).
- **Never store live query/projection proxies in signals, drafts, selections, or pagination cursors:** always detach with `snapshot()` or `deep()`/`deepData()` directly on the proxy (not `{ ...proxy }`). Feeding a live proxy back into reactive query options causes an infinite freeze/OOM (`PR #4475`). Test pagination/retained-data helpers against a real `QueryClientProvider` + `useQuery`, not mocked hooks.
- **Cache listeners:** version signals bumped inside query/mutation cache subscriptions need `{ ownedWrite: true }` and must never throw (read reactive keys via `untrackedSettled`). Keep query results lazy (no destructuring), use `For keyed={row => row.id}`, and keep distinct boolean states separate.

## Code Style, User-Facing Errors & ChatFeed

- **Style:** 2 spaces, double quotes, strict TS, Tailwind v4 (`bg-linear-to-r`, `w-full` in flex-col, `<Button variant="ghost" class="w-full p-0 h-auto">` for clickable wrappers), `lucide-solid` icons, `cn()` for conditional classes, semantic accessible HTML (keyboard nav, ARIA, `focus-visible:`, >=44x44px touch targets). Use `toast` from `@/lib/toast` (never Sonner) and shared `Dialog`/`useConfirmationDialog`.
- **User-facing errors (`src/lib/errors`):** always go through `toUserFacingError(error, t, { operation })` / `notifyError(...)`. **Never render raw `error.message`/backend text/stacks**; choose copy from backend machine fields (`code`, `action`, `retryable`, status), map actions in `ErrorActionHost`, offer **Send feedback** (`requestErrorFeedback` + `DittoHTTPError.referenceId`) when unfixable, and wrap new strings in `t(msg(...))`.
- **ChatFeed scroll surface:** `ChatFeed.tsx`, `ChatScroller.tsx`, `scrollController.ts` (sole scroll writer, `column-reverse`: `scrollTop` 0 at latest, negative above — read via `readChatScroll`), `useConversationHistory.tsx`, `chatTimeline.ts`, `messageRenderKeys.ts` (call `rememberMessageRenderKey(newId, oldId)` before renaming a turn id), and `simulator-scroll-harness.ts` form one regression surface.

## Oracle tests (summary)

- Some modules are tested with `@tanstack/oracles`: laws with an authority and limits, checked against an independent model (`src/**/*.oracle.test.ts`). Before you create or change an oracle, or change production code an oracle owns, read [docs/oracles.md](docs/oracles.md) and the `oracles-*` skills (pointers in `.agents/skills/`; the skills ship in `node_modules/@tanstack/oracles/skills/`).
- Laws belong to the maintainers: propose, never adopt or change one without approval. A bug becomes a failing law first, then the fix. Never weaken or skip an oracle.
- Run `bun run gaps:oracles` (gap check over every owned module) and `bun run test:oracles` on Boat and put the counts in the PR; CI's fast gate runs no tests (DITTO-843).

## Jira & Agent Rules

- Jira (`https://omniaura-team.atlassian.net`, cloudId `492f4031-0349-4bcf-a05b-d0913759db8e`, project `DITTO`): end every PR title with `[DITTO-<key>]` (never invent keys; related PRs share one key). Keep status honest (`In Progress` → `In Review` → `Verify` → `Done` only with prod evidence).
- **Native mobile billing:** Capacitor builds must keep the external browser handoff for subscription management and must not surface in-app Stripe checkout or portal UI.
