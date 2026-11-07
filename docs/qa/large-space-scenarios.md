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
when a history page asks for it (`largeSpaceConversationPage` in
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
wait (Event Timing). A row it could not click is reported as
`ROW NOT FOUND (phase is moot)` rather than as a fast phase.

Read the **whole run's** worst task and total blocking, not one phase: a
multi-second settle wave lands in whichever phase is active when it fires
(scroll in one batch, pane in another). For attribution, build without
minification (`bunx vite build --mode simulator --minify false --outDir
dist-unmin` with the simulator env), serve it with `bunx vite preview
--outDir dist-unmin`, and set `LS_PROFILE_DIR=<dir>`: the probe writes a
`.cpuprofile` per phase and prints the top self-time functions.

The mocks answer the API in-process, so building and serialising mocked
pages costs main-thread time that production does not spend. Compare before
and after on the same build mode and the same sandbox.

## Results that motivated the scenarios

Production Solid build, Boat `bx_y6prdvtn` (large), 4x CPU, 300 ms mocked
round trip, 3 runs each, ditto-app `main` e3caa012c plus the scenario; the
two builds differ only by the Solid patch
(`patches/@solidjs%2Fsignals@2.0.0-rc.19.patch`, see `patches/README.md`).

| scenario       | worst task in a run (median of 3)                         | total blocking per run (median of 3) |
| -------------- | --------------------------------------------------------- | ------------------------------------ |
| subnet, before | 2,362 ms (1,941 / 2,362 / 2,452)                          | 7,907 ms                             |
| subnet, after  | 1,093 ms (1,448 / 1,093 / 970), the cold app load on Home | 5,386 ms                             |
| ditto, before  | 2,163 ms (2,163 / 2,204 / 1,965)                          | 7,499 ms                             |
| ditto, after   | 861 ms (861 / 852 / 912), the cold app load on Home       | 4,886 ms                             |

Before the patch, the worst task was a settle wave while paging the long
session or drilling into the endpoint (one run: 2,012 ms with a key waiting
1,496 ms; after, 312 ms and 56 ms). An unminified profile put 1,597 ms of
that phase's self time in Solid's `NotReadyError` constructor, called from
`settlePendingSource → setPendingError` once per dependent per wave. A
turn of 40,319 tool parts (21 MB) opened on its own costs a 631 ms task on
the patched build; the trace stays collapsed at about 2,600 DOM nodes.
