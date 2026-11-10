# DITTO-2490 startup performance: protocol and results

Jira: [DITTO-2490](https://omniaura-team.atlassian.net/browse/DITTO-2490).
Measured 2026-11-07 against the shared QA backend (`staging-api.heyditto.ai`,
backend `07244d7`) with this PR's minted `pr3945-hero` test account. No
production account was used and no message was sent.

Probes: [`scripts/tests/native-ios-perf/`](../../scripts/tests/native-ios-perf/README.md).

## Environments

| Environment   | What ran                                                                                                                                                                   | Driven by                                                     | Instrumented by                                                                                  |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| iOS simulator | The real `App` scheme (Capacitor, Debug, unsigned, `ai.heyditto.assistant`) with the `vite build --mode capacitor` bundle, on a booted iPhone 17 Pro, iOS 26.5, Xcode 27.2 | `xcrun simctl launch/terminate`; Maestro (XCTest) for sign-in | WebKit inspector on the app's WKWebView via `ios_webkit_debug_proxy`; in-page sampler            |
| Chrome        | This PR's hosted preview (Firebase), `channel: "chrome"`, headless, 1440×900                                                                                               | Playwright                                                    | In-page sampler, Long Tasks API, V8 CPU profile symbolized with an identical `--sourcemap` build |

A locally served build cannot be used for Chrome numbers: the QA backend's
CORS policy rejects `localhost`, so every API call fails and the page measured
is not the real app. All Chrome numbers below come from the hosted preview,
where 2 of ~500 API calls failed across all samples.

## Definitions and conditions

- **Composer usable**: the visible Home or chat composer is enabled, on screen
  and the topmost element at its centre. Times are from navigation start.
- **Cold**: iOS terminates and relaunches the process (WebView data kept);
  Chrome clears the HTTP cache, Cache Storage and the service worker, keeping
  the signed-in session. **Warm**: iOS backgrounds the app for 8 s and
  foregrounds it; Chrome reloads with every cache warm.
- Chrome runs at `Emulation.setCPUThrottlingRate` 4×. The simulator runs on the
  Mac's CPU with no throttle, so its CPU-bound costs are far smaller than on a
  phone.
- 12 samples per condition and build. Medians with IQR; p-values are
  two-sided permutation tests on the difference of medians (10,000 shuffles).
  No percentile beyond the IQR is claimed at this sample size.

## Baseline findings (main @ 82b7761)

1. **iOS cold start** (12 samples): `simctl launch` to WKWebView navigation
   start 898–941 ms; first contentful paint 103–114 ms; composer usable median
   ~590 ms after navigation start (10 of 12 between 559 and 645 ms). Every
   launch shows one 50–96 ms main-thread stall (animation-frame gap) at
   ~500–700 ms, just before the composer becomes usable.
2. **iOS warm resume** (12 samples): visible 197–379 ms after the foreground
   command, composer usable ~15 ms later, no frame gaps. Each resume issues
   25–35 API requests in 4 s, including identical-URL duplicates:
   `agent/jobs?limit=50` from both `NativeNotificationsController` and
   `useAgentJobsList` (different query keys, same URL) plus `running`/`pending`
   variants. This is wasted network work; it did not delay the composer.
3. **Chrome cold start** is main-thread bound: ~0.8 s of long tasks before the
   composer is usable at 4×, the largest ~450 ms. The CPU profile attributes it
   largely to module evaluation of `FullApp`'s static import graph (173 chunks,
   5.6 MB uncompressed), including ~189 ms in Zod schema construction spread
   over 25+ modules.
4. **~300 KiB of simulator mock code ships in production** (source-map attribution; the fix shrinks `FullApp` by 313,908 bytes). `FullApp` imported
   the simulator installers statically; each returned early outside the
   simulator, but the imports bundled the mock API, fixtures and route tables
   into the production `FullApp` chunk on web and iOS alike.

## Change in this PR

`FullApp` now imports one `installSimulatorHooks` entry point, which
`vite.config.ts` aliases to a no-op in every non-simulator build. Simulator
builds keep the synchronous installers. `FullApp` chunk: 1,763,389 → 1,449,481
bytes (identical in the web and iOS builds); total JS −311 KiB. Regression test:
`src/simulator/installSimulator.config.test.ts` (fails on the unfixed code).

## Before / after

### Chrome, hosted PR preview, 4× CPU (before `e048a3f`, after `5145d2f`, run sequentially)

| Metric                   | Cold before | Cold after | Δ, p          | Warm before | Warm after | Δ, p          |
| ------------------------ | ----------- | ---------- | ------------- | ----------- | ---------- | ------------- |
| Composer usable          | 1348 ms     | 1268 ms    | −80 ms, 0.381 | 784 ms      | 759 ms     | −24 ms, 0.257 |
| Shell visible            | 1003 ms     | 925 ms     | −78 ms, 0.128 | 481 ms      | 476 ms     | −5 ms, 0.657  |
| Long tasks before usable | 816 ms      | 772 ms     | −44 ms, 0.056 | 476 ms      | 472 ms     | −4 ms, 0.679  |
| Largest long task        | 452 ms      | 416 ms     | −36 ms, 0.002 | 236 ms      | 228 ms     | −8 ms, 0.097  |

A second, interleaved A/B of the same two builds served from `localhost`
(where API calls fail identically for both) gave cold largest long task
−24 ms (p 0.027) and cold composer usable −38 ms (p 0.035); warm unchanged.

### iOS simulator, real app, cold launch (interleaved installs of both builds)

| Metric                           | Before | After  | Δ, p         |
| -------------------------------- | ------ | ------ | ------------ |
| Composer usable (from nav start) | 592 ms | 595 ms | +4 ms, 0.949 |
| Shell visible (upper bound)      | 344 ms | 338 ms | −6 ms, 0.032 |
| `simctl launch` → nav start      | 948 ms | 948 ms | 0 ms, 1.000  |

## What this does and does not show

- **Removed measurable work:** yes — 307 KiB less JavaScript parsed and
  evaluated on every cold start; the largest cold-start long task in Chrome is
  shorter (−36 ms, p 0.002 on the hosted preview; −24 ms, p 0.027 locally).
- **Improved measured latency:** not established. Cold composer-usable medians
  moved in the right direction in Chrome but the hosted result is not
  significant (network variance from cleared caches); warm loads and the iOS
  simulator show no measurable change.
- **Not measured:** agent/external chat directory loading, chat-to-chat
  navigation and transcript scrolling. The minted test accounts have no custom
  agents, no connected chats and an empty main chat, so those flows exist only
  in a near-empty state; measuring them meaningfully needs a seeded heavy
  account (seeding a transcript requires real inference on the QA lane).
  Keystroke-to-paint latency was not measured either.
- **Not fixed here, with evidence:** duplicate `agent/jobs` polling on iOS
  resume; Zod schema construction at import (~189 ms at 4×); the editor stacks
  (TipTap/ProseMirror via `FilesSurface → FilePreview → DocumentEditor`, ~447
  KiB; CodeMirror via `MemoryNodeModal → ChatMessage → … → RecipeForm`, ~225
  KiB) in `FullApp`'s static graph; the forced layout in
  `scrollController.toLatest` (~43 ms at 4×), which is #3827's follow-up and
  part of the scroll regression surface with several open PRs.
