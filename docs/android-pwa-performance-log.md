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
