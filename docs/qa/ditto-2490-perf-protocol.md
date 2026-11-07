# DITTO-2490 performance measurement protocol

Status: **protocol only — no results yet.** Results, raw samples and traces are
added to this PR as they are measured. Nothing here is a measured number.

Jira: [DITTO-2490](https://omniaura-team.atlassian.net/browse/DITTO-2490)

## Environments

| Environment   | What runs                                                                                                                                         | Driven by                                                  | Instrumented by                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| iOS simulator | The real `App` scheme (Capacitor, Debug, unsigned) with the `vite build --mode capacitor` bundle, on a booted iPhone 17 Pro, iOS 26.5, Xcode 27.2 | `xcrun simctl launch/terminate`, real touch/keyboard input | WebKit remote inspector on the app's WKWebView, `simctl` launch timestamps, app performance marks |
| Real browser  | A production `vite build` of the same commit, served locally, and the PR preview                                                                  | Chrome via CDP                                             | Performance traces, Event Timing, Long Tasks, network log, query spans                            |

Both point at the shared QA backend (`staging-api.heyditto.ai`) with this PR's
minted preview test accounts. No production account is used and no message is
sent to a production user.

## Flows

1. Cold start: app process not running, WebView caches kept (iOS: terminate,
   relaunch; browser: new context with HTTP cache warm, and a fully cold
   context). Start → first paint → shell rendered → composer accepts input.
2. Warm start: app backgrounded and foregrounded / page reload with a warm cache.
3. Composer/pane usable: time from shell render until a typed key reaches the
   composer and paints.
4. Agent and external chat directory: open, time to populated list.
5. Navigation: switch between chats/agents; time to target content.
6. Scrolling: long transcript fling; long tasks and dropped frames during it.

## Conditions and samples

- Browser runs under `Emulation.setCPUThrottlingRate` 4× as the primary
  condition, plus 1× for reference; network unthrottled unless stated.
- Each flow: at least 10 samples per condition per build. Medians and the full
  raw sample list are reported. A tail value (p90 or max) is quoted only with
  its sample count; no precise percentile is claimed from fewer than 20 samples.
- Before/after runs use the same device, account, backend commit
  (`/api/v4/info/build` recorded per run) and machine load (no concurrent
  builds — the self-hosted preview runner is this machine).

## Attribution rule

A fix is made only when a trace attributes the time to a specific request,
query, component or script. "Removed measurable work" and "improved measured
latency" are reported as separate claims.
