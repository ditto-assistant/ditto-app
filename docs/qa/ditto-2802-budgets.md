# DITTO-2802: offline large-space performance

Status: Phase 0 scaffolding; no baseline collected and no root cause established.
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
  API bodies. Mock latency is independent, not evidence of bandwidth throttling
  or real network transfer. Simulated API bandwidth/serialization remains to
  be instrumented before acceptance.
- Viewport 1440x900. Production Solid simulator build. No real off-origin HTTP
  allowed by the probe. Aborted off-origin attempts are logged in diagnostics.

Same hard ceilings at 20k and 50k, including the throttled profiles:

| Metric                                                          | Budget                                                | Current instrument / remaining work                                                                                 |
| --------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| JS heap peak / settled                                          | <=256 MiB / <=160 MiB                                 | 250 ms CDP samples added; sampled peak is a lower bound, not a proven true peak; settled/GC protocol pending        |
| Dedicated single-tab browser process-tree RSS peak              | <=512 MiB                                             | Pending; includes browser/GPU overhead, conservative tab ceiling                                                    |
| OOM / renderer crash / lost inputs                              | 0                                                     | Navigation failure is incomplete; explicit crash/input-count assertions pending                                     |
| Cold load max long task / TBT / count >50 ms                    | <=100 ms / <=250 ms / <=10                            | Existing long-task observer; cold Home currently reported, not gated                                                |
| Space switch max long task / TBT / count >50 ms                 | <=100 ms / <=100 ms / <=2                             | Explicit space-switch measurement pending                                                                           |
| Interaction input delay p95 / max                               | <=50 ms / <=100 ms                                    | Existing thresholded keydown Event Timing; fixed input counts, clicks/switches and censored-sample handling pending |
| Interaction event duration p95 / max                            | <=100 ms / <=200 ms                                   | Capture exists; aggregation pending; this is a lab proxy, not field INP                                             |
| Cold navigation to composer **and sidebar demonstrated usable** | <=30 s                                                | Existing composer wait is not full TTI; sidebar proof and resource waterfall pending                                |
| Warm-shell space switch to usable                               | <=3 s                                                 | Pending; separate document/cold asset cost from data switch                                                         |
| Scroll chat / memory / sidebar                                  | >=55 FPS; p95 frame <=25 ms; max gap <=100 ms         | Fixed 3x5 s real-wheel scrolls per surface pending; require actual scroll range/motion                              |
| Idle renderer CPU after settle                                  | <=1% of one core over 10 s; 0 unexpected polls        | CDP TaskDuration per phase added; dedicated idle window pending                                                     |
| API decoded body / asset bootstrap transfer                     | <=512 KiB per API page; <=1 MiB initial compressed JS | Pending; logical mock bytes must never be labelled actual transfer                                                  |
| Main-thread JSON parse per response                             | <=10 ms p95; <=25 ms max                              | Pending; direct schema parsing in mock must be distinguished from production JSON.parse                             |
| Retained heap growth after 10 away/back switches                | <=10 MiB                                              | Pending, same GC protocol at each end                                                                               |

No budget may pass with missing measurements. The 20k/50k probe therefore
returns **INCONCLUSIVE (exit 2)** even when the old DITTO-2529 task/input gate
passes. A measured failure remains exit 1. Diagnostic runs are always
inconclusive for acceptance because profiling changes the workload.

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

The command is **initial measurement scaffolding**, not the finished acceptance
harness. It reuses `scripts/tests/simulator-large-space-perf.ts` and walks Home,
small chat, busiest endpoint, longest session, eight history pages and Agents
pane. It does not yet visit every memory/sidebar scrolling surface or execute
a real space switch. Complete the instruments above before declaring success.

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

| Conditions                                  | 20k baseline | 20k current | 50k baseline | 50k current |
| ------------------------------------------- | ------------ | ----------- | ------------ | ----------- |
| Native, 3 runs                              | Not run      | Not run     | Not run      | Not run     |
| 4x + slow 3G + 1,500 ms sim latency, 3 runs | Not run      | Not run     | Not run      | Not run     |
| 6x + slow 3G + 1,500 ms sim latency, 3 runs | Not run      | Not run     | Not run      | Not run     |

Compute authorization updated Nov 13 at 12:30pm ET: Peyton approved up to
approximately $5 from the existing Boat wallet, and local compute where cheaper.
Use task-owned sandbox usage to report actual spend in Jira; a shared wallet
balance delta includes other sessions and is not this task's cost. No production
data access, secrets access, billing changes or unrelated infrastructure changes.

## Instrumentation update before baseline

The harness now exercises the Router through Apps, code and tools (the current
UI moved it out of the Agents list); sends Shift input during blocking actions;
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

Added instruments (not yet validated as acceptance): sampled dedicated-browser
process-tree RSS; three scroll trials of 50 real wheel events at 100 ms spacing
on each surface; ten Main/ditto away/back switches; same-protocol GC before/after
retained-heap measurements; a 10-second idle window with the probe's own rAF and
heap sampling stopped. Missing/immobile scroll surfaces remain inconclusive.
Failures preserve partial phase results and screenshots. Optional diagnostic
capture is attempted even on failure and records capture errors separately.

Index-only Boat sync has no `.git`. Pass `BENCHMARK_SHA=<full commit>` when
running the one-command matrix there. A normal checkout reads its own HEAD.
