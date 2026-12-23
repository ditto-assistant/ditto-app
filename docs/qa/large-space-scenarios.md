# Large-space simulator scenarios (DITTO-2529)

Two named simulator scenarios reproduce the company spaces that made the web
app show Chrome's "Page Unresponsive" dialog: spaces full of Ditto Router
data. Keep them around; they are how a regression in a big space is
reproduced and checked.

| scenario             | open with                                                  | shape (copied from prod counts, never content)                                                                                                                                                          |
| -------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `large-space-subnet` | `?scenario=large-space-subnet&graph=omniaura/ditto/subnet` | `inference:screener` (30 router sessions, up to 3,424 turns, a 40,319-part turn at the oldest end) and `inference:subnet` (24 sessions), 99+ unread on both, plus 7 ordinary chats such as Public Comms |
| `large-space-ditto`  | `?scenario=large-space-ditto&graph=omniaura/ditto`         | `inference:ditto-dev` (311 sessions), `inference:glm-for-claude` (52, up to 7,426 turns), `inference:endpoint-2` (6), 99+ unread, 8 ordinary chats                                                      |

Both sit on the `heavy-account` directory (510 agents, 662 chats, 54 Telegram
chats), because the people who own Router-heavy spaces are the ones with the
heaviest personal directories. Router turns carry tool parts in prod's
distribution (p50 25, p90 45, p99 250 parts per turn). A turn is built only
when a history page asks for it (`largeSpaceHistoryPage` in
`src/simulator/scenarios/largeSpace.ts`), so the mock does not spend the
app's main thread building 18,000 turns at load. To change the shape, edit
`LARGE_SPACE_SPECS` there; the table at the top of that file says where each
number came from.

## Measure a change

```bash
SIMULATOR_SOLID_BUILD=production bun run build:simulator
SIMULATOR_READY_FILE=/tmp/sim.ready SIMULATOR_PORT=4173 \
  bun scripts/tests/start-simulator-preview.ts &
SIMULATOR_URL=http://127.0.0.1:4173 LS_SCENARIO=large-space-subnet LS_RUNS=3 \
  bun scripts/tests/simulator-large-space-perf.ts
```

Run it on a Boat sandbox, not the workstation (see the heyditto-stack
`boat-remote-build` skill). Each run uses a fresh browser context at 4x CPU
and walks Home in the space, a small chat, the busiest endpoint, its longest
session, eight pages back through that session, and the endpoint's row in
the Agents pane. Each phase types into the visible composer, and the probe
reports per phase the longest task, total blocking time and the longest key
wait (Event Timing).

Two outcomes are **inconclusive, never a pass**:

- A moot run: the action could not do its job, because the pane row was not
  found or scrolling rendered no turns. The run is labelled `INCONCLUSIVE`,
  left out of the gate's count, and the probe exits **2** when nothing
  measured went over the bound.
- A phase where a run pressed no key: its input latency is unknown, its key
  wait reads `not measured`, the result line names it, and the probe exits
  **2** when nothing failed. Its long tasks are still measured and gated.

Surfaces without a composer (a Router session, the scrolled history) are not
left unmeasured: the probe presses Pause there, a real key event that types
nothing and triggers no app shortcut, so Event Timing still gives each key's
wait. "Keys kept" reads `n/a (no composer)` for those phases.

The probe exits **1** when a measured task or key wait **after Home** exceeds
`LS_MAX_TASK_MS` (default 1,000 ms), so it works as a regression gate for the
in-space interactions, and **0** only when every gated run was measured,
input included, and stayed under it. Even a pass is simulator evidence; it is not production or
device acceptance. Home includes the cold app load and is reported but
not gated (DITTO-2237 owns first-load cost). A multi-second settle wave lands
in whichever phase is active when it fires (scroll in one batch, pane in
another), so read the worst task across the in-space phases, not one phase.

For attribution, build without minification (`bunx vite build --mode
simulator --minify false --outDir dist-unmin` with the simulator env), serve
it with `bunx vite preview --outDir dist-unmin`, and set
`LS_PROFILE_DIR=<dir>`: the probe writes a `.cpuprofile` per phase and prints
the top self-time functions.

The mocks answer the API in-process, so building and serialising mocked
pages costs main-thread time that production does not spend. Compare before
and after on the same build mode and the same sandbox.

## Results that motivated the scenarios

Production Solid build, Boat `bx_y6prdvtn` (large), 4x CPU, 300 ms mocked
round trip, 3 runs each, ditto-app `main` e3caa012c plus the scenario; the
two builds differ only by the Solid patch
(`patches/@solidjs%2Fsignals@2.0.0-rc.19.patch`, see `patches/README.md`).

| scenario       | worst task after Home, per run (median of 3) | Home phase (cold load) | total blocking per run (median) |
| -------------- | -------------------------------------------- | ---------------------- | ------------------------------- |
| subnet, before | 2,035 ms (2,246 / 2,035 / 1,984)             | 887 / 840 / 892 ms     | 7,421 ms                        |
| subnet, after  | 373 ms (330 / 770 / 373)                     | 863 / 1,809 / 1,154 ms | 6,594 ms                        |
| ditto, before  | 2,326 ms (2,231 / 2,326 / 2,719)             | 1,186 / 990 / 1,292 ms | 9,101 ms                        |
| ditto, after   | 377 ms (377 / 352 / 437)                     | 1,728 / 989 / 1,036 ms | 6,569 ms                        |

The fix does not touch the cold load: Home is unchanged within its noise
(two after-runs were slow outliers), and total blocking includes it, which is
why that column moves less than the in-space worst task. Every run before
the fix fails the 1,000 ms gate; every run after passes it.

Before the patch, the worst task was a settle wave while paging the long
session or drilling into the endpoint (one run: 2,012 ms with a key waiting
1,496 ms; after, 312 ms and 56 ms). An unminified profile put 1,597 ms of
that phase's self time in Solid's `NotReadyError` constructor, called from
`settlePendingSource → setPendingError` once per dependent per wave. A
turn of 40,319 tool parts (21 MB) opened on its own costs a 631 ms task on
the patched build; the trace stays collapsed at about 2,600 DOM nodes.

## Exact 20k/50k synthetic corpora (DITTO-2802)

`large-space-20k` and `large-space-50k` extend the Ditto scenario with seed 2802,
a fixed corpus clock, exact pair totals and matching subject/memory detail
fixtures. See [the budgets and baseline command](ditto-2802-budgets.md).
The source-55 calibration records show measured failures; see the linked budget
document for raw records, instrumentation caveats and the corrected protocol.
No product performance fix or production result is claimed.
