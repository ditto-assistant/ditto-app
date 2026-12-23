---
name: simulator
description: Use when testing or extending the Ditto app simulator, especially when auth, backend services, Firebase config, or local worktree env files block frontend QA. Covers copying local env files safely, running `bun run simulator`, adding missing simulator mock API endpoints, using browser-visible checks for local UI work, and validating simulator builds in ditto-app.
---

# Simulator

## Workflow

Use this repo-owned skill for Ditto frontend tasks where simulator mode can replace auth or backend services. In this repository, prefer this `.agents/skills/simulator` copy over any global or personal `simulator` skill.

1. Start from the current checkout root, usually `ditto-app`.
2. Before running anything, inspect existing scripts and simulator files instead of guessing:
   - `package.json` owns the `simulator`, `build:simulator`, and `build:simulator-lib` commands.
   - `vite.config.simulator.ts` owns simulator aliases for Firebase, auth, fetch, PWA registration, and the simulator entrypoint.
   - `simulator/` contains the local simulator backend routes and scenario tooling.
   - `src/simulator/` contains frontend-side mocks, state, fixtures, controls, and test helpers.
3. If testing the real app on port 3000, copy private env files from the main checkout without printing values:
   - Check source/destination names with `find <repo> -maxdepth 1 -name '.env*' -type f -print`.
   - Copy only private local files that are missing, commonly `.env.local`, `.env.firebase`, and `.env.development.local`.
   - Never commit copied env files.
4. Prefer the real app when the issue depends on Firebase auth, real backend state, or production API behavior:
   - `bun run start --host 127.0.0.1 --port 3000`
5. Prefer simulator mode when the issue is frontend-only or auth/backend setup is slowing feedback:
   - `bun run simulator --host 127.0.0.1 --port 3001`
   - Use a different port if a PWA service worker on 3000 intercepts the page into a stale shell.
6. Open the simulator in a browser and perform visible UI checks. The simulator does not require login.
   - Use Browser for localhost-focused checks when the in-app browser is already open.
   - Use the repo `agent-browser` skill at `.agents/skills/agent-browser/SKILL.md` when its CLI workflow is faster or more reliable.

## Demo Videos

For a narrated product video recorded from the simulator, use [`demo-video`](../demo-video/SKILL.md). Load the app with `?demo` to drop the synthetic "Archive assistant" agents from the sidebar.

## Dictation and Desktop

- Composer dictation is gated in the simulator until a script is set with `__dittoSimulator.setDictationScript({ text, words?, audioURL? })` (`src/simulator/simulatorDictation.ts`). The realtime token then points at a scripted ElevenLabs socket, and `audioURL` becomes the microphone.
- Ditto Desktop runs on the simulator: `DITTO_DESKTOP_ENABLE_SMOKE_HOOKS=true DITTO_DESKTOP_URL=http://127.0.0.1:<port>/?demo <electron> dist-electron/main/main.js` after `bunx electron-vite build --config electron.vite.config.ts`, or `launchDesktop` in `packages/video-engine/src/desktop.ts`.

## Extending Mock Coverage

When a simulator page fails with `Failed to fetch`, inspect the requested path before assuming the UI is broken.

- The simulator fetch replacement lives in `src/simulator/mockFetchDittoAPI.ts`.
- The simulator backend route handlers live under `simulator/routes/`; check there when a request is intentionally routed to the simulator backend rather than frontend-side fetch replacement.
- Add minimal deterministic fixtures for the exact endpoint needed by the UI.
- Match the frontend Zod schema for that API response. Use the real API wrapper in `src/api/**` as the contract.
- Keep fixtures small but realistic enough to exercise the visual state under review.
- If the simulator falls through to `fetchWithDittoHeaders`, it will call the configured simulator backend and may fail with `ERR_CONNECTION_REFUSED`; handle frontend-only endpoints in `mockFetchDittoAPI.ts` instead.
- Do not paper over a schema mismatch by loosening frontend validation. Fix the mock shape to match the API contract unless the contract itself changed.

## Failure Injection (error states)

Every mocked endpoint can be forced to fail on demand via endpoint overrides (`src/simulator/simulatorOverrides.ts`); overrides are matched before any route handling, so error and loading states are integration-testable. Do not add bespoke failure flags to individual route handlers.

- Runtime (after boot): `window.__dittoSimulator.setEndpointOverride(matcher, { status, body, method, times, delayMs })`, plus `clearEndpointOverride`/`clearEndpointOverrides`/`listEndpointOverrides`. `times: N` auto-expires after N matches; omit for sticky.
- Cold load (before boot): write the persisted key so the very first request already fails — `localStorage.setItem("ditto-simulator-endpoint-overrides", JSON.stringify([{ matcher, override }]))` from a Playwright `addInitScript`. Overrides hydrate inside the mock fetch layer before the first request resolves. Remember the query client uses `retry: 1`, so a sticky override is needed for a query to settle into its error state.
- Example: the `cold-load-error-retry-recovers` scenario in `scripts/tests/simulator-scroll-harness.ts` fails the conversation feed's cold load, asserts the retryable error state, heals the endpoint, and verifies retry renders messages without remounting `#main-content`.

## Browser Checks

Use Browser, repo `agent-browser`, Chrome, the in-app browser, or another local browser target. Browser and `agent-browser` are both acceptable for simulator testing; prefer Browser when the in-app browser is already open, and use `agent-browser` when its CLI workflow is faster or more reliable for the check. For UI color or layout work, test the visible state rather than relying on code inspection.

- Toggle light/dark mode through the UI when available.
- For quick local theme checks, `localStorage.setItem("ditto-ui-theme", "light")` or `"dark"` followed by reload can validate both themes.
- If Chrome has a stale service worker on a port, use a fresh port or unregister the service worker before trusting the page.
- Capture route, viewport, theme, browser/tool, and whether the check was against real app mode or simulator mode.

## Validation

Run the smallest checks that cover the change:

- `bun run check`
- `bun run typecheck`
- `bun run build:simulator` when simulator files or simulator-visible UI changed
- `bun run build:simulator-lib` when simulator package output, snapshot generation, or embeddable simulator behavior changed
- `bun run test:simulator-scroll` when `ChatFeed`, chat message rendering, conversation query cache behavior, sidebar layout, image attachments, streaming, or scroll helpers changed. Start simulator first with `bun run simulator --host 127.0.0.1 --port 3001`, or use `bun run test:simulator-scroll:ci` to start it automatically.

For browser-verified UI fixes, report exactly which route, mode, viewport/theme, and browser were checked.
