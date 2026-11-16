# DITTO-2802: offline large-space performance

Status: Phase 0 measurements at `55e2bca` show heap/RSS, latency, payload and input-retention failures. The complete acceptance baseline is pending the instrumentation corrections below; no product performance fix has shipped.
This document declares the budgets before any performance fix. Do not substitute
DITTO-2529's historical numbers for a current baseline.

## Corpus

`large-space-20k` and `large-space-50k` extend the retained DITTO-2529 Ditto
fixture. Each contains exactly 20,000 or 50,000 generated memory **pairs** in
`app_ditto_simulator` (`omniaura/ditto`), 369 Router sessions under three
endpoints and ordinary chats. Seed: **2802**. Corpus clock:
**2026-11-13T16:00:00Z**. Session descriptors are generated eagerly; memory
bodies are generated only for requested pages. Changing the seed changes the
session distribution deterministically.

The longest session holds a large fraction of the corpus. Ordinary Router
turns carry paired tool calls/results, unique IDs, substantial result text and
synthetic `example.invalid` links. The longest session includes giant turns
at ranks 6 (2,100 parts) and 31 (12,000 parts), reachable by the retained
history probe. There are 2,000/5,000 subject buckets with matching memory IDs
and counts. All content is synthetic. No backend or account login is needed.
The surrounding personal-directory fixture is inherited from `heavy-account`;
its relative timestamps are not part of the fixed corpus clock.

## Predeclared conditions and budgets

Use the same browser version, machine, build mode and harness revision on both
sides of each comparison. Record commit SHA and hardware with raw results.
Three fresh contexts per size/profile, in this fixed order:
20k native, 20k 4x, 20k 6x, 50k native, 50k 4x, 50k 6x.
For before/after, alternate base and candidate per cell, three runs each;
report all raw samples, median and range. Gate every run, not just medians.

- Native: CPU 1x, CDP network unthrottled, simulator latency 0 ms.
- Throttled: CPU 4x **and** 6x, CDP latency 400 ms, download/upload
  50,000 bytes/s (400 kbit/s); simulator latency 1,500 ms per mocked API
  answer. CDP affects actual asset requests. It does **not** throttle in-process
  API bodies. `simWire=1` performs real JSON encode/decode; per-request virtual
  transfer adds decoded body bytes / 50,000 bytes/s. This deliberately models
  uncompressed API bodies, not a shared link or actual wire bytes. AbortSignal
  cancels delayed bodies. Actual JS/CSS assets use gzip on the preview server.
- Viewport 1440x900. Production Solid simulator build. No real off-origin HTTP
  allowed by the probe. Aborted off-origin attempts are logged in diagnostics.

Same hard ceilings at 20k and 50k, including the throttled profiles:

| Metric                                          | Budget                                        | Instrument                                                                                                                                                                                                                                          |
| ----------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JS heap peak / settled                          | <=256 MiB / <=160 MiB                         | 250 ms CDP samples (peak is a sampled lower bound); settled after fixed 5 s quieting, GC, then 10 s idle                                                                                                                                            |
| Tab renderer RSS peak                           | <=512 MiB                                     | Trace marker maps this tab's frame renderer PIDs to OS RSS; browser/GPU process-tree totals retained separately                                                                                                                                     |
| OOM / renderer crash / lost inputs              | 0                                             | Page crash listener, isolated crash positive control, delivered/retained text count; timeouts remain incomplete                                                                                                                                     |
| Cold load max long task / TBT / count >50 ms    | <=100 ms / <=250 ms / <=10                    | Buffered PerformanceObserver, navigation through composer and launcher usability                                                                                                                                                                    |
| Space switch max long task / TBT / count >50 ms | <=100 ms / <=100 ms / <=2                     | Ten Personal Space → ditto cycles                                                                                                                                                                                                                   |
| Input delay p95 / max                           | <=50 ms / <=100 ms                            | Trusted keydown/click census + Event Timing; omitted sub-16 ms events conservatively bounded at 16 ms                                                                                                                                               |
| Event duration p95 / max                        | <=100 ms / <=200 ms                           | Lab proxy for typing/clicks, not field INP; reported durations use an 8 ms rounding upper bound. Non-printing driver keys contribute input delay only. Missing event-role classification is inconclusive.                                           |
| Cold navigation to composer and sidebar usable  | <=30 s                                        | Composer accepts/retains text and launcher opens                                                                                                                                                                                                    |
| Warm-shell space switch to usable               | <=3 s                                         | Same text/launcher proof on every cycle                                                                                                                                                                                                             |
| Chat / memory / sidebar scroll                  | >=55 FPS; p95 frame <=25 ms; max gap <=100 ms | Three trials each, 50 real wheel events at 100 ms spacing; measured scroll range/motion required                                                                                                                                                    |
| Idle renderer CPU                               | <=1% of one core over 10 s; 0 new API polls   | Linux utime+stime; preserve raw throttled total, then a 1x CPU companion window after 5 s quieting; no subtraction. Native profiles use their original idle window. Both windows must have zero new API polls. Probe rAF and heap sampling stopped. |
| API decoded body / bootstrap JS transfer        | <=512 KiB per response / <=1 MiB gzip JS      | Mock UTF-8 bytes and CDP actual loadingFinished bytes reported separately                                                                                                                                                                           |
| JSON parse per response                         | <=10 ms p95 / <=25 ms max                     | Real JSON.parse or native Response.json; schema validation separate; missing decoder coverage is inconclusive                                                                                                                                       |
| Retained growth after ten switches              | <=10 MiB                                      | Same GC protocol before/after                                                                                                                                                                                                                       |

No budget passes with missing measurements. Measured failure is exit 1,
missing evidence is exit 2, and a complete fixed-three-run passing cell is
exit 0. One-run calibration and diagnostic captures cannot pass acceptance.
All three attempts run, including after a failed attempt; partial phase JSON
and a screenshot are preserved on failure. Separate diagnostic instrumentation
changes timing and is never included in acceptance numbers.

## One command to build and collect the initial matrix

On authorized compute with Bun and Chromium available:

```sh
bash scripts/tests/run-large-space-baseline.sh
```

It builds the production simulator, starts its backend-free server, runs the
fixed 18-context matrix, preserves JSON under `.tmp/ditto-2802`, and stops only
its own server. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if using an already
installed Chrome. Dependency installation uses the repository lockfile and
must happen on authorized compute before running this command.

The command reuses `scripts/tests/simulator-large-space-perf.ts`: Home, small
chat, busiest endpoint, longest session, eight older pages (at least 45 cached
pairs, including the giant turns), Router launcher drill, three scroll trials
per surface, ten space switches and a settled idle window. History waits for
actual query item counts rather than DOM counts, so virtualization is permitted
and slow large pages cannot be skipped. The memory list loads 45 subject rows
before scrolling. Each timed action receives real Pause events while it runs,
then six seconds of regular composer typing (or Pause without a composer).

For separate allocation/heap/trace diagnostics (not comparable acceptance data):

```sh
LS_SCENARIO=large-space-50k LS_CPU=6 LS_NETWORK=slow3g SIM_LATENCY=1500 \
LS_RUNS=3 LS_CAPTURE_DIR=.tmp/ditto-2802/diagnostics \
LS_PROFILE_DIR=.tmp/ditto-2802/cpu LS_OUT=.tmp/ditto-2802/diagnostics.json \
bun scripts/tests/simulator-large-space-perf.ts
```

The simulator must already be served at `SIMULATOR_URL` (default localhost:4173).
Capture saves an allocation timeline, heap snapshot, performance trace, CPU
profiles and request timings. Mock generation and serialization happen on the
browser main thread: separate those frames from product costs when attributing
roots. Preserve crash/timeout runs as failures/incomplete, never discard them.

## Baseline ledger

The source-55 records are preserved in [the calibration report](ditto-2802-source-55-calibration.md), including every per-attempt budget record and configuration. The corrected acceptance matrix is pending; no product change or after measurement exists yet.

| Conditions                                      | 20k collected               | 50k collected    | Current product |
| ----------------------------------------------- | --------------------------- | ---------------- | --------------- |
| Native, 3 attempts                              | 3 complete; FAIL            | 3 complete; FAIL | Unchanged       |
| 4x + slow 3G + 1,500 ms sim latency, 3 attempts | 2 complete, 1 timeout; FAIL | Collecting       | Unchanged       |
| 6x + slow 3G + 1,500 ms sim latency, 3 attempts | 3 incomplete; FAIL          | Queued           | Unchanged       |

Compute authorization updated Nov 13 at 12:30pm ET: Peyton initially approved approximately $5 from the existing Boat wallet and local compute where cheaper. At 5:59pm ET he superseded that cap with standing approval for Boat PAYG spend on this work. Track actual daily and weekly task spend, flag when org usage trends above the $100 tier or a tier limit slows this work, and leave any plan upgrade to Peyton.
Use task-owned sandbox usage to report actual spend in Jira; a shared wallet
balance delta includes other sessions and is not this task's cost. No production
data access, secrets access, billing changes or unrelated infrastructure changes.

## Instrumentation update before baseline

The harness now exercises the Router through Apps, code and tools (the current
UI moved it out of the Agents list); sends Pause input during blocking actions;
and self-tests both long-task and Event Timing observers with a real 100 ms
keydown handler, outside measured phases. Delays below the browser's 16 ms
Event Timing reporting threshold are conservatively reported with a 16 ms
upper bound, rather than zero. Regular typing still follows each action for
6 seconds; actual delivered and retained key counts are recorded.

`simWire=1` opt-in performs a JSON encode/decode and records decoded UTF-8
body bytes, encode time, JSON parse time and schema-validation time. With
`simBytesPerSecond=50000`, the mock adds per-request virtual transfer delay.
This is not a shared-link bandwidth model or actual transferred network bytes.
CDP independently throttles actual assets. The raw-response path measures its
native Response.json decoder. Default simulator behavior remains unchanged.

Calibration controls verify Event Timing and long-task collection with an
isolated 100 ms key handler, renderer crash detection with a separate empty
page, and renderer PID attribution with trace timestamps. These run outside
measurement phases. The evaluator has positive, regression and missing-data
unit controls. Diagnostics additionally time native whole-query-cache JSON
serialization and save its query-root counts, without copying memory bodies;
that proxy is never installed in acceptance runs. Optional allocation/heap/trace
capture is attempted even on failure and records capture errors separately.

Index-only Boat sync has no `.git`. Pass `BENCHMARK_SHA=<full commit>` when
running the one-command matrix there. A normal checkout reads its own HEAD.

## Calibration ledger

The three-run 20k native cell at `28878219d` is retained as calibration,
not the final baseline. The remaining matrix was interrupted after local review
found simulator fixture inconsistencies and unnecessary full-subject allocation
on count/prefix/overview paths. Those corrections precede the final baseline.
A separate local 6x diagnostic at that revision captured allocation timeline,
heap snapshot and trace, but timed out while a wheel event targeted a nested
activity scroller. Its timings are diagnostic only. History and scroll probes
now target the outer container's margin with real wheel events; they still
require actual query growth and scroll movement. CPU and persister diagnostics
are preserved on failing phases too. Legacy DITTO-2529 scenarios retain their
original opt-out wire behavior.

Final baseline calibration adds a 20-minute per-attempt watchdog, records source
and harness/evaluator hashes before launch, and uses Linux `/proc/<pid>/status`
VmHWM for the RSS ceiling. That kernel high-water mark catches resident peaks
while the main thread blocks CDP sampling; frame-process peaks are summed
conservatively. Other platforms retain sampled RSS as diagnostics and cannot
pass that hard ceiling without an equivalent high-water instrument. The JS
heap peak remains explicitly sampled, with its lower-bound limitation.
History paging continues real wheel gestures while new rows change height,
then samples after paint. Independent surfaces retain their own missing/failure
status. No incomplete or diagnostic run becomes an acceptance pass.

For a wedged synthetic page, `LS_DEBUG_CDP=1` exposes only a loopback debugging
port and records independent process RSS to `<LS_OUT>.rss.jsonl`. Use
`scripts/tests/large-space-cdp-capture.ts` against that port to stream CPU,
heap and trace artifacts. `LS_CDP_TERMINATE=1` deliberately terminates execution
in that one synthetic page after CPU/state capture; this is recorded and never
counted as successful usability or acceptance. No kernel profiling permissions
or host settings are changed.

Idle CPU uses Linux renderer process CPU ticks (all threads) divided by measured
monotonic wall time, normalized to one core. CDP TaskDuration remains a separate
main-thread busy-time diagnostic: under CPU throttling it must not be labelled
actual CPU consumption. Missing platform CPU counters cannot pass the idle gate.

The matrix at `377f413b` is also excluded calibration: its 20k native cell ran
alongside an own leftover Bun diagnostic process, and local review then found
that raw mock responses were cloned into a full buffer just to count bytes.
That instrumentation can inflate memory peaks. The process and its descendants
were confirmed stopped. JSON response byte counts are now recorded at
construction with a bounded 64 KiB encoding scratch buffer; no response clone
is read for instrumentation. Native JSON parsing is still measured at the
consumer. An unregistered JSON response preserves its HTTP status/body and records a
measurement coverage error. Missing byte metadata cannot pass the evaluator;
it is never silently counted as zero bytes. Feedback retains only edited fields,
not generated memory bodies, across subsequent detail and page reads.

The `ee8697063` matrix is excluded too: review found that a synthetic Shift
keydown could overlap a wheel gesture and redirect it horizontally. Concurrent
non-text probes now use Pause, a non-modifier, while regular composer trials
still type text. The deliberate blocking-key positive control must detect Pause
in Event Timing before any run proceeds. Artifact JSON paths also register
their construction-time byte counts without buffering a response clone.

Failed actions retain their sampled heap/process RSS and kernel high-water
evidence as an incomplete phase. Unobserved timing/input fields remain missing;
the attempt cannot pass. Per-context renderer IDs are reset before navigation
so an early failure cannot inherit a previous context's renderer metrics.

## CPU and event-duration attribution correction

The source-55 records remain raw evidence of heap/RSS, load, hardware input
delay, payload, parse and input-retention failures. Their whole-cell verdicts
are not complete acceptance evidence for the refined protocol: the previous
event-duration metric included Pause, and throttled raw OS CPU included the
emulator itself. No change in either number after the correction is an app
performance improvement.

Event Timing duration ends at the next render update ([W3C specification](https://www.w3.org/TR/event-timing/)). A non-text Pause probe can therefore
wait for an unrelated later paint. The probe tags non-printing driver keys (Pause and Escape);
these remain in the hardware input-delay census and are excluded only from
the typing/click paint-duration census. The positive control verifies the tag.
Unknown roles cannot pass.

On POSIX, Chromium's CPU throttle busy-spins inside the renderer's signal
handler ([upstream source](https://chromium.googlesource.com/chromium/src/+/b5e9a80d71482c9f173bee4ad3ac77ca39d3ab60/third_party/blink/renderer/platform/scheduler/common/thread_cpu_throttler.cc)). Preserve the raw
throttled OS CPU and main-thread task-time diagnostic, then turn off only CPU
throttling after all timed interactions and the original idle window. After
a fixed 5 s quieting period, measure another 10 s window at CPU 1x. Network
and Scenario Sim settings stay unchanged. The 1% app-idle budget uses this
companion, while any new poll in either window still fails. There is no
control-cost subtraction. In native profiles the original window suffices.

Measure the emulator separately with an empty page, never as an app pass:

```sh
BENCHMARK_SHA=$(git rev-parse HEAD) \
LS_CONTROL_OUT=.tmp/ditto-2802/idle-control.json \
bun scripts/tests/large-space-idle-control.ts
```

This fixed control uses CPU 1x/4x/6x, three fresh contexts each, 5 s quieting
and 10 s OS CPU windows. Run it separately from the app matrix. The refined
acceptance protocol also rejects non-predeclared CPU/network/latency profiles.

## Exact-head review corrections

The ready PR received ditto-code approval at `b2b4fe539`, with three medium
findings that are fixed before the next head. Unregistered raw JSON responses
now retain their HTTP status/body and finish their request log, while an explicit
measurement-coverage error prevents acceptance. A vanished renderer PID leaves
kernel HWM missing instead of discarding completed phases; a missing HWM still
cannot pass. Query diagnostics return an unknown item count for unknown or
mixed page shapes, preserving zero only for recognized empty item arrays.

The driver closes the launcher with Escape, rather than its toggle: selection
can close the menu between a visibility read and a click, so a toggle can reopen
it. This is a driver robustness correction, not an app performance improvement.
Earlier launcher/space-switch timeouts remain incomplete; no app root cause is
inferred from those timeouts alone. The frozen b2 matrix continues unchanged.

## Chrome interactivity on load and space switch

Target (Peyton, 2026-11-16): opening a space, the sidebar open/close button and
the notifications bell ignored clicks for a noticeable number of seconds. The
always-visible chrome must respond from the moment it can be clicked, whatever
data is still landing.

### Instrument

`scripts/tests/simulator-chrome-interactivity.ts`, one control per fresh
context, so one control's drawer never makes another inert. As soon as the real
control (not a skeleton stand-in) is hit-testable it is clicked with a trusted
CDP click, then again every 100 ms until a click produces its visible result.
A toggle that is held flips back with the next click, as a user hammering it
would see. Per attempt it records Event Timing input delay (unreported entries
bounded at 16 ms), click-to-visible sampled after paint (rAF, then
MessageChannel), and the long tasks overlapping the attempt. A response is a
state change the after-paint sampler recorded; a state seen between two paints
does not count. Every attempt without a visible result is classified:
**blocked** (input delay > 50 ms, or long tasks over half the attempt window),
**held** (dispatched promptly on the control, no DOM change: a transaction or
boundary waiting on something else; the sidebar toggle's own localStorage write
proves its handler ran), or **missed** (the click did not land on the control).

| Control | Selector | Visible result |
| --- | --- | --- |
| Sidebar toggle | `.shell-sidebar-toggle` | `aria-expanded`, `.desktop-sidebar[data-sidebar-state]`, the pane's box |
| Notifications bell | `.island-anchor button.card-indicator-toggle` | `aria-expanded`, `#header-notifications-drawer[data-active]` |
| Memory switcher | header `button[aria-label^='Memory:']` | `aria-expanded`, the "Choose memory" list |
| Search | `.studio-panel-search` | the header search panel (and whether its input is the disabled fallback) |
| Settings | `.studio-footer-settings-icon` | selected state, the Settings exit control |
| Composer | Home or chat composer | a typed character landing (the app focuses it by itself, so focus is not attributable) |
| Agent row | a non-current `.bot-row__open` | `aria-current="page"` |

For the bell and the sidebar it also records when the data-backed content
behind the toggle is visible (the drawer's list or empty state, the folded
pane's Launcher). Scenarios: `personal-cold` (no `?graph=`, the heavy personal
directory), `company-20k-cold`, `company-50k-cold`, `personal-warm` (settle,
let the persister write, reload: the restored cache renders, then refetches),
and `switch-to-personal`, `switch-to-company-20k`, `switch-to-company-50k`
(settle in the other space, switch, measure from the switch). Profiles as
above: native, and 4x/6x CPU with CDP 400 ms / 50,000 B/s assets plus 1,500 ms
Scenario Sim latency. `CI_SIM_SLOW` holds one mocked path longer, which makes
a hold deterministic: `bun run test:simulator-chrome-hold:ci` is the regression
check (warm reload, conversation history held 4 s, exit 1 on any held click).

### Proposed budget

Every control, every context, from the moment the real control is hit-testable:

| Metric | Budget |
| --- | --- |
| Held clicks (handler ran, visible result waited on unrelated data) | 0 |
| Click-to-visible, every attempt, after paint (production Solid build) | <= 100 ms native; <= 250 ms at 4x/6x |
| Input delay p95 / max over chrome clicks | <= 50 ms / <= 100 ms |
| Real chrome hit-testable after first contentful paint | <= 750 ms native; throttled reported, not gated until the cold asset path is fixed (below) |
| Content behind a toggle (drawer list, folded tools) after the click | <= 250 ms when nothing is held; while a hold runs it may wait for it, the toggle may not |

### Root causes

1. **Held chrome toggles (fixed in ditto-app#4215).** On a warm reload, and
   on a space switch under throttle, the restored or graph-scoped queries
   refetch in one Solid transaction. It stays held until the slowest
   *render-read* refetch lands; every other result that lands meanwhile is
   held with it (one record held 4,021 ms and ~250 writes). In Solid 2 a
   flush that reads a node another transaction holds joins that transaction
   (`joinFuture` in `@solidjs/signals`, rule A15). The sidebar fold mounted the
   folded header tools, whose `<Launcher>` calls `useAgentPaneDirectory()`;
   opening the bell mounted `NotificationList`, which creates query observers
   and reads notification state. Both reads joined the hold, so the click's own
   `aria-expanded` waited with it. Evidence (Solid observe build,
   `attribution.history("hold")` plus a stack log in `joinFuture`, never
   committed): with the conversation history held 4 s on a warm reload the
   bell click's flush joined held transactions 617 times and the sidebar's 562
   times on main, and 0 times with `createDeferredOpen`. Reverting only the
   drawer-body deferral, or only the folded-tools deferral, brings its control's
   joins back. Splitting the bell's class lists and `AppToaster`'s effects was
   measured as unnecessary and is not part of the change.
2. **The hold itself (open).** The transaction is held by projections that
   render-read a *refetching* query: `ConversationProvider`
   (`useConversationHistory`, the conversation history) and `OnboardingGate`.
   Until it lands, every refetched result on screen (counts, the notification
   list, the folded tools) keeps the restored value. Reading those through the
   settled cache (the `useActiveGraphState` pattern from #4203) would end it at
   the source. Not changed here: `useConversationHistory` belongs to the
   history paging work in ditto-app#4207.
3. **Real chrome appears late under throttle (open, partly simulator cost).**
   Before the shell mounts, `FullApp`'s outer `Loading` shows `AppSkeleton`,
   whose header buttons are inert placeholders. At native the real chrome is
   hit-testable 0.3-0.6 s after first contentful paint. At 4x/6x with slow 3G
   it is ~39-41 s: a cold 250-file, 1.6 MB asset waterfall at 50,000 B/s,
   then evaluation and the first render. At 6x CPU with no network throttle
   the first render alone took 9.6 s between first paint and the chrome
   (Solid runtime 3.4 s, the simulator-only `mockFetchDittoAPI` 1.4 s, zod
   schemas 1.2 s, solid-query 1.2 s, DOM 1.2 s self time), and its longest
   task at native is a forced style/layout of the first DOM from
   `ContinueHome`'s `scrollParent()` (`getComputedStyle` walk) and the chat
   scroll controller's `toLatest`. This delays the chrome's appearance, not its
   clicks, and the simulator mock inflates it: INCONCLUSIVE for production.
4. **Blocked clicks are rare once the chrome exists.** At native 0-2 blocked
   attempts per three-context cell, on main and the change alike; throttled
   cells measured none. Input delay p95 is 16 ms in most cells and 49-54 ms in
   the worst.
