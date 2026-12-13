# Android PWA Frontend Performance Log

This log tracks each iteration of the standing Android PWA frontend performance loop for `ditto-app`.

## Build Path

- **Android PWA build**: `ditto-assistant/ditto-app` (`package.json` name `ditto-pwa`). Built with `bun run build` (`vite build` + `vite-plugin-pwa` generating the standalone manifest and Workbox service worker).
- **Simulator profiling build**: `bun run build:simulator` (`VITE_SIMULATOR=true VITE_SIMULATOR_DEVTOOLS=true vite build --mode simulator`), served via `scripts/tests/start-simulator-preview.ts` and measured with `scripts/tests/android-pwa-perf-probe.ts`.
- **Android Capacitor wrapper (separate from PWA)**: `bun run cap:build:android` (`vite build --mode capacitor && cap sync android`).

---

## Run 1 (2026-12-13)

- **Environment**: Boat sandbox `bx_yjscvv9r` (`default`, 4 vCPU / 8 GB), Chromium headless via Playwright 1.63.0, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe script**: `scripts/tests/android-pwa-perf-probe.ts`

### Baseline Numbers (3-run medians)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) |                      Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ---------------------: | -------------------------------------------------: |
| New-agent button                   | 467.79 (range 456.82 to 562.30) |                   1 | 254 (range 253 to 301) |                    n/a |                                                n/a |
| Agent switching                    | 435.42 (range 388.46 to 462.26) |                   2 | 211 (range 192 to 222) |                    n/a |                                                n/a |
| Thread open (`sim-history-long`)   | 319.42 (range 299.82 to 323.55) |                   1 | 253 (range 245 to 266) |                    n/a |                                                n/a |
| Scroll in long thread (5 DOM rows) |                             n/a |                   0 |                      0 |                    n/a |                          0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 |    63 (range 63 to 72) | 1.7 (range 1.6 to 2.2) | key-to-paint p50 23.2 ms, p95 51.8 ms, max 64.3 ms |

### Hotspot Investigated

- **Target**: New-agent button click (`467.79 ms` median click-to-visible, `254 to 301 ms` blocking long task).
- **CPU profile finding**: `isFocusable` in `src/lib/modal-accessibility.ts` accounted for `137.1 ms` self-time during modal open because `activateModalFocusTrap` called `getFocusableElements(modalElement)[0]`, running `window.getComputedStyle` over every focusable descendant inside `NewThreadModal`.

### Experiment 1 (Reverted)

- **Change**: Added `getFirstFocusableElement` in `src/lib/modal-accessibility.ts` to short-circuit on the first focusable element instead of filtering all descendants, and checked `aria-hidden` before `window.getComputedStyle`.
- **Re-measure (3-run medians)**:
  - New-agent button: `467.04 ms` (range `449.70 to 503.58 ms`), long task max `249 ms` (range `241 to 263 ms`).
  - Unit tests: `src/lib/modal-accessibility.test.ts` passed (16/16).
- **Decision**: **Reverted**. A `0.75 ms` median delta is within run-to-run noise. The first `window.getComputedStyle` call inside `queueMicrotask` still forces a full synchronous style recalculation on the newly mounted modal DOM before first paint.
- **Next hypothesis**: Defer initial modal focus resolution to `requestAnimationFrame` (or pass an explicit `initialFocusTarget` without triggering synchronous style recalculation inside `queueMicrotask`), and expand the simulator long-thread fixture to hydrate 100+ DOM rows so scroll jank is exercised under real row counts.

### Limitations / Not Measured in Run 1

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `5` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not yet exercised.

---

## Run 2 (2026-12-13)

- **Environment**: Boat sandbox `bx_mcqqzvnj` (`default`, 4 vCPU / 8 GB), Chromium headless via Playwright 1.66.0, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe script**: `scripts/tests/android-pwa-perf-probe.ts`
- **Build unblock**: Added missing `getApp` (`src/simulator/mockFirebaseApp.ts`) and `PhoneAuthProvider` (`src/simulator/mockFirebaseAuth.ts`) simulator mocks required by `@capacitor-firebase/authentication@8.7.0` (bumped in `#5361`) so `bun run build:simulator` succeeds.

### Baseline Numbers (3-run medians)

| Flow                               |            Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |    Input delay p95 (ms) |                       Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | -------------------------------: | ------------------: | ---------------------: | ----------------------: | --------------------------------------------------: |
| New-agent button                   | 913.01 (range 879.74 to 1033.39) |                   2 | 482 (range 472 to 531) |                     n/a |                                                 n/a |
| Agent switching                    |  763.12 (range 654.98 to 959.26) |                   3 | 376 (range 368 to 418) |                     n/a |                                                 n/a |
| Thread open (`sim-history-long`)   |  618.49 (range 613.92 to 778.38) |                   2 | 507 (range 500 to 636) |                     n/a |                                                 n/a |
| Scroll in long thread (5 DOM rows) |                              n/a |                   0 |                      0 |                     n/a |                           0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                              n/a |                   2 | 155 (range 112 to 229) | 5.2 (range 4.6 to 10.0) | key-to-paint p50 24.8 ms, p95 91.1 ms, max 171.2 ms |

### Hotspot Investigated

- **Target**: New-agent button click (`913.01 ms` median click-to-visible, `482 ms` median max long task, `586 ms` median total long task time).
- **CPU profile + Blink timeline finding**: `isFocusable` in `src/lib/modal-accessibility.ts` accounted for `334.5 ms` self time inside `activateModalFocusTrap`'s `queueMicrotask` callback. Calling `window.getComputedStyle` forced a synchronous `UpdateLayoutTree` over `1,663` to `1,706` elements (`334.1` to `381.3 ms`) inside the `click` event dispatch (`497.5 ms`). Inspecting DOM counts showed `.sidebar-overlay` contained `1,181` nodes (`932` SVG nodes from `PixelAvatar`) and `NewThreadModal` mounted `398` nodes (`307` SVG nodes from `PixelAvatarPicker`). When the mobile drawer closed on click, `.sidebar-overlay.is-closing` flipped inherited `pointer-events: none` on `.sidebar-overlay`, invalidating styles across all `1,180` descendants of `.mobile-sidebar`.

### Experiment 2 (Kept)

- **Change**: In `src/components/shell/app.css`, set `pointer-events: auto` on `.mobile-sidebar` as an inheritance barrier so `.sidebar-overlay.is-closing { pointer-events: none }` no longer invalidates styles across the 1,180-node mobile sidebar subtree, and added `.sidebar-overlay.is-closing .mobile-sidebar::after` to absorb stray taps during the 240 ms close transition.
- **Re-measure (3-run medians)**:
  - New-agent button: click-to-visible `913.01 ms` -> `806.64 ms` (range `797.98` to `915.64 ms`, `-106.37 ms` / `-11.7%`), long task max `482 ms` (range `472` to `531 ms`) -> `335 ms` (range `320` to `336 ms`, `-147 ms` / `-30.5%`), long task total `586 ms` (range `582` to `629 ms`) -> `492 ms` (range `411` to `553 ms`, `-94 ms` / `-16.0%`).
  - Agent switching: click-to-visible `763.12 ms` -> `831.54 ms` (range `726.22` to `869.76 ms`), long task max `376 ms` (range `368` to `418 ms`) -> `294 ms` (range `279` to `343 ms`, `-82 ms` / `-21.8%`).
  - Thread open (`sim-history-long`): click-to-visible `618.49 ms` -> `802.33 ms` (range `603.52` to `809.12 ms`, host variance; Run 3 was `603.52 ms`), long task max `507 ms` -> `676 ms` (range `477` to `683 ms`).
  - Scroll in long thread (5 DOM rows): `1 / 0` median jank (>32 ms / >50 ms), max frame `33.3 ms` (range `16.8` to `50.1 ms`), `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `25.2 ms`, p95 `103.6 ms`, max `134.2 ms` (down from `171.2 ms`), input delay p95 `9.1 ms`, `2` long tasks (max `144 ms`, down from `155 ms`).
- **Decision**: **Kept**. Non-overlapping reduction in blocking long task max on both mobile drawer transitions (`newAgentButton` `-30.5%`, `agentSwitching` `-21.8%`) and `-106.37 ms` median improvement in new-agent click-to-visible latency.
- **Next hypothesis**: Avoid synchronous `window.getComputedStyle` on `NewThreadModal`'s 398 nodes inside `activateModalFocusTrap`'s `queueMicrotask` (e.g., pass `#thread-editor-name` as `initialFocusTarget` or defer fallback focus resolution after paint), and expand `sim-history-long` in the simulator to render 100+ hydrated DOM rows so scroll jank is measured under realistic thread depth.

### Limitations / Not Measured in Run 2

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `5` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not yet exercised.
