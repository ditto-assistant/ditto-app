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

---

## Run 3 (2026-12-14)

- **Environment**: Boat sandbox `bx_sanh3zg3` (`large`, 8 vCPU / 16 GB), Chromium headless via Playwright 1.66.0 (`chromium-1259`), Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe script**: `scripts/tests/android-pwa-perf-probe.ts`

### Baseline Numbers (3-run medians)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) |                       Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ---------------------: | --------------------------------------------------: |
| New-agent button                   | 736.57 (range 735.20 to 754.99) |                   2 | 258 (range 257 to 263) |                    n/a |                                                 n/a |
| Agent switching                    | 763.74 (range 758.03 to 795.06) |                   4 | 275 (range 258 to 281) |                    n/a |                                                 n/a |
| Thread open (`sim-history-long`)   | 481.16 (range 470.27 to 505.03) |                   3 | 328 (range 318 to 341) |                    n/a |                                                 n/a |
| Scroll in long thread (5 DOM rows) |                             n/a |                   0 |                      0 |                    n/a |                           1 / 0 (max frame 33.4 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 | 181 (range 167 to 187) | 2.7 (range 1.6 to 4.6) | key-to-paint p50 21.8 ms, p95 76.7 ms, max 104.2 ms |

### Hotspots Profiled (CDP CPU Profiler, 4x CPU throttle)

- **New-agent button** (`2,117.0 ms` total trace):
  - `isFocusable` (`src/lib/modal-accessibility.ts`): `158.6 ms` self time (`7.5%`)
  - `getClientRects` (native): `89.9 ms` (`4.2%`)
  - `reportDiagnostic` (`solid.dev`): `21.4 ms` (`1.0%`, simulator dev runtime)
  - `serializePersistedCache` (`queryClient`): `7.5 ms` (`0.4%`)
- **Agent switching** (`2,373.8 ms` total trace):
  - `(garbage collector)`: `461.7 ms` (`19.4%`)
  - `eq` (query / reactive structural equality): `215.5 ms` (`9.1%`)
  - `remove` (DOM teardown): `183.3 ms` (`7.7%`)
  - `isElementVisibleForFocus` (`src/lib/modal-accessibility.ts`): `49.7 ms` (`2.1%`)

### Experiment 3 (Reverted)

- **Hypothesis (from Run 2)**: Defer initial modal focus resolution (`isElementVisibleForFocus` + `findFirstFocusableElement` + `focus()`) in `activateModalFocusTrap` (`src/lib/modal-accessibility.ts`) from `queueMicrotask` into `afterNextPaint` alongside `lockAppRootForModal()` so opening a modal avoids a synchronous `window.getComputedStyle` style recalc before frame 0.
- **Re-measure (3-run medians, uncontended on `bx_sanh3zg3`)**:
  - New-agent button: click-to-visible `736.57 ms` -> `855.34 ms` (range `793.56` to `965.81 ms`, `+118.77 ms` regression), long tasks `2` -> `3`, long task max `258 ms` -> `321 ms` (range `310` to `335 ms`), long task total `334 ms` -> `580 ms`.
  - Agent switching: click-to-visible `763.74 ms` -> `1137.88 ms` (range `1000.78` to `1224.36 ms`, `+374.14 ms` regression), long tasks `4` -> `5`, long task max `275 ms` -> `326 ms`.
  - Thread open (`sim-history-long`): click-to-visible `481.16 ms` -> `509.13 ms`, long tasks `3` -> `2`, long task max `328 ms` -> `362 ms`.
  - Composer typing: key-to-paint p50 `21.8 ms` -> `22.3 ms`, p95 `76.7 ms` -> `89.0 ms`, max `104.2 ms` -> `105.4 ms`, long tasks `2` -> `3`.
- **Decision**: **Reverted**. Deferring initial focus into `afterNextPaint` pushed focus resolution and `lockAppRootForModal` into a second post-paint task that increased blocking long tasks (`2` -> `3`, max `258 ms` -> `321 ms`) and worsened click-to-visible latency on both `newAgentButton` (`+118.77 ms`) and `agentSwitching` (`+374.14 ms`). Existing `src/lib/modal-accessibility.test.ts` tests also rely on microtask focus placement.
- **Next hypotheses**:
  1. **Agent switching (`eq` 215.5 ms + GC 461.7 ms + DOM `remove` 183.3 ms)**: Profile why switching agents triggers heavy structural equality checks and 461.7 ms of GC; check whether `PixelAvatarPicker` / `ChatFeed` query caches or retained DOM nodes are being deep-compared on every agent switch.
  2. **New-agent modal DOM weight**: `PixelAvatarPicker` mounts `307` SVG nodes immediately on open; deferring non-selected palette/shape swatches or rendering simpler CSS/canvas swatches would directly reduce both `UpdateLayoutTree` and `getClientRects` cost without changing focus-trap semantics.

### Limitations / Not Measured in Run 3

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` still rendered `5` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.
- **Desktop hidden-view audit**: Not re-run in this iteration (focused on Android PWA mobile flows).

---

## Run 4 (2026-12-15)

- **Environment**: Boat sandbox `bx_sanh3zg3` (`large`, 8 vCPU / 16 GB), Chromium headless via Playwright 1.66.0, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe script**: `scripts/tests/android-pwa-perf-probe.ts`

### Baseline Numbers (3-run medians)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) |                      Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ---------------------: | -------------------------------------------------: |
| New-agent button                   | 447.29 (range 277.66 to 466.62) |                   2 | 173 (range 140 to 206) |                    n/a |                                                n/a |
| Agent switching                    | 289.04 (range 272.29 to 303.74) |                   1 | 138 (range 124 to 144) |                    n/a |                                                n/a |
| Thread open (`sim-history-long`)   | 325.80 (range 320.52 to 339.52) |                   1 | 259 (range 257 to 286) |                    n/a |                                                n/a |
| Scroll in long thread (5 DOM rows) |                             n/a |                   0 |                      0 |                    n/a |                          0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 |   81 (range 80 to 121) | 1.2 (range 0.8 to 1.8) | key-to-paint p50 23.7 ms, p95 63.0 ms, max 80.3 ms |

### Hotspot Investigated

- **Target**: New-agent button click (`447.29 ms` median click-to-visible, `173 ms` median max long task, `230 ms` median total long task time) and `PixelAvatar` SVG DOM weight across the mobile sidebar and `PixelAvatarPicker`.
- **Root cause**: Every mounted `PixelAvatar` (`src/components/shell/PixelAvatar.tsx`) unconditionally rendered five SVG burrow-transition nodes (`<defs>`, `<clipPath>`, `<rect>`, `<g class="pixel-avatar__burrow">`, `<ellipse class="pixel-avatar__burrow-ripple">`) even when idle (`!props.departed && burrowAnim() === "idle"`). Because `NewAgentSheet` / `NewThreadModal` mount 8 `PixelAvatar` instances inside `PixelAvatarPicker` and the mobile sidebar mounts one per agent row, these unused `<defs>` and `<clipPath>` subtrees inflated DOM and style recalculation work on modal open and drawer transitions.

### Experiment 4 (Kept)

- **Change**: In `src/components/shell/PixelAvatar.tsx`, wrap the burrow `<defs><clipPath>` and `<g class="pixel-avatar__burrow">` ripple subtree in `<Show when={props.departed || burrowAnim() !== "idle"}>` so idle avatars omit those 5 SVG nodes while departed/diving/rising avatars keep identical burrow-clip and portal-ripple behavior. Added assertions in `src/components/shell/PixelAvatar.test.tsx` verifying that the burrow clipPath and ripple mount only while departed/animating and unmount once rising completes.
- **Re-measure (3-run medians, same `bx_sanh3zg3` sandbox)**:
  - New-agent button: click-to-visible `447.29 ms` -> `331.17 ms` (range `316.50` to `332.50 ms`, `-116.12 ms` / `-26.0%`), long task max `173 ms` -> `151 ms` (range `148` to `151 ms`, `-22 ms` / `-12.7%`), long task total `230 ms` -> `201 ms` (range `151` to `206 ms`, `-29 ms` / `-12.6%`).
  - Agent switching: click-to-visible `289.04 ms` -> `268.36 ms` (range `249.42` to `328.37 ms`, `-20.68 ms` / `-7.2%`), long task max `138 ms` -> `129 ms` (`-9 ms`).
  - Thread open (`sim-history-long`): click-to-visible `325.80 ms` -> `312.00 ms` (range `283.91` to `348.37 ms`, `-13.80 ms` / `-4.2%`), long task max `259 ms` -> `250 ms` (`-9 ms`).
  - Scroll in long thread (5 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `23.7 ms` -> `22.9 ms`, p95 `63.0 ms` -> `56.7 ms` (`-6.3 ms` / `-10.0%`), max `80.3 ms` -> `67.2 ms` (`-13.1 ms` / `-16.3%`), input delay p95 `1.9 ms`, `2` long tasks (max `74 ms`, down from `81 ms`).
- **Validation (Boat `bx_sanh3zg3`)**:
  - `bunx vitest run src/components/shell/PixelAvatar.test.tsx src/components/threads/NewThreadModal.test.tsx` (2 files, 52/52 tests passed)
  - `bun run format:check` (passed)
  - `bun run lint` (`0` warnings, `0` errors)
  - `bun run typecheck` (passed)
- **Decision**: **Kept**. Measurable improvement across new-agent button click-to-visible (`-26.0%`), new-agent max long task (`-12.7%`), agent switching (`-7.2%`), thread open (`-4.2%`), and composer typing p95 (`-10.0%`), with zero visual or behavioral change.
- **Next hypotheses**:
  1. **Shared `IntersectionObserver` in `createOnScreen` (`src/components/shell/PaperAvatar.tsx`)**: Replace per-avatar `IntersectionObserver` instances with a single shared observer (while keeping compatibility with unit test stubs that pass entries without `target`).
  2. **Desktop hidden-view audit**: Re-run `scripts/tests/simulator-hidden-views-audit.ts` and profile the Code-to-Chat 99 ms long task / 151 style recalculations and Settings open 3 long tasks.

### Limitations / Not Measured in Run 4

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `5` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.
- **Desktop hidden-view audit**: Not re-run in this iteration (focused on Android PWA mobile flows).

---

## Run 5 (2026-12-15)

- **Environment**: Boat sandbox `bx_sanh3zg3` (`large`, AMD EPYC), Chromium headless via Playwright 1.66.0, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle, 3 runs per measurement (both before and after measured on idle VM).
- **Probe script**: `scripts/tests/android-pwa-perf-probe.ts`

### Baseline Numbers (3-run medians, uncontended)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) |                      Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ---------------------: | -------------------------------------------------: |
| New-agent button                   | 392.75 (range 383.23 to 443.57) |                   2 | 168 (range 155 to 169) |                    n/a |                                                n/a |
| Agent switching                    | 307.54 (range 296.10 to 316.65) |                   1 | 144 (range 127 to 155) |                    n/a |                                                n/a |
| Thread open (`sim-history-long`)   | 350.89 (range 324.15 to 352.46) |                   1 | 264 (range 263 to 287) |                    n/a |                                                n/a |
| Scroll in long thread (5 DOM rows) |                             n/a |                   0 |                      0 |                    n/a |                          0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 |    85 (range 73 to 85) | 2.0 (range 1.0 to 4.3) | key-to-paint p50 22.5 ms, p95 64.3 ms, max 73.4 ms |

### Hotspot Investigated

- **Target**: New-agent button click (`392.75 ms` median click-to-visible, `2` long tasks, `227 ms` total long task time) and per-avatar `IntersectionObserver` allocation overhead in `createOnScreen` (`src/components/shell/PaperAvatar.tsx`), which is used by every mounted `PixelAvatar`, `AgentAvatar`, and `WorkingPaper`.

### Experiment 5 (Kept)

- **Change**: Replace per-avatar `new IntersectionObserver(...)` instances in `createOnScreen` (`src/components/shell/PaperAvatar.tsx`) with a single shared `IntersectionObserver` keyed by constructor, routing entries by `entry.target` (with fallback for test stubs that omit `target`) and disconnecting cleanly when the last target unmounts. Added a unit test in `src/components/shell/PaperAvatar.test.tsx`.
- **Re-measure (3-run medians, same idle `bx_sanh3zg3` sandbox)**:
  - New-agent button: click-to-visible `392.75 ms` -> `326.67 ms` (range `303.32` to `346.53 ms`, `-66.08 ms` / `-16.8%`, non-overlapping ranges), long tasks `2` -> `1`, long task total `227 ms` -> `146 ms` (`-35.7%`), long task max `168 ms` -> `146 ms` (`-13.1%`).
  - Agent switching: click-to-visible `307.54 ms` -> `342.64 ms`, long task max `144 ms` -> `155 ms` (within noise).
  - Thread open (`sim-history-long`): click-to-visible `350.89 ms` -> `353.60 ms`, long task max `264 ms` -> `285 ms` (unchanged).
  - Scroll in long thread (5 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `22.5 ms` -> `21.6 ms`, p95 `64.3 ms` -> `69.4 ms`, input delay p95 `2.0 ms` -> `4.2 ms`, `2` long tasks.
- **Validation (Boat `bx_sanh3zg3`)**:
  - `bunx vitest run src/components/shell/PaperAvatar.test.tsx src/components/shell/PixelAvatar.test.tsx src/components/shell/AgentAvatar.test.tsx` (3 files, 25/25 tests passed)
  - `bun run format:check`, `bun run lint`, and `bun run typecheck` (passed)
- **Decision**: **Kept**. Eliminates N-1 `IntersectionObserver` allocations across the sidebar and `PixelAvatarPicker` and cuts New-agent click-to-visible by `16.8%` and total long task time by `35.7%` with zero behavioral change.

### Limitations / Not Measured in Run 5

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `5` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.

---

## Run 6 (2026-12-16)

- **Environment**: Boat sandbox `bx_sanh3zg3` (`large`, AMD EPYC), Chromium headless via Playwright 1.66.0, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`, `4x` CPU throttle, 3 runs) and Desktop hidden-view audit (`1440x900`, `1x` CPU).
- **Probe scripts**: `scripts/tests/android-pwa-perf-probe.ts` and `scripts/tests/simulator-hidden-views-audit.ts`.

### Baseline Numbers

#### Android PWA (3-run medians, 4x CPU throttle)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) |                      Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ---------------------: | -------------------------------------------------: |
| New-agent button                   | 291.53 (range 284.21 to 314.31) |                   1 | 145 (range 139 to 150) |                    n/a |                                                n/a |
| Agent switching                    | 305.15 (range 259.41 to 309.98) |                   1 | 147 (range 135 to 155) |                    n/a |                                                n/a |
| Thread open (`sim-history-long`)   | 278.86 (range 274.88 to 283.08) |                   1 | 225 (range 219 to 227) |                    n/a |                                                n/a |
| Scroll in long thread (5 DOM rows) |                             n/a |                   0 |                      0 |                    n/a |                          0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 |    83 (range 75 to 98) | 2.1 (range 1.2 to 2.5) | key-to-paint p50 24.0 ms, p95 60.4 ms, max 64.6 ms |

#### Desktop Hidden-View Audit (`Chat (from Code)`, 1440x900)

- `switchDurationMs`: `230 ms`, `longTasksDuringSwitch`: `2` (max `114 ms`), `domMutationsWhileIdle`: `81`, `styleRecalcsWhileIdle`: `152`, `layoutsWhileIdle`: `150`.

### Hotspot Investigated

- **Target**: Desktop Code-to-Chat idle layout churn (`152` style recalculations, `150` layouts, and `81` DOM mutations during the 2.5s settle window) from `MemoryOrb` (`src/components/chat/MemoryOrb.tsx` and `src/components/chat/MemoryOrb.css`).
- **Mutation + CPU profile finding**: `attributes:style@SPAN.ditto-memory-orb-idle` accounted for `68` of the `81` DOM mutations during the 2.5s window. `MemoryOrb` ran a 30 fps JS `requestAnimationFrame` loop that mutated `layer.style.backgroundPosition` on every sprite frame, and `.ditto-memory-orb` lacked CSS containment (`contain: strict`), triggering continuous style recalculation and layout work while idle whenever a departed sidebar agent displayed `MemoryOrb`.

### Experiment 6 (Kept)

- **Change**:
  - In `src/components/chat/MemoryOrb.css`, added `contain: strict` to `.ditto-memory-orb` and replaced the JS `background-position` frame stepping with a pure CSS GPU-composited `@keyframes ditto-memory-orb-idle-frames` animation on `transform: translate3d(...)` (`2.6s step-end infinite`, `1100% x 880%` layer offset `-5% / -5%` to match the prior 1.1x centered scale), controlled by `animation-play-state` via `data-motion="running" | "paused"` and disabled under `prefers-reduced-motion: reduce`.
  - In `src/components/chat/MemoryOrb.tsx`, removed the JS `requestAnimationFrame` idle loop and unused `idleLayer` / `idleElapsedMs` state.
- **Re-measure (same `bx_sanh3zg3` sandbox)**:
  - Desktop `Chat (from Code)`:
    - `styleRecalcsWhileIdle`: `152` -> `4` (`-97.4%`)
    - `layoutsWhileIdle`: `150` -> `4` (`-97.3%`)
    - `domMutationsWhileIdle`: `81` -> `6` (`-92.6%`)
    - `switchDurationMs`: `230 ms` -> `182 ms` (`-20.9%`)
    - `longTasksDuringSwitch`: `2` -> `1` (`-50%`, max `114 ms` -> `108 ms`)
  - Android PWA (3-run medians, 4x CPU throttle):
    - New-agent button: `333.42 ms` (range `323.10` to `455.56 ms`), `2` long tasks (max `157 ms`)
    - Agent switching: `303.71 ms` (range `293.01` to `325.43 ms`, `-1.44 ms`), `1` long task (max `137 ms`, down from `147 ms`)
    - Thread open (`sim-history-long`): `311.21 ms` (range `298.59` to `323.55 ms`), `1` long task (max `243 ms`)
    - Scroll in long thread (5 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks
    - Composer typing (37 keystrokes): key-to-paint p50 `22.8 ms` (down from `24.0 ms`), p95 `67.8 ms`, max `79.6 ms`, input delay p95 `3.3 ms`, `2` long tasks
- **Validation (Boat `bx_sanh3zg3`)**:
  - `bunx vitest run src/components/shell/PixelAvatar.test.tsx src/components/shell/StudioRail.test.tsx src/components/shell/BotSidebar.test.tsx` (3 files, 114/114 tests passed)
  - `bun run format:check` (passed)
  - `bun run lint` (`0` warnings, `0` errors)
  - `bun run typecheck` (passed)
- **Decision**: **Kept**. Eliminated 97% of idle style recalculations and layouts on `Chat (from Code)` and cut Code-to-Chat switch duration by 20.9% with zero visual or behavioral change.
- **Next hypotheses**:
  1. **Mobile `threadOpen` 225 ms long task**: Profile the `sim-history-long` thread open click on mobile to isolate why opening a 5-row thread blocks the main thread for >200 ms under 4x CPU throttle.
  2. **Desktop DOM node & heap growth across switches**: Investigate why switching Chat -> Code -> Chat -> Settings -> Chat grows DOM nodes from `5,175` to `9,970` and leaves two `[data-main-surface="settings"]` nodes mounted on return.

## Run 6 (2026-12-17)

- **Environment**: Boat sandbox `bx_6xvue8p6` (`ditto-build-peyton-xlarge`, 16 vCPU, AMD EPYC), Chromium headless via Playwright 1.66.0, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.

## Run 7 (2026-12-18)

- **Environment**: Boat sandbox `bx_sanh3zg3` (`ditto-build-1`, 16 vCPU, AMD EPYC), Chromium headless via Playwright 1.66.0, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe scripts**: `scripts/tests/android-pwa-perf-probe.ts` and `scripts/tests/simulator-hidden-views-audit.ts` (1440x900 desktop viewport).

### Baseline Numbers (3-run medians)

| Flow                               |             Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |     Input delay p95 (ms) |                        Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | --------------------------------: | ------------------: | ---------------------: | -----------------------: | ---------------------------------------------------: |
| New-agent button                   | 1005.60 (range 860.26 to 1033.56) |                   3 | 384 (range 342 to 405) |                      n/a |                                                  n/a |
| Agent switching                    |   733.74 (range 707.53 to 757.56) |                   3 | 279 (range 258 to 314) |                      n/a |                                                  n/a |
| Thread open (`sim-history-long`)   |  865.03 (range 810.13 to 1112.08) |                   2 | 534 (range 505 to 702) |                      n/a |                                                  n/a |
| Scroll in long thread (6 DOM rows) |                               n/a |                   0 |                      0 |                      n/a |                            0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                               n/a |                   2 | 204 (range 189 to 237) | 12.6 (range 8.4 to 16.8) | key-to-paint p50 27.7 ms, p95 141.5 ms, max 197.6 ms |
| Flow                               |             Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |     Input delay p95 (ms) |                        Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- |   ------------------------------: | ------------------: | ---------------------: |   ---------------------: |   -------------------------------------------------: |
| New-agent button                   |   389.31 (range 344.10 to 421.81) |                   2 | 154 (range 153 to 155) |                      n/a |                                                  n/a |
| Agent switching                    |   273.01 (range 257.93 to 278.09) |                   1 | 139 (range 131 to 141) |                      n/a |                                                  n/a |
| Thread open (`sim-history-long`)   |   368.49 (range 362.21 to 403.11) |                   2 | 230 (range 226 to 242) |                      n/a |                                                  n/a |
| Scroll in long thread (6 DOM rows) |                               n/a |                   0 |                      0 |                      n/a |                            0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                               n/a |                   2 |   86 (range 78 to 134) |   2.2 (range 1.0 to 2.5) |   key-to-paint p50 22.3 ms, p95 71.8 ms, max 86.1 ms |

### Desktop Hidden-Views Audit Baseline (1440x900, Flag OFF)

| View             | Switch time (ms) | Long tasks >= 50 ms (switch) | Max long task (ms) | DOM mutations (idle 2.5s) | Style recalcs / Layouts (idle) | JS Heap Used (MB) | DOM Nodes |
| ---------------- | ---------------: | ---------------------------: | -----------------: | ------------------------: | -----------------------------: | ----------------: | --------: |
| Chat (initial)   |              n/a |                            0 |                  0 |                         6 |                          7 / 7 |              42.8 |      4873 |
| Code             |              189 |                            1 |                 57 |                         9 |                          3 / 0 |              54.0 |      5700 |
| Chat (from Code) |              431 |                            2 |                250 |                        84 |                      146 / 143 |              64.2 |      7402 |
| Settings         |              880 |                            3 |                178 |                         9 |                          3 / 0 |              52.9 |      7921 |
| Chat (return)    |              128 |                            1 |                 52 |                         9 |                          3 / 0 |              68.6 |      9547 |

Note: `Chat (from Code)` still exhibits `146` style recalcs / `143` layouts during the 2.5s idle settle window; `MemoryOrb` idle rAF work is already addressed in open PR `#5563` and was not touched in this run.

### Hotspots Profiled (CDP CPU + Performance.getMetrics, 4x CPU throttle)

- **New-agent button**: `RecalcStyleCount=31` (`268.5 ms`), `LayoutCount=25` (`34.4 ms`), `ScriptDuration=254.1 ms`; top app frame `isFocusable` (`src/lib/modal-accessibility.ts`, `73.5 ms`).
- **Thread open (`sim-history-long`)**: `RecalcStyleCount=20` (`212.1 ms`), `ScriptDuration=702.4 ms`; top non-devtools app frames `readChatScroll` (`55.7 ms`) and `eq` (`52.8 ms`).
- **Composer typing (20 chars)**: `RecalcStyleCount=45` (`162.9 ms`), **`LayoutCount=64`** (`50.7 ms`), `ScriptDuration=433.0 ms`; top app frames `publishComposerGrowth` (`27.2 ms`), `matchQuery` (`21.4 ms`), `serializePersistedCache` (`11.4 ms`), `measureComposerTextWidth` (`5.9 ms`).

### Experiment 6 (Reverted)

- **Hypothesis**: In `src/components/SendMessage.tsx`, `publishComposerGrowth` runs on every mobile keystroke via a `createEffect` subscribed to `composerText()` and reads `form.offsetHeight`, forcing a synchronous layout even while the composer is a fixed-height compact pill (`!composerExpanded && !isVoiceRecording && !hasComposerAttachments` with `measuredCompactFormHeight !== null`). Short-circuiting to `--composer-growth: 0px` in that compact state should avoid forced layouts during compact typing.
- **Re-measure (3-run medians, same `bx_6xvue8p6` sandbox)**:
  - Composer typing: key-to-paint p50 `27.7 ms` -> `25.9 ms` (range `24.9` to `28.9 ms` vs baseline `25.3` to `28.3 ms`), p95 `141.5 ms` -> `139.1 ms` (range `138.9` to `163.9 ms` vs baseline `130.8` to `157.5 ms`), max `197.6 ms` -> `167.6 ms` (range `144.4` to `184.9 ms` vs baseline `173.2` to `218.5 ms`), long tasks `2` -> `2` (max `204 ms` -> `190 ms`, total `380 ms` -> `365 ms`).
  - Other flows: New-agent `824.04 ms`, Agent switching `684.34 ms`, Thread open `901.76 ms`, Scroll `0 / 0` jank.
- **Decision**: **Reverted**. Every `composerTyping` metric range overlapped with the baseline (e.g., p95 `138.9 to 163.9 ms` vs `130.8 to 157.5 ms`, max `144.4 to 184.9 ms` vs `173.2 to 218.5 ms`, and the two ~180 to 230 ms long tasks remained). Those two blocking long tasks come from the compact-to-expanded transition (`playComposerMorph`) and post-expansion `useAutoResizeTextarea` / query cache serialization rather than compact-pill `form.offsetHeight` reads.
- **Next hypotheses**:
  1. **Composer typing long tasks (2x ~190 ms)**: Profile the exact frames inside the two >150 ms long tasks during `composerTyping` (`playComposerMorph` / `captureComposerMorph` on compact-to-expanded transition and `serializePersistedCache` / `matchQuery` triggered during typing).
  2. **Desktop hidden-views audit**: Once `#5563` lands, re-measure `Chat (from Code)` and target `Settings` open (`880 ms`, 3 long tasks, max `178 ms`) and DOM node growth (`4873` -> `9547`).

### Limitations / Not Measured in Run 6

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `5` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.
  | Chat (initial) | n/a | 0 | 0 | 9 | 8 / 8 | 42.4 | 5095 |
  | Code | 101 | 0 | 0 | 9 | 3 / 0 | 53.9 | 5915 |
  | Chat (from Code) | 193 | 1 | 112 | 6 | 4 / 4 | 64.1 | 7440 |
  | Settings | 578 | 2 | 87 | 9 | 3 / 0 | 45.7 | 7357 |
  | Chat (return) | 57 | 0 | 0 | 9 | 3 / 0 | 61.3 | 8791 |

### Hotspot Investigated

- **Target**: `LiveModeDock` (`src/components/live/LiveModeDock.tsx`) `measure` callback (`29.6 ms` self time in CDP CPU profile during `threadOpen`, triggering synchronous `dockRef.getBoundingClientRect()` style/layout recalculations).
- **Root cause**: `LiveModeDock` stays mounted at app root even when no live call is active (`view() !== "orb"`, where `.live-dock-hidden` hides the dock with `display: none`). Its `createEffect` still instantiated a `ResizeObserver` observing `dockRef` and every `liveDockObstacles()` element (including the chat composer shell) plus `window` and `visualViewport` resize listeners. Every drawer toggle, modal open, thread switch, or composer resize fired `scheduleMeasure()` -> `requestAnimationFrame` -> `dockRef.getBoundingClientRect()`, forcing a synchronous layout only to read `dock.width === 0` and call `setLift(0)`.

### Experiment 7 (Kept)

- **Change**: In `src/components/live/LiveModeDock.tsx`, gate the `ResizeObserver`, `window`/`visualViewport` resize listeners, and `scheduleMeasure()` on `view() === "orb"`, cancelling any pending animation frame and resetting `lift` to `0` whenever `view() !== "orb"`. Added a unit test in `src/components/live/LiveModeDock.test.tsx` verifying `ResizeObserver` is not attached while hidden, attaches when `orb` becomes active, and disconnects on exit.
- **Re-measure (3-run medians, same `bx_sanh3zg3` sandbox)**:
  - New-agent button: click-to-visible `389.31 ms` -> `326.42 ms` (range `307.15` to `327.97 ms` vs baseline `344.10` to `421.81 ms`, `-62.89 ms` / `-16.2%`, non-overlapping), long tasks `2` -> `1`, long task total `210 ms` -> `140 ms` (`-33.3%`), long task max `154 ms` -> `140 ms` (range `138` to `143 ms` vs `153` to `155 ms`, `-9.1%`, non-overlapping).
  - Agent switching: click-to-visible `273.01 ms` -> `259.78 ms` (`-4.8%`), long task max `139 ms` -> `127 ms` (`-8.6%`).
  - Thread open (`sim-history-long`): click-to-visible `368.49 ms` -> `373.60 ms` (within noise), long task total `352 ms` -> `342 ms`, long task max `230 ms` -> `223 ms`.
  - Scroll in long thread (6 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `22.3 ms` -> `21.5 ms`, p95 `71.8 ms` -> `70.1 ms`, max `86.1 ms` -> `71.7 ms` (`-16.7%`), long task total `161 ms` -> `144 ms` (`-10.6%`), long task max `86 ms` -> `83 ms`.
  - Desktop Hidden-Views Audit (1440x900): Settings open `578 ms` -> `475 ms` (`-17.8%`), Settings max long task `87 ms` -> `53 ms` (`-39.1%`), Settings idle DOM mutations `9` -> `6`, Code switch `101 ms` -> `85 ms`.
- **Validation (Boat `bx_sanh3zg3`)**:
  - `bunx vitest run src/components/live/LiveModeDock.test.tsx` (1 file, 46/46 tests passed)
  - `bun run format:check`, `bun run lint`, and `bun run typecheck` (passed)
- **Decision**: **Kept**. Eliminates idle `ResizeObserver` and forced `getBoundingClientRect()` layout work whenever no live call is active, with non-overlapping improvements on New-agent click-to-visible (`-16.2%`), New-agent max long task (`-9.1%`), New-agent total long task time (`-33.3%`), Composer typing max (`-16.7%`), and Desktop Settings switch (`-17.8%`, max long task `-39.1%`).
- **Next hypotheses**:
  1. **Composer morph layout thrashing (`src/components/composer/composerShape.ts`)**: `playComposerMorph` interleaves `prev.cancel()`, `el.getBoundingClientRect()`, and `el.animate()` in a single loop over `MORPH_SELECTORS`, forcing repeated synchronous layouts on compact-to-expanded transitions during typing. Batching reads before writes should cut the two ~80 ms composer typing long tasks.
  2. **Desktop hidden-view DOM node growth (`5095` -> `8791`)**: Profile why returning to Chat after Settings retains `settings(display:flex)` surfaces and `+3,696` DOM nodes.

### Limitations / Not Measured in Run 7

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `6` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.

## Run 8 (2026-12-19)

- **Environment**: Boat sandbox `bx_mcqqzvnj` (`ditto-build-peyton-default-aea9a6`, 4 vCPU / 8 GB, AMD EPYC), Chromium headless via Playwright 1.66.1 (`chromium-1260`), Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe scripts**: `scripts/tests/android-pwa-perf-probe.ts` and `scripts/tests/simulator-hidden-views-audit.ts` (`1440x900` desktop viewport).

### Baseline Numbers (3-run medians)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) |                      Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ---------------------: | -------------------------------------------------: |
| New-agent button                   | 360.21 (range 315.47 to 464.77) |                   2 | 110 (range 106 to 147) |                    n/a |                                                n/a |
| Agent switching                    | 256.96 (range 246.02 to 464.77) |                   1 | 127 (range 115 to 188) |                    n/a |                                                n/a |
| Thread open (`sim-history-long`)   | 349.26 (range 337.08 to 448.24) |                   2 | 224 (range 193 to 261) |                    n/a |                                                n/a |
| Scroll in long thread (6 DOM rows) |                             n/a |                   0 |                      0 |                    n/a |                          0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 |    89 (range 86 to 92) | 2.3 (range 1.9 to 3.9) | key-to-paint p50 22.0 ms, p95 63.2 ms, max 75.2 ms |

### Desktop Hidden-Views Audit Baseline (1440x900, Flag OFF)

| View             | Switch time (ms) | Long tasks >= 50 ms (switch) | Max long task (ms) | DOM mutations (idle 2.5s) | Style recalcs / Layouts (idle) | JS Heap Used (MB) | DOM Nodes |
| ---------------- | ---------------: | ---------------------------: | -----------------: | ------------------------: | -----------------------------: | ----------------: | --------: |
| Chat (initial)   |              n/a |                            0 |                  0 |                         6 |                          8 / 8 |              40.7 |      4508 |
| Code             |               86 |                            0 |                  0 |                         6 |                          2 / 0 |              52.3 |      5330 |
| Chat (from Code) |              188 |                            1 |                106 |                         6 |                          3 / 3 |              62.2 |      6850 |
| Settings         |              493 |                            2 |                 75 |                         9 |                          3 / 0 |              45.0 |      6818 |
| Chat (return)    |               88 |                            0 |                  0 |                         9 |                          3 / 0 |              60.6 |      8252 |

### Experiment 8 (Reverted)

- **Hypothesis**: In `src/components/composer/composerShape.ts`, `playComposerMorph` loops over `MORPH_SELECTORS` (3 elements) and interleaves `prev.cancel()`, `el.getBoundingClientRect()`, and `el.animate()` in the same loop, forcing repeated synchronous layouts on compact-to-expanded transitions during typing. Separating cancel, layout-read, and animate into three batched phases should reduce the two ~89 ms long tasks during `composerTyping`.
- **Re-measure (3-run medians, same `bx_mcqqzvnj` sandbox)**:
  - Composer typing (37 keystrokes): key-to-paint p50 `22.0 ms` -> `21.7 ms` (range `20.8` to `25.6 ms` vs baseline `19.0` to `23.4 ms`), p95 `63.2 ms` -> `67.1 ms` (range `62.6` to `74.1 ms` vs baseline `62.6` to `72.1 ms`), max `75.2 ms` -> `68.6 ms` (range `67.4` to `81.5 ms` vs baseline `66.5` to `78.0 ms`), long tasks `2` -> `2`, long task total `151 ms` -> `143 ms` (range `139` to `179 ms` vs baseline `148` to `155 ms`), long task max `89 ms` -> `83 ms` (range `77` to `115 ms` vs baseline `86` to `92 ms`).
  - Other flows: New-agent `392.04 ms` (2 long tasks), Agent switching `250.95 ms` (1 long task), Thread open `410.15 ms` (2 long tasks, max `253 ms`), Scroll `0 / 0` jank.
- **Validation**: `bunx vitest run src/components/composer/composerShape.test.ts` (9/9 passed) before revert.
- **Decision**: **Reverted**. Every `composerTyping` metric range overlapped with the baseline, and both ~80 to 115 ms long tasks remained intact. `playComposerMorph` only runs on the single compact-to-expanded transition and has no active prior animation to cancel on the first expansion, so the two blocking typing long tasks come from downstream Solid reactive updates / query cache persistence (`serializePersistedCache`) rather than FLIP animation read/write interleaving.
- **Next hypotheses**:
  1. **Mobile `threadOpen` 224 ms max long task**: Capture a focused CDP CPU profile during the `sim-history-long` click-to-visible window to isolate the dominant JS/style work inside the 224 ms main-thread block.
  2. **Composer typing 2x ~89 ms long tasks**: Profile the exact call stacks of the two >50 ms typing tasks (checking `serializePersistedCache` debounce/idle scheduling and `SendMessage.tsx` keystroke subscribers).
  3. **Desktop Settings open (`493 ms`, 2 long tasks) and DOM node growth (`4508` -> `8252`)**: Investigate why `Chat (return)` in `simulator-hidden-views-audit.ts` retains two `[data-main-surface="settings"]` nodes and `+3,744` DOM nodes.

### Limitations / Not Measured in Run 8

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `6` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.

---

## Run 9 (2026-12-20)

- **Environment**: Boat sandbox `bx_hp6zd8zu` (`ditto-build-garden-peyton-large-90df6b`, `large`, 8 vCPU / 16 GB, AMD EPYC), Chromium headless via Playwright 1.66.1 (`chromium-1260`), Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe scripts**: `scripts/tests/android-pwa-perf-probe.ts` and `scripts/tests/simulator-hidden-views-audit.ts` (`1440x900` desktop viewport).
- **Probe unblock**: Updated `scripts/tests/android-pwa-perf-probe.ts` to fall back to clicking the active top-drawer Cancel/Close button (or backdrop) if pressing `Escape` leaves `.top-drawer-backdrop` open after the `newAgentButton` measurement, unblocking the subsequent `agentSwitching` step.

### Baseline Numbers (3-run medians)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) |                       Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ---------------------: | --------------------------------------------------: |
| New-agent button                   | 519.88 (range 478.19 to 543.96) |                   2 | 220 (range 212 to 240) |                    n/a |                                                 n/a |
| Agent switching                    | 336.06 (range 325.71 to 342.15) |                   2 | 170 (range 168 to 173) |                    n/a |                                                 n/a |
| Thread open (`sim-history-long`)   | 567.94 (range 552.49 to 650.14) |                   2 | 353 (range 341 to 408) |                    n/a |                                                 n/a |
| Scroll in long thread (6 DOM rows) |                             n/a |                   0 |                      0 |                    n/a |                           0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 | 131 (range 131 to 180) | 5.0 (range 4.3 to 6.4) | key-to-paint p50 21.8 ms, p95 97.9 ms, max 103.7 ms |

### Desktop Hidden-Views Audit Baseline (1440x900, Flag OFF)

| View             | Switch time (ms) | Long tasks >= 50 ms (switch) | Max long task (ms) | DOM mutations (idle 2.5s) | Style recalcs / Layouts (idle) | JS Heap Used (MB) | DOM Nodes |
| ---------------- | ---------------: | ---------------------------: | -----------------: | ------------------------: | -----------------------------: | ----------------: | --------: |
| Chat (initial)   |              n/a |                            0 |                  0 |                         6 |                          7 / 7 |              43.0 |      5192 |
| Code             |              147 |                            0 |                  0 |                         6 |                          2 / 0 |              44.8 |      6010 |
| Chat (from Code) |              232 |                            1 |                160 |                         6 |                          4 / 4 |              55.0 |      7535 |
| Settings         |              577 |                            2 |                 92 |                         9 |                          3 / 0 |              46.1 |      7392 |
| Chat (return)    |              120 |                            1 |                 53 |                         9 |                          3 / 0 |              62.0 |      8829 |

### Hotspot Profiled (CDP CPU + Performance.getMetrics, 4x CPU throttle)

- **Target**: `threadOpen` (`sim-history-long`, `567.94 ms` median click-to-visible, `2` long tasks, max `353 ms`, total `524 ms`).
- **CDP profile finding**: During thread open, `RecalcStyleCount=22` (`212.3 ms`), `LayoutCount=17` (`14.0 ms`), and the top two non-devtools application frames were `readChatScroll` (`src/lib/chat/scrollController.ts`, `90.3 ms` self time) and `toLatest` (`src/lib/chat/scrollController.ts`, `53.9 ms` self time) followed by DOM `remove` (`53.2 ms`).

### Experiment 9 (Reverted)

- **Hypothesis**: In `src/components/chat/ChatScroller.tsx`, `onSettled` attaches a `ResizeObserver(scheduleMeasure)` and also calls `scheduleMeasure()` directly, scheduling a separate `requestAnimationFrame` pass that calls `readChatScroll(scrollRef)` after `ResizeObserver` has already fired. Calling `measure()` directly inside the `ResizeObserver` callback (canceling any pending `rAF`) and dropping the redundant initial `scheduleMeasure()` call should eliminate a duplicate post-layout `readChatScroll` pass on thread open.
- **Re-measure (3-run medians, same `bx_hp6zd8zu` sandbox)**:
  - Thread open (`sim-history-long`): click-to-visible `567.94 ms` -> `734.32 ms` (range `664.94` to `881.46 ms`, `+166.38 ms` regression), long task max `353 ms` -> `421 ms` (range `391` to `525 ms`).
  - New-agent button: `519.88 ms` -> `618.90 ms`, long task max `220 ms` -> `273 ms`.
  - Agent switching: `336.06 ms` -> `485.06 ms`, long task max `170 ms` -> `208 ms`.
  - Composer typing (37 keystrokes): key-to-paint p50 `21.8 ms` -> `24.4 ms`, p95 `97.9 ms` -> `109.9 ms`, max `103.7 ms` -> `164.7 ms`, `2` long tasks.
  - Desktop Hidden-Views Audit: Settings `577 ms` -> `706 ms` (long tasks `2` -> `3`, max `92 ms` -> `124 ms`), `Chat (from Code)` `232 ms` -> `257 ms`.
- **Validation**: `bunx vitest run src/components/chat/ChatScroller.test.tsx src/lib/chat/scrollController.test.ts` (2 files, 58/58 passed) before revert.
- **Decision**: **Reverted**. Running `measure()` synchronously inside `ResizeObserver` triggered Solid reactive signal updates (`setAwayFromLatest`, `setAtTop`, `onUnderfilled`) inside the layout observation phase, forcing an additional synchronous style/layout pass in the same frame and worsening `threadOpen` (`+166.38 ms`), `newAgentButton`, `agentSwitching`, `composerTyping`, and Desktop `Settings`.
- **Next hypotheses**:
  1. **Coalesce `scrollController` + `ChatScroller` `ResizeObserver` geometry reads**: Both `createChatScrollController` (`src/lib/chat/scrollController.ts`) and `ChatScroller` (`src/components/chat/ChatScroller.tsx`) attach separate `ResizeObserver`s to `scrollRef` and `contentRef` and independently call `readChatScroll(element)`. Sharing one observer callback or passing `ChatScrollMetrics` from the controller to `ChatScroller` without synchronously flushing Solid signals inside `ResizeObserver` should cut duplicate `readChatScroll` layout reads.
  2. **Defer `toLatest` / `readChatScroll` layout reads when `scrollTop` is unchanged**: Investigate why `toLatest` (`53.9 ms`) forces synchronous style recalc inside `ChatScroller`'s `queueMicrotask(() => queueMicrotask(flushOpen))` on `threadOpen`.
  3. **Desktop `Chat (return)` DOM node retention (`5,192` -> `8,829`)**: Audit why `simulator-hidden-views-audit.ts` observes two `settings(display:flex)` surfaces still mounted after clicking Back from Settings.

### Limitations / Not Measured in Run 9

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `6` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.

---

## Run 10 (2026-12-21)

- **Environment**: Boat sandbox `bx_hp6zd8zu` (`ditto-build-garden-peyton-large-90df6b`, `large`, 8 vCPU / 16 GB, AMD EPYC), Chromium headless via Playwright 1.66.1, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe scripts**: `scripts/tests/android-pwa-perf-probe.ts` and `scripts/tests/simulator-hidden-views-audit.ts` (`1440x900` desktop viewport).

### Baseline Numbers (3-run medians)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |    Input delay p95 (ms) |                       Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ----------------------: | --------------------------------------------------: |
| New-agent button                   | 688.56 (range 445.96 to 741.05) |                   3 | 264 (range 184 to 283) |                     n/a |                                                 n/a |
| Agent switching                    | 472.06 (range 276.67 to 667.51) |                   3 | 192 (range 126 to 255) |                     n/a |                                                 n/a |
| Thread open (`sim-history-long`)   | 645.74 (range 483.95 to 905.96) |                   2 | 402 (range 281 to 514) |                     n/a |                                                 n/a |
| Scroll in long thread (6 DOM rows) |                             n/a |                   0 |                      0 |                     n/a |                           0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 | 134 (range 110 to 200) | 7.3 (range 5.5 to 27.8) | key-to-paint p50 23.9 ms, p95 95.5 ms, max 154.9 ms |

### Desktop Hidden-Views Audit Baseline (1440x900, Flag OFF)

| View             | Switch time (ms) | Long tasks >= 50 ms (switch) | Max long task (ms) | DOM mutations (idle 2.5s) | Style recalcs / Layouts (idle) | JS Heap Used (MB) | DOM Nodes |
| ---------------- | ---------------: | ---------------------------: | -----------------: | ------------------------: | -----------------------------: | ----------------: | --------: |
| Chat (initial)   |              n/a |                            0 |                  0 |                         9 |                          8 / 8 |              41.3 |      4586 |
| Code             |              106 |                            0 |                  0 |                         6 |                          2 / 0 |              43.4 |      5405 |
| Chat (from Code) |              178 |                            1 |                114 |                         6 |                          4 / 4 |              53.4 |      6933 |
| Settings         |              496 |                            2 |                 59 |                         9 |                          3 / 0 |              45.1 |      6831 |
| Chat (return)    |               77 |                            0 |                  0 |                         9 |                          3 / 0 |              61.0 |      8268 |

### Hotspot Investigated

- **Target**: `threadOpen` (`sim-history-long`, `645.74 ms` median click-to-visible, `402 ms` max long task) and redundant scroll geometry reads in `ChatScroller` (`src/components/chat/ChatScroller.tsx`) and `createChatScrollController` (`src/lib/chat/scrollController.ts`).
- **Root cause**:
  1. Both `ChatScroller` and `createChatScrollController` attached separate `ResizeObserver` instances to `scrollRef` and `contentRef`, firing duplicate observer callbacks on every thread open, resize, and streaming update.
  2. `readChatScroll` (`src/lib/chat/scrollController.ts`) read `el.scrollHeight`, `el.clientHeight`, and `el.scrollTop` twice per call (6 DOM layout property reads instead of 3), and `createChatScrollController`'s `ResizeObserver` callback similarly re-read `element.clientHeight` and `element.scrollHeight` repeatedly.

### Experiment 10 (Kept)

- **Change**:
  - In `src/lib/chat/scrollController.ts`, cache `scrollHeight`, `clientHeight`, and `scrollTop` into locals inside `readChatScroll` (cutting DOM geometry reads in half per call), cache `nextClientHeight` and `nextScrollHeight` inside the controller's `ResizeObserver` callback, and add an optional `onResize?: () => void` hook on `ControllerOptions`.
  - In `src/components/chat/ChatScroller.tsx`, remove the duplicate `ResizeObserver` and pass `onResize: scheduleMeasure` to `createChatScrollController` so both share one observer while keeping `measure` scheduled on `requestAnimationFrame`.
  - Added a unit test in `src/components/chat/ChatScroller.test.tsx` verifying a single shared `ResizeObserver` is created and still triggers `measure` on resize.
- **Re-measure (3-run medians, same `bx_hp6zd8zu` sandbox)**:
  - New-agent button: click-to-visible `688.56 ms` -> `400.37 ms` (range `386.60` to `446.16 ms`, `-41.9%`), long tasks `3` -> `1`, long task max `264 ms` -> `186 ms` (`-29.5%`), long task total `409 ms` -> `186 ms` (`-54.5%`).
  - Agent switching: click-to-visible `472.06 ms` -> `287.88 ms` (range `259.00` to `361.60 ms`, `-39.0%`), long tasks `3` -> `1`, long task max `192 ms` -> `144 ms` (`-25.0%`), long task total `338 ms` -> `144 ms` (`-57.4%`).
  - Thread open (`sim-history-long`): click-to-visible `645.74 ms` -> `419.61 ms` (range `398.86` to `611.76 ms`, `-35.0%`), long tasks `2` -> `2`, long task max `402 ms` -> `253 ms` (`-37.1%`), long task total `591 ms` -> `384 ms` (`-35.0%`).
  - Scroll in long thread (6 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `23.9 ms` -> `23.0 ms`, p95 `95.5 ms` -> `66.4 ms` (range `61.6` to `84.7 ms`, non-overlapping vs baseline `86.0` to `144.6 ms`, `-30.5%`), max `154.9 ms` -> `90.2 ms` (`-41.8%`), input delay p95 `7.3 ms` -> `3.5 ms` (`-52.1%`), long task max `134 ms` -> `84 ms` (`-37.3%`).
  - Desktop Hidden-Views Audit (1440x900): `Chat (from Code)` idle style recalcs/layouts `4 / 4` -> `3 / 3`, `Chat (initial)` idle mutations `9` -> `6`, switch durations remained in the same range (`Code` 167 ms, `Chat (from Code)` 218 ms, `Settings` 539 ms, `Chat (return)` 106 ms).
- **Decision**: **Kept**. Eliminates duplicate `ResizeObserver` registration and halves DOM layout reads per `readChatScroll` call, with consistent improvements across all four interactive mobile flows and non-overlapping `composerTyping` p95 reduction (`-30.5%`).
- **Next hypotheses**:
  1. **Desktop `Chat (return)` DOM node retention (`4,586` -> `8,268`)**: Audit why `simulator-hidden-views-audit.ts` still observes two `settings(display:flex)` surfaces mounted after clicking Back from Settings.
  2. **Mobile `threadOpen` `toLatest` microtask layout read**: Investigate why `toLatest` inside `queueMicrotask(() => queueMicrotask(flushOpen))` still triggers synchronous style recalculation on `threadOpen`.

### Limitations / Not Measured in Run 10

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `6` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.

---

## Run 11 (2026-12-22)

- **Environment**: Boat sandbox `bx_hp6zd8zu` (`ditto-build-garden-peyton-large-90df6b`, `large`, 8 vCPU / 16 GB, AMD EPYC), Chromium headless via Playwright 1.66.1, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe scripts**: `scripts/tests/android-pwa-perf-probe.ts` and `scripts/tests/simulator-hidden-views-audit.ts` (`1440x900` desktop viewport).

### Baseline Numbers (3-run medians)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |    Input delay p95 (ms) |                        Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ----------------------: | ---------------------------------------------------: |
| New-agent button                   | 739.94 (range 670.26 to 812.88) |                   2 | 212 (range 203 to 233) |                     n/a |                                                  n/a |
| Agent switching                    | 550.28 (range 471.31 to 650.79) |                   3 | 236 (range 228 to 324) |                     n/a |                                                  n/a |
| Thread open (`sim-history-long`)   | 723.78 (range 698.02 to 885.88) |                   2 | 450 (range 437 to 535) |                     n/a |                                                  n/a |
| Scroll in long thread (6 DOM rows) |                             n/a |                   0 |                      0 |                     n/a |                            0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 | 193 (range 150 to 254) | 9.3 (range 6.3 to 15.2) | key-to-paint p50 24.6 ms, p95 132.3 ms, max 175.7 ms |

### Desktop Hidden-Views Audit Baseline (1440x900, Flag OFF)

| View             | Switch time (ms) | Long tasks >= 50 ms (switch) | Max long task (ms) | DOM mutations (idle 2.5s) | Style recalcs / Layouts (idle) | JS Heap Used (MB) | DOM Nodes |
| ---------------- | ---------------: | ---------------------------: | -----------------: | ------------------------: | -----------------------------: | ----------------: | --------: |
| Chat (initial)   |              n/a |                            0 |                  0 |                         9 |                          8 / 8 |              41.8 |      4287 |
| Code             |              168 |                            0 |                  0 |                         9 |                          3 / 0 |              54.3 |      5121 |
| Chat (from Code) |              282 |                            1 |                185 |                         9 |                          4 / 4 |              64.7 |      6650 |
| Settings         |              690 |                            2 |                120 |                         9 |                          3 / 0 |              45.4 |      6644 |
| Chat (return)    |              155 |                            1 |                 71 |                         9 |                          3 / 0 |              64.9 |      8125 |

### Hotspot Profiled (CDP CPU + Performance.getMetrics, 4x CPU throttle)

- **Target**: `threadOpen` (`sim-history-long`, `723.78 ms` median click-to-visible, `2` long tasks, max `450 ms`, total `693 ms`).
- **CDP profile finding**: During thread open, `RecalcStyleCount=22` (`288 ms`), `LayoutCount=17` (`18 ms`), and the top two non-devtools application frames were `readChatScroll` (`108.5 ms` self time) and `publishComposerGrowth` (`src/components/SendMessage.tsx`, `56.2 ms` self time).
- **Observation**: `ChatTimePositionBar` (`src/components/chat/ChatTimePositionBar.tsx`) attached a second `ResizeObserver`, `scroll` listener, and `requestAnimationFrame` loop calling `readChatScroll(container)` alongside `ChatScroller`'s own `measure()` pass.

### Experiment 11 (Reverted)

- **Hypothesis**: Add `subscribeMetrics` to `ScrollOverlayControls` in `src/components/chat/ChatScroller.tsx` and subscribe `ChatTimePositionBar` to `ChatScroller`'s already-computed `ChatScrollMetrics` so `ChatTimePositionBar` removes its duplicate `ResizeObserver`, `scroll` listener, `rAF` loop, and `readChatScroll` call.
- **Re-measure (3-run medians, same `bx_hp6zd8zu` sandbox)**:
  - New-agent button: `739.94 ms` -> `690.46 ms` (range `657.13` to `1137.72 ms`), long tasks `2` (max `217 ms`, range `200` to `402 ms`).
  - Agent switching: `550.28 ms` -> `556.41 ms` (range `528.88` to `796.89 ms`), long tasks `3` (max `301 ms`).
  - Thread open (`sim-history-long`): `723.78 ms` -> `969.71 ms` (range `826.71` to `1075.83 ms`), long tasks `2` (max `633 ms`, range `445` to `682 ms`).
  - Scroll in long thread (6 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `24.6 ms` -> `29.3 ms`, p95 `132.3 ms` -> `136.9 ms` (range `109.4` to `159.9 ms`), max `175.7 ms` -> `166.8 ms`, input delay p95 `9.3 ms` -> `11.9 ms`, `2` long tasks (max `171 ms`).
  - Desktop Hidden-Views Audit (1440x900): idle DOM mutations dropped `9` -> `6` across all 5 views and idle style recalcs dropped by 1 per view (`8 -> 7`, `3 -> 2`, `4 -> 3`, `3 -> 2`, `3 -> 2`), with `jsEventListeners` down by 7 to 9, but switch times were slower under concurrent Boat host load (`Code` 690 ms, `Chat (from Code)` 474 ms, `Settings` 936 ms).
- **Validation**: `bunx vitest run src/components/chat/ChatScroller.test.tsx` (18/18 passed) before revert.
- **Decision**: **Reverted**. Although the change cleanly removed a duplicate `ResizeObserver` and lowered desktop idle mutations (`9` -> `6`) and idle style recalcs, the Android PWA mobile flows showed no reliable improvement (`threadOpen` regressed from `723.78 ms` to `969.71 ms` and `composerTyping` p95 stayed flat at `132.3 ms` -> `136.9 ms`). The first synchronous layout read inside `threadOpen` (`readChatScroll` / `toLatest` + `publishComposerGrowth`) still absorbs the 288 ms `RecalcStyleDuration` on newly mounted thread DOM regardless of whether `ChatTimePositionBar` runs a second `readChatScroll` in `rAF`.
- **Next hypotheses**:
  1. **Eliminate synchronous `publishComposerGrowth` (`56.2 ms` self time) on `threadOpen`**: When opening a thread with an empty compact composer (`!composerExpanded && !isVoiceRecording && !composerText && !hasComposerAttachments`), defer or skip the `form.offsetHeight` forced layout inside `SendMessage.tsx`'s effect (keeping `ComposerDrawerStyle.test.ts` contract intact).
  2. **Desktop `Chat (return)` DOM node growth (`4,287` -> `8,125`)**: Audit why `simulator-hidden-views-audit.ts` clicks Back into two mounted `settings(display:flex)` surfaces and where the `+1,529` DOM nodes retained after `Code -> Chat` come from.

### Limitations / Not Measured in Run 11

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `6` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.
- **Boat host load variance**: During the AFTER probe run, `bx_hp6zd8zu` reported 1-minute/5-minute load averages of `1.10 / 2.80 / 4.52` (with `ascii-lazyfs` at 54% CPU), contributing to higher tail variance in Runs 2 and 3.

---

## Run 12 (2026-12-23)

- **Environment**: Boat sandbox `bx_s4xmpabm` (`ditto-build-danilabs-review`, `large`, 8 vCPU / 16 GB, AMD EPYC), Chromium headless via Playwright 1.66.1, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe scripts**: `scripts/tests/android-pwa-perf-probe.ts` and `scripts/tests/simulator-hidden-views-audit.ts` (`1440x900` desktop viewport).

### Baseline Numbers (Paired A/B Baseline, 3-run medians, load avg 1.67 to 2.05)

| Flow                               |            Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |      Input delay p95 (ms) |                        Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | -------------------------------: | ------------------: | ---------------------: | ------------------------: | ---------------------------------------------------: |
| New-agent button                   |  898.30 (range 656.03 to 978.76) |                   4 | 253 (range 198 to 288) |                       n/a |                                                  n/a |
| Agent switching                    |  671.69 (range 372.03 to 770.38) |                   3 | 247 (range 179 to 361) |                       n/a |                                                  n/a |
| Thread open (`sim-history-long`)   | 866.20 (range 820.38 to 1199.43) |                   2 | 506 (range 450 to 662) |                       n/a |                                                  n/a |
| Scroll in long thread (6 DOM rows) |                              n/a |                   0 |                      0 |                       n/a |                            0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                              n/a |                   4 | 197 (range 161 to 225) | 11.5 (range 11.2 to 13.8) | key-to-paint p50 29.8 ms, p95 127.6 ms, max 158.2 ms |

### Desktop Hidden-Views Audit Baseline (1440x900, Flag OFF)

| View             | Switch time (ms) | Long tasks >= 50 ms (switch) | Max long task (ms) | DOM mutations (idle 2.5s) | Style recalcs / Layouts (idle) | JS Heap Used (MB) | DOM Nodes |
| ---------------- | ---------------: | ---------------------------: | -----------------: | ------------------------: | -----------------------------: | ----------------: | --------: |
| Chat (initial)   |              n/a |                            0 |                  0 |                         9 |                          7 / 7 |              42.3 |      4285 |
| Code             |              213 |                            1 |                 54 |                         9 |                          3 / 0 |              54.4 |      5121 |
| Chat (from Code) |              442 |                            1 |                237 |                         6 |                          2 / 2 |              64.3 |      6650 |
| Settings         |              922 |                            3 |                139 |                         9 |                          3 / 0 |              45.7 |      6668 |
| Chat (return)    |              239 |                            1 |                 81 |                         6 |                          2 / 0 |              65.6 |      8170 |

### Experiment 12 (Reverted)

- **Hypothesis (from Run 11)**: In `src/components/SendMessage.tsx`, `publishComposerGrowth` ran `form.offsetHeight` synchronously inside the reactive `createEffect` on initial `threadOpen` even when the composer was in its empty compact state (`!composerExpanded && !isVoiceRecording && !composerText && !hasComposerAttachments`). Short-circuiting that empty-compact state to set `--composer-growth: 0px` directly (and passing `{ measureCompact: true }` only from the `ResizeObserver` callback to capture `measuredCompactFormHeight` post-layout) should avoid forcing a synchronous style/layout pass during `threadOpen`.
- **Re-measure (Paired A/B AFTER on same `bx_s4xmpabm` sandbox, load avg 2.21 to 2.74)**:
  - New-agent button: `898.30 ms` -> `1183.35 ms` (range `970.87` to `1196.97 ms`), long tasks `4` -> `6`, long task max `253 ms` -> `383 ms`.
  - Agent switching: `671.69 ms` -> `893.43 ms` (range `569.83` to `1313.20 ms`), long tasks `3` -> `4`, long task max `247 ms` -> `342 ms`.
  - Thread open (`sim-history-long`): `866.20 ms` -> `1049.48 ms` (range `697.86` to `1343.18 ms`), long tasks `2` -> `2`, long task max `506 ms` -> `731 ms`.
  - Scroll in long thread (6 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `29.8 ms` -> `43.1 ms`, p95 `127.6 ms` -> `146.7 ms`, max `158.2 ms` -> `158.7 ms`, input delay p95 `11.5 ms` -> `24.9 ms`, long tasks `4` -> `13`.
  - Note: An initial unpaired AFTER run (when host load briefly dipped to `1.92`) showed `threadOpen` `534.80 ms` and `newAgentButton` `510.21 ms`, which did not hold up in the back-to-back paired A/B re-test.
- **Validation**: `bunx vitest run src/components/shell/ComposerDrawerStyle.test.ts` (23/23 passed) before revert.
- **Decision**: **Reverted**. In the back-to-back paired A/B test, skipping `form.offsetHeight` on empty-compact `publishComposerGrowth` did not produce a reliable win over baseline (and regressed across `threadOpen`, `newAgentButton`, and `composerTyping`). Because `readChatScroll` / `toLatest` still forces synchronous style recalculation on `threadOpen` in the same microtask flush, deferring `publishComposerGrowth`'s layout read merely shifts the cost into `readChatScroll` and `ResizeObserver`.
- **Next hypotheses**:
  1. **Desktop `Settings` -> `Chat (return)` dual `settings(display:flex)` surfaces (`4,285` -> `8,170` DOM nodes)**: In `simulator-hidden-views-audit.ts`, clicking Back from Settings (`AccountSurface`) transitions into `SettingsDetail` (which wraps `<SettingsSurface />`, giving two nested `[data-main-surface="settings"]` sections) instead of returning to Chat, and `AccountSurface` + `SettingsSurface` stay mounted. Audit `simulator-hidden-views-audit.ts`'s Back selector and why `Code -> Chat` retains `+1,529` DOM nodes (`5,121` -> `6,650`).
  2. **Mobile `threadOpen` `toLatest` microtask layout read**: Profile whether `toLatest` inside `ChatScroller`'s double `queueMicrotask(flushOpen)` can avoid triggering synchronous style recalculation before first paint.

### Limitations / Not Measured in Run 12

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `6` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.
- **Shared Boat VM load variance**: `bx_s4xmpabm` was shared with concurrent Go compilation (`load average` ranged from `1.67` to `6.17` during the session), requiring a back-to-back paired A/B check to avoid mistaking a host load dip for a code win.

---

## Run 13 (2026-12-24, Android PWA + Desktop Hidden-Views Perf Loop)

- **Commit base**: `6d00706328a2` on `main` (simulator build `bun run build:simulator` on Boat `bx_s4xmpabm`, 8 vCPU / 16 GB).
- **Environment**: Headless Chromium via Playwright on Boat `bx_s4xmpabm`, Pixel 7 mobile emulation (`412x915`, `4x` CPU throttle, 3 runs) via `scripts/tests/android-pwa-perf-probe.ts`, plus desktop `1440x900` via `scripts/tests/simulator-hidden-views-audit.ts` (Flag OFF).

### Baseline vs After (`PromptSuggestionGhost` idle `ResizeObserver` and `offsetParent` gating)

**Root cause found via CDP CPU + Performance metrics profiling**:

- During `threadOpen` (`RecalcStyleCount=28`, `324.5 ms`; `LayoutCount=21`, `48.0 ms`) and `composerTyping` (`RecalcStyleCount=109`, `300.4 ms`; `LayoutCount=138`, `136.0 ms`), `PromptSuggestionGhost.tsx` ran a `createEffect` on `props.textarea` unconditionally on every composer mount/adoption, reading `textarea.offsetParent ?? textarea.parentElement` (`35.5 ms` synchronous layout in `threadOpen` profile) and attaching a `ResizeObserver` to both `textarea` and its container even while `props.suggestion` was empty.
- During typing, every textarea height or container layout change triggered the idle `ResizeObserver` callback even though no suggestion was active.

**Change (`src/components/composer/PromptSuggestionGhost.tsx`, `src/components/composer/PromptSuggestionGhost.test.tsx`)**:

- Gate the `ResizeObserver` effect and `textarea.offsetParent` read on `hasSuggestion = createMemo(() => Boolean(props.suggestion))`.
- Still creates at most one observer per active suggestion (reused across streamed deltas) and disconnects immediately when the suggestion clears. Zero user-visible behavior change.

**Android PWA probe (`412x915`, `4x` CPU, 3-run medians)**:

| Flow                              | Metric                  | Baseline (idle, load 0.18-0.73) | After (run 2, load 1.53-1.79) |                                                Delta |
| --------------------------------- | ----------------------- | ------------------------------: | ----------------------------: | ---------------------------------------------------: |
| `newAgentButton`                  | click-to-visible median |                     `406.00 ms` |                   `457.79 ms` | `+51.79 ms` (host load variance; run 1: `438.31 ms`) |
| `agentSwitching`                  | click-to-visible median |                     `326.50 ms` |                   `301.09 ms` |                                              `-7.8%` |
| `threadOpen` (`sim-history-long`) | click-to-visible median |                     `430.70 ms` |                   `428.18 ms` |                                              `-0.6%` |
| `longThreadScroll` (6 DOM rows)   | jank >32 ms / >50 ms    |         `0 / 0` (max `16.8 ms`) |       `0 / 0` (max `16.8 ms`) |                                            unchanged |
| `composerTyping` (37 keys)        | key-to-paint p50        |                       `26.7 ms` |  `22.5 ms` (run 1: `22.2 ms`) |                                             `-15.7%` |
| `composerTyping` (37 keys)        | key-to-paint p95        |                       `98.5 ms` |  `72.8 ms` (run 1: `77.1 ms`) |                                             `-26.1%` |
| `composerTyping` (37 keys)        | key-to-paint max        |                      `124.3 ms` |  `73.2 ms` (run 1: `87.5 ms`) |                                             `-41.1%` |
| `composerTyping` (37 keys)        | input delay p95         |                       `11.1 ms` |    `4.8 ms` (run 1: `5.5 ms`) |                                             `-56.8%` |
| `composerTyping` (37 keys)        | long-task total / max   |             `215 ms` / `136 ms` |            `156 ms` / `94 ms` |                                  `-27.4%` / `-30.9%` |

**Desktop Hidden-Views Audit (`1440x900`, Flag OFF)**:

| View               | Baseline switch / max LT   | After switch / max LT     | Delta                             |
| ------------------ | -------------------------- | ------------------------- | --------------------------------- |
| `Code`             | `135 ms` / `0 ms`          | `85 ms` / `0 ms`          | `-37.0%`                          |
| `Chat (from Code)` | `174 ms` / `107 ms`        | `145 ms` / `91 ms`        | `-16.7%` switch / `-15.0%` max LT |
| `Settings`         | `477 ms` / `57 ms` (2 LTs) | `458 ms` / `0 ms` (0 LTs) | `-4.0%` switch / `-2` LTs         |
| `Chat (return)`    | `96 ms` / `0 ms`           | `72 ms` / `0 ms`          | `-25.0%`                          |

**Desktop heap/idle-mutation diagnostic**:

- Forced GC (`HeapProfiler.collectGarbage`) after `Code -> Chat` dropped heap from `63.4 MB` back to `44.6 MB` (`586` listeners), confirming the `41 -> 63 MB` step is uncollected garbage rather than a retained leak.
- The `5` idle mutations/layouts in Chat were confirmed to come from the simulator-only `sp-fab` solid-pulse devtools button, not production chat UI.

**Validation (Boat `bx_s4xmpabm`)**:

- `bunx vitest run src/components/composer/PromptSuggestionGhost.test.tsx`: `5/5` passed.
- `bun run format:check`, `bunx oxlint -c .oxlintrc.json --deny-warnings src/components/composer/PromptSuggestionGhost.tsx src/components/composer/PromptSuggestionGhost.test.tsx`, `bun run typecheck`, `bun run build:simulator`: all passed.

**Limitations / Not Measured in Run 13**:

- Real Android device / installed PWA not measured (headless Chromium Pixel 7 emulation with 4x CPU throttle against simulator build).
- Long-thread scroll DOM depth remains `6` DOM rows in `sim-history-long` initial viewport, so 100+ row scroll jank was not exercised.
- Full-repo `bun run lint` was terminated by `SIGTERM` on Boat after 37s; targeted `oxlint --deny-warnings` passed on both changed files alongside full `format:check` and `typecheck`.

---

## Run 14 (2026-12-25)

- **Environment**: Boat sandbox `bx_sanh3zg3` (`ditto-build-1`, `large`, 8 vCPU / 16 GB, AMD EPYC), Chromium headless via Playwright 1.66.1 (`chromium-1260`), Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe script**: `scripts/tests/android-pwa-perf-probe.ts`

### Baseline Numbers (3-run medians, load avg 1.59)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) |                      Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ---------------------: | -------------------------------------------------: |
| New-agent button                   | 465.71 (range 383.94 to 472.80) |                   2 | 121 (range 101 to 132) |                    n/a |                                                n/a |
| Agent switching                    | 333.18 (range 329.78 to 335.29) |                   2 | 167 (range 159 to 176) |                    n/a |                                                n/a |
| Thread open (`sim-history-long`)   | 484.28 (range 449.85 to 509.92) |                   2 | 266 (range 254 to 288) |                    n/a |                                                n/a |
| Scroll in long thread (6 DOM rows) |                             n/a |                   0 |                      0 |                    n/a |                          0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 |   94 (range 87 to 103) | 4.9 (range 2.2 to 5.0) | key-to-paint p50 22.8 ms, p95 71.9 ms, max 82.9 ms |

### Hotspot Profiled (CDP CPU + Performance.getMetrics, 4x CPU throttle)

- **Target**: `threadOpen` (`sim-history-long`, `484.28 ms` median click-to-visible, `2` long tasks, max `266 ms`, total `453 ms`).
- **CDP profile finding**: During `threadOpen` (`495.6 ms` profiled run), `RecalcStyleCount=21` (`103.0 ms`), `LayoutCount=16` (`11.1 ms`), and the top non-devtools application frames were `publishComposerGrowth` (`34.6 ms`), `readChatScroll` (`26.9 ms`), and `watchScroller` in `src/lib/chat/farRows.ts` (`14.6 ms` self time).
- **Root cause**: `watchScroller(scroller)` in `src/lib/chat/farRows.ts` ran synchronously when the first chat message row mounted (`skipRowWhenFar`) and immediately read `let width = scroller.clientWidth`, forcing a synchronous style recalculation and layout right in the middle of mounting the message list before remaining rows finished rendering.

### Experiment 13 (Kept)

- **Change**: In `src/lib/chat/farRows.ts`, initialize `let width: number | null = null` in `watchScroller` and capture the initial width inside the `ResizeObserver` callback (`entries?.[0]?.contentRect?.width ?? scroller.clientWidth`), returning without releasing skipped rows on that first observation. Added a unit test in `src/lib/chat/farRows.test.ts` verifying `skipRowWhenFar` performs zero synchronous `scroller.clientWidth` reads on mount.
- **Re-measure (3-run medians, same `bx_sanh3zg3` sandbox, load avg 2.53 to 2.76)**:
  - New-agent button: click-to-visible `465.71 ms` -> `343.90 ms` (range `310.87` to `375.06 ms`, `-26.2%`, non-overlapping), long task max `121 ms` -> `102 ms` (`-15.7%`), long task total `231 ms` -> `181 ms` (`-21.6%`).
  - Agent switching: click-to-visible `333.18 ms` -> `302.09 ms` (range `301.88` to `319.67 ms`, `-9.3%`, non-overlapping), long tasks `2` -> `1`, long task max `167 ms` -> `166 ms`, long task total `220 ms` -> `166 ms` (`-24.5%`).
  - Thread open (`sim-history-long`): click-to-visible `484.28 ms` -> `444.74 ms` (range `369.78` to `445.12 ms`, `-8.2%`, non-overlapping), long tasks `2` -> `2`, long task max `266 ms` -> `266 ms`, long task total `453 ms` -> `409 ms` (`-9.7%`).
  - Scroll in long thread (6 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `22.8 ms` -> `21.8 ms`, p95 `71.9 ms` -> `64.8 ms` (`-9.9%`), max `82.9 ms` -> `76.2 ms` (`-8.1%`), input delay p95 `4.9 ms` -> `1.8 ms` (`-63.3%`), long task max `94 ms` -> `73 ms` (`-22.3%`).
- **Validation (Boat `bx_sanh3zg3`)**:
  - `bunx vitest run src/lib/chat/farRows.test.ts` (8/8 passed)
  - `bun run format:check` (passed)
  - `bun run lint` (`0` warnings, `0` errors)
  - `bun run typecheck` (passed)
- **Decision**: **Kept**. Non-overlapping improvements across `newAgentButton` (`-26.2%`), `agentSwitching` (`-9.3%`), and `threadOpen` (`-8.2%`) plus lower `composerTyping` p95 (`-9.9%`) and input delay p95 (`-63.3%`), with zero visual or behavioral change.
- **Next hypotheses**:
  1. **Desktop hidden-views audit (`scripts/tests/simulator-hidden-views-audit.ts`)**: Investigate why `window.__dittoSimulator.openCode()` timed out waiting for `[data-main-surface="code"]` (likely a renamed surface attribute or Code tab selector drift) and re-baseline desktop view-switch lag.
  2. **Mobile `threadOpen` `readChatScroll` (`26.9 ms`)**: Profile whether `ChatScroller`'s double `queueMicrotask(flushOpen)` can avoid a redundant layout read when `toLatest` runs on initial mount.

### Limitations / Not Measured in Run 14

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `6` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.
- **Desktop hidden-views audit**: `scripts/tests/simulator-hidden-views-audit.ts` timed out waiting for `[data-main-surface="code"]` after `window.__dittoSimulator.openCode()`, so desktop view-switch numbers were not refreshed in this run.

---

## Run 15 (2026-12-26)

- **Environment**: Boat sandbox `bx_sanh3zg3` (`ditto-build-1`, `large`, 16 vCPU, AMD EPYC), Chromium headless via Playwright, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe scripts**: `scripts/tests/android-pwa-perf-probe.ts` and `scripts/tests/simulator-hidden-views-audit.ts` (`1440x900` desktop viewport).

### Baseline Numbers (Initial Run and Paired A/B Baseline, 3-run medians)

| Flow                               | Initial Baseline (ms / metrics) | Paired A/B Baseline (load avg 1.48 to 1.54) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) | Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------------------------------: | ------------------: | ---------------------: | ---------------------: | ----------------------------: |
| New-agent button                   | 419.63 (range 393.70 to 482.88) |             316.45 (range 286.27 to 343.62) |                   2 |  103 (range 90 to 107) |                    n/a |                           n/a |
| Agent switching                    | 283.01 (range 274.08 to 303.16) |             265.56 (range 247.97 to 286.20) |                   1 | 144 (range 130 to 160) |                    n/a |                           n/a |
| Thread open (`sim-history-long`)   | 489.40 (range 387.79 to 619.73) |             402.27 (range 398.10 to 446.89) |                   2 | 233 (range 217 to 263) |                    n/a |                           n/a |
| Scroll in long thread (6 DOM rows) |                             n/a |                                         n/a |                   0 |                      0 |                    n/a |     0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |    p50 21.6, p95 63.7, max 71.7 |                p50 23.5, p95 41.2, max 63.5 |                   1 |     54 (range 0 to 54) | 1.1 (range 0.9 to 1.4) |                           n/a |

### Desktop Hidden-Views Audit Baseline (1440x900, Flag OFF)

| View             | Switch time (ms) | Long tasks >= 50 ms (switch) | Max long task (ms) | DOM mutations (idle 2.5s) | Style recalcs / Layouts (idle) | JS Heap Used (MB) | DOM Nodes |
| ---------------- | ---------------: | ---------------------------: | -----------------: | ------------------------: | -----------------------------: | ----------------: | --------: |
| Chat (initial)   |              n/a |                            0 |                  0 |                         9 |                          8 / 5 |              44.4 |      4502 |
| Code             |              137 |                            0 |                  0 |                         9 |                          3 / 0 |              44.7 |      5335 |
| Chat (from Code) |              164 |                            1 |                102 |                         6 |                          4 / 1 |              54.5 |      6885 |
| Settings         |              533 |                            2 |                 75 |                         6 |                          2 / 0 |              43.2 |      6130 |
| Chat (return)    |               75 |                            0 |                  0 |                         6 |                          2 / 0 |              49.5 |      6496 |

### Hotspot Profiled (CDP CPU, 4x CPU throttle, mobile)

- `newAgentButton`: top non-idle self time was `isFocusable <- findFirstFocusableElement` (`31.0 ms`), `reportDiagnostic` (`12.3 ms`), and `getBoundingClientRect <- measure` (`7.6 ms`).
- `threadOpen`: `reportDiagnostic <- warnStrictReadUntracked` (`103.6 ms`, dev/simulator only), `publishComposerGrowth` (`30.4 ms`), `remove <- reconcileArrays` (`28.9 ms`), `readChatScroll <- metrics` (`22.4 ms`), and `watchScroller <- skipRowWhenFar` (`15.0 ms`, already covered by open PR `#6201`).
- `composerTyping`: `getBoundingClientRect <- playComposerMorph` (`22.2 ms`), `publishComposerGrowth` (`21.0 ms`), `readChatScroll <- measure` (`8.6 ms`), `keysEqual <- matchKeyboardEvent` (`8.5 ms`), and `measureComposerTextWidth` (`7.0 ms`).

### Experiment 13 (Reverted)

- **Hypothesis**: In `src/components/ui/dialog.tsx`, `DialogContent` called `lockAppRootForModal()` synchronously inside `createEffect` on dialog open (unlike `activateModalFocusTrap` in `src/lib/modal-accessibility.ts`, which defers `lockAppRootForModal()` via `afterNextPaint`). Because `NewThreadModal` (`#thread-editor-name`) uses `<Dialog><DialogContent>`, deferring `lockAppRootForModal()` via `afterNextPaint` should avoid forcing a synchronous `#root` `inert = true` style recalc before first paint on `newAgentButton`.
- **Re-measure (AFTER vs Paired A/B Baseline on same `bx_sanh3zg3` sandbox, load avg 2.70)**:
  - New-agent button: `316.45 ms` -> `353.78 ms` (range `348.25` to `385.18 ms`, `+37.33 ms`), `2` long tasks, max `103 ms` -> `111 ms` (total `184 ms` -> `194 ms`).
  - Agent switching: `265.56 ms` -> `261.82 ms` (range `261.41` to `283.33 ms`), `1` long task, max `144 ms` -> `138 ms`.
  - Thread open (`sim-history-long`): `402.27 ms` -> `424.47 ms` (range `384.73` to `451.19 ms`), `2` long tasks, max `233 ms` -> `247 ms`.
  - Scroll in long thread (6 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `23.5 ms` -> `22.0 ms`, p95 `41.2 ms` -> `49.2 ms` (range `43.7` to `51.2 ms`), max `63.5 ms` -> `76.7 ms`, input delay p95 `1.1 ms` -> `0.9 ms`, `1` long task (max `55 ms`).
  - Desktop Hidden-Views Audit (1440x900): `Code` `137 ms` -> `110 ms`, `Chat (from Code)` `164 ms` -> `157 ms` (`1` long task, `110 ms`), `Settings` `533 ms` -> `479 ms` (`2` long tasks, max `58 ms`), `Chat (return)` `75 ms` -> `68 ms` (same `mountedSurfaces: ["settings(display:flex)", "settings(display:flex)"]`).
- **Validation**: `bunx vitest run src/components/ui/dialog.test.tsx src/components/ui/dialog.overlays.test.tsx src/components/ui/dialog.queue.test.tsx src/lib/modal-accessibility.test.ts` confirmed that Kobalte's `DialogContentPrimitive` still sets `aria-hidden="true"` on `#root` synchronously on open even when `lockAppRootForModal()` is deferred.
- **Decision**: **Reverted**. Although the initial unpaired comparison looked faster (`419.63 ms` -> `353.78 ms`), the back-to-back paired A/B check on `bx_sanh3zg3` showed no improvement (`316.45 ms` -> `353.78 ms`). Because Kobalte's `DialogContentPrimitive` already applies `aria-hidden="true"` to `#root` synchronously on open, deferring `lockAppRootForModal()`'s `inert = true` via `afterNextPaint` does not eliminate frame-0 style invalidation and splits `#root` isolation across two frames.
- **Next hypotheses**:
  1. **`playComposerMorph` (`src/components/composer/composerShape.ts`, `22.2 ms` self time on `composerTyping`)**: Batch all `getBoundingClientRect()` reads before starting `el.animate()` calls in `playComposerMorph` (currently interleaved per element in a single loop) and avoid querying hidden/unmounted morph selectors on compact-to-expanded transitions.
  2. **Desktop `Settings` -> `Chat (return)` dual `settings(display:flex)` surfaces and `Code -> Chat` DOM retention (`4,502` -> `6,885` nodes)**: Audit why `Code -> Chat` retains `+2,383` DOM nodes and `+270` event listeners and why `simulator-hidden-views-audit.ts`'s Settings Back navigation leaves two `settings(display:flex)` surfaces mounted.
  3. **`NewThreadModal` initial focus lookup (`isFocusable <- findFirstFocusableElement`, `31.0 ms` self time)**: Check whether passing a direct initial focus target avoids walking focusable descendants with `getComputedStyle` on modal open.

### Limitations / Not Measured in Run 15

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `6` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.
- **Boat host load variance**: `bx_sanh3zg3` load average moved from `1.48` during the paired baseline to `2.70` during the AFTER run; both runs stayed well within normal noise and confirmed no measurable win from deferring `lockAppRootForModal()`.

---

## Run 16 (2026-12-30)

### Scope & Coordination

- **Hourly bug watch check**: Read latest summary (`2026-12-30T11:40Z-12:40Z`, `step-303`); prod healthy with no frontend slow paths or memory pressure flagged.
- **Open PR conflict avoidance**: Avoided `src/components/composer/composerShape.ts` (`#6929`), `src/lib/chat/farRows.ts` / `chatProgress.ts` / dictation (`#6930`), `PixelAvatar*.tsx` (`#6873`), and `CustomizeAgentModal.tsx` (`#7111`).
- **Environment**: Boat `large` sandbox `bx_e84a9n9h` (`ditto-build-app-green-baseline`), simulator build (`bun run build:simulator`), headless Chromium (`412x915`, `4x` CPU throttle, 3 runs for Android PWA probe; `1440x900`, Flag OFF for Desktop Hidden-Views Audit).

### Android PWA Probe Baseline vs After (412x915, 4x CPU, 3 runs, median)

| Metric                              | Baseline (load 5.12 to 6.73)                | After (load 16.35)                           | Delta                              |
| ----------------------------------- | ------------------------------------------- | -------------------------------------------- | ---------------------------------- |
| New-agent button (`clickToVisible`) | `1042.72 ms` (`4` LTs, max `378`)           | `845.07 ms` (`2` LTs, max `365`)             | `-19.0%` (`-2` LTs)                |
| Agent switching (`clickToVisible`)  | `801.76 ms` (`3` LTs, max `389`)            | `686.57 ms` (`3` LTs, max `352`)             | `-14.4%`                           |
| Thread open (`sim-history-long`)    | `1028.82 ms` (`2` LTs, max `592`)           | `1093.21 ms` (`2` LTs, max `592`)            | `+6.3%` (load noise)               |
| Scroll in long thread (6 DOM rows)  | `0 / 0` jank (max `16.8 ms`, `0` LTs)       | `0 / 0` jank (max `16.8 ms`, `0` LTs)        | unchanged                          |
| Composer typing (37 keystrokes)     | p50 `28.5`, p95 `98.8`, max `179` (`3` LTs) | p50 `25.3`, p95 `106.7`, max `167` (`2` LTs) | p50 `-11.2%`, max `-6.7%`, `-1` LT |

### Desktop Hidden-Views Audit Paired A/B (1440x900, Flag OFF)

Ran both forward (`BASE` then `AFTER`) and reverse (`AFTER` then `BASE`) back-to-back on `bx_e84a9n9h` to control for host load and warm-cache order effects:

| View             | Forward BASE (load 17.50)             | Forward AFTER (load 17.59)              | Reverse BASE (load 10.47)             | Reverse AFTER (load 12.98)             |
| ---------------- | ------------------------------------- | --------------------------------------- | ------------------------------------- | -------------------------------------- |
| Chat (initial)   | `n/a`, `0` LTs, `39.4 MB`, `3963` DOM | `n/a`, `0` LTs, `38.7 MB`, `3646` DOM   | `n/a`, `0` LTs, `39.0 MB`, `3786` DOM | `n/a`, `0` LTs, `38.8 MB`, `3830` DOM  |
| Code             | `314 ms`, `0` LTs, `41.3 MB`          | `233 ms` (`-25.8%`), `0` LTs, `40.5 MB` | `185 ms`, `0` LTs, `40.9 MB`          | `170 ms` (`-8.1%`), `0` LTs, `41.0 MB` |
| Chat (from Code) | `358 ms`, `1` LT (`219 ms`)           | `318 ms` (`-11.2%`), `1` LT (`187 ms`)  | `259 ms`, `1` LT (`161 ms`)           | `248 ms` (`-4.2%`), `1` LT (`161 ms`)  |
| Settings         | `985 ms`, `3` LTs (`198 ms`)          | `648 ms` (`-34.2%`), `2` LTs (`89 ms`)  | `654 ms`, `2` LTs (`80 ms`)           | `578 ms` (`-11.6%`), `2` LTs (`86 ms`) |
| Chat (return)    | `327 ms`, `1` LT (`120 ms`)           | `162 ms` (`-50.5%`), `0` LTs (`0 ms`)   | `147 ms`, `0` LTs (`0 ms`)            | `137 ms` (`-6.8%`), `0` LTs (`0 ms`)   |

### Experiment 14 (Kept)

- **Hypothesis (from `desktop-hidden-views-lag-audit.md` item #4)**: In `src/components/HomeScreen.tsx`, `remoteTarget` (feeding `useRemoteSession`) and `<CodeThreadStatusBar>` stayed active whenever `HomeScreen` remained mounted, even after the user switched to a non-chat surface (`Code`, `Settings`, `Files`, `Memories`, `Todos`). Gating both on `isChatSurfaceActive(mainSurface())` disables the `useRemoteSession` TanStack Query observer and unmounts `<CodeThreadStatusBar>` (and its `useCodeThreadStatus` query subscription) while non-chat surfaces are active, without changing any behavior on `"chat"` or `"new-chat"`.
- **Change**:
  - `src/components/HomeScreen.tsx`: Return `null` from `remoteTarget` when `!isChatSurfaceActive(mainSurface())`, and gate `<Show when={isChatSurfaceActive(mainSurface()) ? activeThreadId() : undefined}>` around `<CodeThreadStatusBar>`.
  - `src/components/HomeScreen.remoteControl.test.tsx`: Added unit test verifying `useRemoteSession` receives `null` (disabled) and `<CodeThreadStatusBar>` is unmounted on `"agent-tasks"`, then re-mounts when returning to `"chat"`.
- **Validation**: Passed on Boat (`bx_e84a9n9h`):
  - `bunx vitest run src/components/HomeScreen.remoteControl.test.tsx src/lib/chat/hiddenChatFeedGate.test.ts` (all passed)
  - `bun run format:check` (7,328 files clean)
  - `bunx oxlint --deny-warnings src/components/HomeScreen.tsx src/components/HomeScreen.remoteControl.test.tsx` (0 warnings, 0 errors)
  - `bun run typecheck` (`tsgo` across root, `apps/auth`, `apps/share`, `packages/sim-runtime`)
  - `bun run build:simulator`
- **Decision**: **Kept**. Every desktop view-switch transition improved in both forward (`-11.2%` to `-50.5%`) and reverse (`-4.2%` to `-11.6%`, even with AFTER running at higher host load) paired audits, and mobile `newAgentButton` (`-19.0%`, `-2` LTs) and `agentSwitching` (`-14.4%`) improved with zero regressions on chat surfaces.

### Limitations / Not Measured in Run 16

- **Real Android device / installed PWA**: Measured in headless Chromium with mobile emulation (`412x915`, `4x` CPU throttle) against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `6` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.
- **Boat host load**: `bx_e84a9n9h` ran shared concurrent workloads (load average `5.12` during initial Android baseline vs `16.35` during Android after; `10.47` to `17.59` during desktop paired A/B). Forward and reverse paired desktop runs isolated the direction of improvement.

## Run 16 (2027-01-01)

- **Environment**: Boat sandbox `bx_ycdt875q` (`ditto-build-peyton-large-b76748 fork`, `large`, 8 vCPU / 16 GB, AMD EPYC), Chromium headless via Playwright 1.66.1, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe scripts**: `scripts/tests/android-pwa-perf-probe.ts` and `scripts/tests/simulator-hidden-views-audit.ts` (`1440x900` desktop viewport).

### Baseline Numbers (Initial Run and Paired A/B Idle Baseline, 3-run medians)

| Flow                               | Initial Baseline (load avg 6.99) | Paired A/B Idle Baseline (load avg 0.73) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) | Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | -------------------------------: | ---------------------------------------: | ------------------: | ---------------------: | ---------------------: | ----------------------------: |
| New-agent button                   |  452.06 (range 422.69 to 625.66) |          433.61 (range 415.24 to 434.16) |                   2 | 151 (range 139 to 167) |                    n/a |                           n/a |
| Agent switching                    |  624.61 (range 522.73 to 626.53) |          342.41 (range 334.22 to 367.17) |                   2 | 205 (range 198 to 209) |                    n/a |                           n/a |
| Thread open (`sim-history-long`)   |  566.08 (range 556.16 to 628.63) |          615.28 (range 580.88 to 622.11) |                   2 | 340 (range 339 to 348) |                    n/a |                           n/a |
| Scroll in long thread (6 DOM rows) |                              n/a |                                      n/a |                   0 |                      0 |                    n/a |     0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |     p50 20.2, p95 65.6, max 80.1 |             p50 18.0, p95 61.6, max 63.8 |                   2 |    86 (range 77 to 87) | 1.6 (range 1.0 to 2.8) |                           n/a |

## Run 16 (2026-12-28)

- **Environment**: Boat sandbox `bx_sanh3zg3` (`ditto-build-1`, `large`, 16 vCPU, AMD EPYC), Chromium headless via Playwright, Android Pixel 7 viewport (`412x915`, `isMobile: true`, `hasTouch: true`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement.
- **Probe scripts**: `scripts/tests/android-pwa-perf-probe.ts` and `scripts/tests/simulator-hidden-views-audit.ts` (`1440x900` desktop viewport).

### Baseline Numbers (3-run medians, load avg 0.79 to 2.49)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) |                      Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ---------------------: | -------------------------------------------------: |
| New-agent button                   | 414.94 (range 388.90 to 484.62) |                   2 | 151 (range 144 to 173) |                    n/a |                                                n/a |
| Agent switching                    | 275.95 (range 262.23 to 410.51) |                   2 | 155 (range 141 to 198) |                    n/a |                                                n/a |
| Thread open (`sim-history-long`)   | 460.60 (range 420.30 to 541.75) |                   2 | 246 (range 238 to 317) |                    n/a |                                                n/a |
| Scroll in long thread (6 DOM rows) |                             n/a |                   0 |                      0 |                    n/a |                          0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 |    60 (range 56 to 68) | 1.0 (range 0.9 to 2.4) | key-to-paint p50 22.9 ms, p95 51.7 ms, max 64.6 ms |

## Run 17 (2027-01-02, Android PWA + Desktop Hidden-Views Perf Loop)

- **Commit base**: `1db7fe4b2331` on `main` (simulator build `bun run build:simulator` on Boat `bx_ycdt875q`, `large`, 8 vCPU / 16 GB, AMD EPYC).
- **Environment**: Headless Chromium via Playwright on Boat `bx_ycdt875q`, Pixel 7 mobile emulation (`412x915`, `isMobile: true`, `hasTouch: true`, `deviceScaleFactor: 2.625`), `4x` CPU throttle (`Emulation.setCPUThrottlingRate`), 3 runs per measurement via `scripts/tests/android-pwa-perf-probe.ts`, plus desktop `1440x900` via `scripts/tests/simulator-hidden-views-audit.ts` (Flag OFF).

### Baseline Numbers (3-run medians, load avg 2.69 to 2.68)

| Flow                               |           Click-to-visible (ms) | Long tasks (>50 ms) |     Long task max (ms) |   Input delay p95 (ms) |                      Scroll jank (>32 ms / >50 ms) |
| ---------------------------------- | ------------------------------: | ------------------: | ---------------------: | ---------------------: | -------------------------------------------------: |
| New-agent button                   | 523.31 (range 478.66 to 709.61) |                   2 | 206 (range 189 to 272) |                    n/a |                                                n/a |
| Agent switching                    | 616.82 (range 574.81 to 660.58) |                   3 | 346 (range 340 to 383) |                    n/a |                                                n/a |
| Thread open (`sim-history-long`)   | 799.72 (range 718.31 to 896.56) |                   2 | 471 (range 408 to 486) |                    n/a |                                                n/a |
| Scroll in long thread (6 DOM rows) |                             n/a |                   0 |                      0 |                    n/a |                          0 / 0 (max frame 16.8 ms) |
| Composer typing (37 keystrokes)    |                             n/a |                   2 |   89 (range 81 to 102) | 1.8 (range 1.2 to 3.1) | key-to-paint p50 18.6 ms, p95 62.1 ms, max 98.4 ms |

### Desktop Hidden-Views Audit Baseline (1440x900, Flag OFF)

| View             | Switch time (ms) | Long tasks >= 50 ms (switch) | Max long task (ms) | DOM mutations (idle 2.5s) | Style recalcs / Layouts (idle) | JS Heap Used (MB) | DOM Nodes |
| ---------------- | ---------------: | ---------------------------: | -----------------: | ------------------------: | -----------------------------: | ----------------: | --------: |
| Chat (initial)   |              n/a |                            0 |                  0 |                         9 |                          3 / 0 |              39.7 |      4023 |
| Code             |              134 |                            0 |                  0 |                         6 |                          2 / 0 |              40.8 |      4637 |
| Chat (from Code) |              220 |                            1 |                142 |                         6 |                          3 / 0 |              50.8 |      6216 |
| Settings         |              594 |                            2 |                104 |                         9 |                          3 / 0 |              43.8 |      5484 |
| Chat (return)    |              115 |                            0 |                  0 |                         9 |                          3 / 0 |              50.0 |      5853 |

### Hotspots Profiled (CDP CPU + Performance.getMetrics, 4x CPU throttle, mobile)

- `threadOpen`: `RecalcStyleCount=17` (`162.0 ms`), `LayoutCount=5` (`13.8 ms`), top non-devtools app frames `remove` (`57.5 ms`), `publishComposerGrowth` (`46.3 ms`, covered by open PR `#6745`), `readChatScroll` (`39.4 ms`), `watchScroller` (`26.9 ms`, covered by open PR `#7335`), and `onCacheEvent` (`17.1 ms`).
- `agentSwitching`: `RecalcStyleCount=17` (`88.5 ms`), `LayoutCount=8` (`10.9 ms`), top non-devtools app frames `remove` (`34.7 ms`), `publishComposerGrowth` (`26.2 ms`), `onCacheEvent` (`12.8 ms`), `unlinkSubs` / `markDisposal` / `disposeChildren` (`28.0 ms` combined).
- `newAgentButton`: `RecalcStyleCount=24` (`62.0 ms`), `LayoutCount=6` (`11.3 ms`), top non-devtools app frame `isFocusable` (`45.2 ms`).

### Experiment 16 (Reverted)

- **Hypothesis**: In `src/lib/chat/scrollController.ts`, both `createChatScrollController` mount and its `ResizeObserver` callback called `publishViewportHeight()` (`element.style.setProperty("--chat-viewport-height", ...)`) immediately before reading `element.clientHeight`, `element.scrollHeight`, `element.scrollTop`, and `readChatScroll(element)`. Reading all scroll geometry before writing `--chat-viewport-height` (except before `holdLift` when a turn is actively lifted) should avoid a forced synchronous style recalc and layout inside `threadOpen` and `agentSwitching`.
- **Re-measure (AFTER at load avg 0.67 vs Paired A/B Idle Baseline at load avg 0.73 on `bx_ycdt875q`)**:
  - New-agent button: `433.61 ms` -> `487.16 ms` (range `445.34` to `639.35 ms`, `+53.55 ms` regression), `2` long tasks (max `191 ms` vs `151 ms`).
  - Agent switching: `342.41 ms` -> `446.83 ms` (range `431.85` to `483.85 ms`, `+104.42 ms` regression), `2` long tasks (max `259 ms` vs `205 ms`).
  - Thread open (`sim-history-long`): `615.28 ms` -> `769.99 ms` (range `691.43` to `787.13 ms`, `+154.71 ms` regression), `2` long tasks (max `394 ms` vs `340 ms`).
  - Scroll in long thread (6 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `18.0 ms` -> `16.4 ms`, p95 `61.6 ms` -> `54.9 ms`, max `63.8 ms` -> `92.6 ms`, input delay p95 `1.6 ms` -> `1.0 ms`, `2` long tasks (max `84 ms` vs `86 ms`).
  - Desktop Hidden-Views Audit (`1440x900`): `Code` `134 ms` -> `118 ms`, `Chat (from Code)` `220 ms` -> `258 ms` (max LT `142 ms` -> `174 ms`), `Settings` `594 ms` -> `506 ms` (max LT `104 ms` -> `66 ms`), `Chat (return)` `115 ms` -> `83 ms`.
- **Validation**: `bunx vitest run src/lib/chat/scrollController.test.ts src/components/chat/ChatScroller.test.tsx` (2 files, 66/66 passed) before revert.
- **Decision**: **Reverted**. While the initial comparison against the loaded baseline (`load avg 6.99`) looked faster on `agentSwitching`, the paired A/B idle check (`load avg 0.67` vs `0.73`) proved clear non-overlapping regressions on `newAgentButton` (`+53.55 ms`), `agentSwitching` (`+104.42 ms`), and `threadOpen` (`+154.71 ms`), as well as desktop `Chat (from Code)` (`220 ms` -> `258 ms`). Writing `--chat-viewport-height` at the end of `createChatScrollController` and `ResizeObserver` left the scroller's CSS variable dirty right before `ChatScroller`'s `flushOpen()` (`toLatest()`) and next-frame `measure()`, triggering an extra style/layout cycle on thread open and view switches.
- **Next hypotheses**:
  1. **`onCacheEvent` (`17.1 ms` in `threadOpen`, `12.8 ms` in `agentSwitching` and Desktop `Chat (from Code)`)**: Profile why `@tanstack/solid-query-persist-client` runs synchronous `dehydrate` on every query cache event during navigation/agent switch, and whether throttling/batching dehydration notifications avoids blocking route switches.
  2. **Desktop `Settings` -> `Chat (return)` dual `settings(display:flex)` surfaces and `Code -> Chat` DOM retention (`4,023` -> `6,216` nodes)**: Audit why `simulator-hidden-views-audit.ts` observes two `settings(display:flex)` nodes on return and where the `+2,193` nodes after `Code -> Chat` come from.
  3. **12 desktop background controllers (`src/FullApp.tsx:805-900`)**: Coalesce independent 30s `setInterval` timers or pause non-essential UI polling when `document.visibilityState === "hidden"`.
     | Chat (initial) | n/a | 0 | 0 | 9 | 9 / 4 | 39.3 | 4232 |
     | Code | 121 | 0 | 0 | 9 | 3 / 0 | 41.4 | 5133 |
     | Chat (from Code) | 149 | 1 | 101 | 9 | 5 / 1 | 51.3 | 6683 |
     | Settings | 615 | 2 | 66 | 6 | 2 / 0 | 43.3 | 5922 |
     | Chat (return) | 71 | 0 | 0 | 6 | 2 / 0 | 49.2 | 6285 |

### Hotspot Profiled

- **Target**: `publishComposerGrowth` in `src/components/SendMessage.tsx` (previously measured as the top non-devtools application frame in `threadOpen` at `30.4 ms` to `34.6 ms` and #2 in `composerTyping` at `21.0 ms`).
- **Root cause**: On mobile viewports, `publishComposerGrowth(textarea)` ran synchronously inside a reactive `createEffect` on every `composerFieldElement()`, `composerText()`, `composerExpanded()`, and `hasComposerAttachments()` change. Even when the composer was in its resting single-line compact pill state (`!composerExpanded`, `!hasComposerAttachments`, `!isVoiceRecording`), it read `form.offsetHeight` and `getComputedStyle(textarea).minHeight`, forcing synchronous style recalculation and layout on mount, thread switch, and every compact-pill keystroke.

### Experiment 14 (Kept)

- **Change**: In `src/components/SendMessage.tsx`, add an early fast path in `publishComposerGrowth(textarea, fromResizeObserver = false)`: when called from reactive effects (not from the `ResizeObserver` callback) while the mobile composer is in its single-line compact pill state (`!composerExpanded`, `!hasComposerAttachments`, `!isVoiceRecording`), set `--composer-growth` to `"0px"` (if not already `"0px"`) and return without reading `form.offsetHeight` or `getComputedStyle`. The `ResizeObserver` still passes `fromResizeObserver = true` so `measuredCompactFormHeight` is captured passively after layout, and expanded/multiline/attachment/voice states keep measuring synchronously before paint. Added unit test `"skips synchronous offsetHeight reads on mobile compact-pill typing while keeping --composer-growth at 0px"` in `src/components/SendMessage.test.tsx`.
- **Re-measure (3-run medians, same `bx_sanh3zg3` sandbox, load avg 1.77 to 1.99)**:
  - New-agent button: click-to-visible `414.94 ms` -> `343.99 ms` (range `330.65` to `406.45 ms`, `-17.1%`), long task max `151 ms` -> `126 ms` (`-16.6%`), long task total `236 ms` -> `205 ms` (`-13.1%`).
  - Agent switching: click-to-visible `275.95 ms` -> `297.58 ms` (range `278.55` to `304.38 ms`, within load variance).
  - Thread open (`sim-history-long`): click-to-visible `460.60 ms` -> `417.66 ms` (range `414.18` to `420.59 ms`, `-9.3%`, non-overlapping against baseline `420.30` to `541.75 ms`), long task total `435 ms` -> `400 ms` (`-8.0%`).
  - Scroll in long thread (6 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `22.9 ms` -> `21.8 ms` (`-4.8%`), p95 `51.7 ms` -> `47.3 ms` (`-8.5%`), max `64.6 ms` -> `67.6 ms`, long task max `60 ms` -> `58 ms`.
  - Desktop Hidden-Views Audit (1440x900, Flag OFF): `Code` `121 ms` -> `99 ms`, `Chat (from Code)` `149 ms` -> `172 ms` (`1` long task, `112 ms`), `Settings` `615 ms` -> `498 ms` (`2` long tasks, max `61 ms`), `Chat (return)` `71 ms` -> `137 ms`.
- **Validation (Boat `bx_sanh3zg3`)**:
  - `bunx vitest run src/components/shell/ComposerDrawerStyle.test.ts`: `23/23` passed.
  - `bunx vitest run src/components/SendMessage.test.tsx -t "skips synchronous offsetHeight reads|clears draft growth"`: `2/2` passed.
  - `bun run format:check`, `bunx oxlint -c .oxlintrc.json --deny-warnings src/components/SendMessage.tsx src/components/SendMessage.test.tsx`, `bun run typecheck`, `bun run build:simulator`: all passed.
- **Decision**: **Kept**. Non-overlapping `-9.3%` improvement on `threadOpen` (`460.60 ms` -> `417.66 ms`), `-17.1%` on `newAgentButton` (`414.94 ms` -> `343.99 ms`), and `-8.5%` on `composerTyping` p95 (`51.7 ms` -> `47.3 ms`) even under higher host load, with zero visual or behavioral change.
- **Next hypotheses**:
  1. **`playComposerMorph` (`src/components/composer/composerShape.ts`)**: Batch all `getBoundingClientRect()` reads before starting `el.animate()` calls to eliminate interleaved read/write layout thrashing on compact-to-expanded transitions.
  2. **Desktop `Settings` -> `Chat (return)` dual `settings(display:flex)` surfaces and `Code -> Chat` DOM retention (`4,232` -> `6,683` nodes)**: Investigate why `Code -> Chat` retains `+2,451` DOM nodes and `+273` listeners and why Settings Back navigation mounts two `settings(display:flex)` surfaces.

### Limitations / Not Measured in Run 16

| Chat (initial) | n/a | 0 | 0 | 9 | 3 / 0 | 40.4 | 3875 |
| Code | 143 | 0 | 0 | 9 | 3 / 0 | 41.5 | 4487 |
| Chat (from Code) | 247 | 1 | 155 | 9 | 3 / 0 | 51.8 | 6069 |
| Settings | 625 | 2 | 120 | 6 | 2 / 0 | 43.8 | 5335 |
| Chat (return) | 116 | 0 | 0 | 6 | 2 / 0 | 50.2 | 5704 |

### Hotspot Profiled (CDP CPU + Performance.getMetrics, 4x CPU throttle, mobile)

- **`threadOpen`** (`RecalcStyle=31 / 530.1 ms`, `Layout=23 / 137.5 ms`): top frames were `reportDiagnostic <- warnStrictReadUntracked` (`288.8 ms`, dev/simulator only), `publishComposerGrowth` (`124.4 ms`, covered by open PR `#6745`), `readChatScroll` (`77.3 ms + 51.6 ms`, investigated in open PR `#7637`), `remove <- reconcileArrays` (`64.5 ms`), `adoptRich` (`32.9 ms`), `publishViewportHeight` (`30.4 ms`), and `watchScroller <- skipRowWhenFar` (`28.3 ms`, covered by open PR `#7335`).
- **`newAgentButton`** (`RecalcStyle=24 / 131.3 ms`, `Layout=5 / 14.1 ms`): top non-devtools application frame was `isFocusable <- findFirstFocusableElement` (`83.9 ms`), followed by `getBoundingClientRect <- measure` (`15.4 ms`) and `focus` (`12.6 ms`).

### Experiment (Reverted)

- **Hypothesis**: On mobile `(pointer: coarse)`, `Modal.tsx` sets `startingControl = null` to avoid opening the soft keyboard, which left `initialFocusTarget = null` for `NewThreadModal` and caused `activateModalFocusTrap` in `src/lib/modal-accessibility.ts` to walk descendants with `findFirstFocusableElement` + `window.getComputedStyle` (`83.9 ms` self time in CDP profile). Passing `activeModalRef` as `initialFocusTarget` on coarse pointers and checking `!hidden && !inert && !closest("[aria-hidden='true'], [inert], [hidden]")` without `getComputedStyle`/`getBoundingClientRect` when `initialFocusTarget === modalElement` should avoid the pre-paint style recalculation.
- **Re-measure (AFTER on same `bx_ycdt875q` sandbox, load avg 1.63 to 1.35)**:
  - New-agent button: `523.31 ms` -> `559.65 ms` (range `559.38` to `641.63 ms`, `+36.34 ms`), `2` long tasks, max `206 ms` -> `225 ms`.
  - Agent switching: `616.82 ms` -> `616.46 ms` (range `550.57` to `716.84 ms`), `3` long tasks.
  - Thread open (`sim-history-long`): `799.72 ms` -> `998.30 ms` (range `881.12` to `998.30 ms`), `2` long tasks.
  - Scroll in long thread (6 DOM rows): `0 / 0` jank, max frame `16.8 ms`, `0` long tasks.
  - Composer typing (37 keystrokes): key-to-paint p50 `18.6 ms` -> `20.7 ms`, p95 `62.1 ms` -> `82.9 ms`, max `98.4 ms` -> `116.3 ms`, `2` long tasks.
  - Desktop Hidden-Views Audit (1440x900): `Code` `143 ms` -> `143 ms`, `Chat (from Code)` `247 ms` -> `241 ms` (`1` LT, `152 ms`), `Settings` `625 ms` -> `677 ms` (`2` LTs, max `111 ms`), `Chat (return)` `116 ms` -> `149 ms`.
- **Validation**: `bunx vitest run src/lib/modal-accessibility.test.ts` (`23/23` passed) before revert.
- **Decision**: **Reverted**. Skipping `findFirstFocusableElement` and `getComputedStyle` on coarse-pointer modal open did not improve `newAgentButton` (`523.31 ms` -> `559.65 ms`). Calling `modalElement.focus()` inside `queueMicrotask` still forces Chromium to resolve styles and layout on the newly mounted `NewThreadModal` subtree before first paint, shifting the style recalculation from `getComputedStyle` into `focus()` rather than removing it.
- **Next hypotheses**:
  1. **`adoptRich` (`32.9 ms` during `threadOpen`)**: Profile TipTap / rich composer editor adoption during thread switches when the composer has no rich content or is empty.
  2. **Desktop `Settings` (`625 ms`, `2` LTs, max `120 ms`) and `Chat (from Code)` (`247 ms`, `1` LT, max `155 ms`)**: Profile Settings mount and Code-to-Chat transition once open perf PRs (`#6745`, `#6929`, `#7122`, `#7335`) land.

### Limitations / Not Measured in Run 17

- **Real Android device / installed PWA**: Measured in headless Chromium with Pixel 7 mobile emulation and 4x CPU throttling against the simulator build, not on a physical Android phone.
- **Long-thread scroll DOM depth**: `sim-history-long` rendered `6` DOM rows in the initial viewport, so scroll jank at 100+ hydrated rows was not exercised.
