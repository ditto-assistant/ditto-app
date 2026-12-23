# Release history loading (DITTO-1511)

Measured 2026-10-26 against baseline main `93ad3eb15444` (95 notes,
v2.5.2). Chrome through the existing browser extension; no browser installation.

## Finding and change

Runtime loading was already selective. About initially mounts eight headers and
only the expanded newest note. Showing all 95 headers does not instantiate
collapsed note components. The drawer imports only its requested version.

The PWA undid the download savings: its install precached all 95 JSON-derived
JavaScript chunks, even without opening release history. It did not evaluate
those modules in the page just by caching their response bodies.

Note chunks now live in `assets/release-notes/`. The worker precaches only the
installed version, matching the app's injected `VITE_APP_VERSION` with a
package.json fallback. Historical notes enter a CacheFirst cache when requested,
bounded to 20 content-hashed chunks across builds. The current note remains
available offline before its first visit; previously opened historical notes
remain available while retained in the bounded cache. An unvisited historical
note requires network access. Every historical JSON and its contents is retained.

No runtime component, acknowledgement, prompt or navigation behavior changed.

## Browser measurements

Built simulator for the real UI; simulator uses Solid's development build and
disables the PWA. CDP requested 4× CPU throttling, 40 ms network latency,
10 Mbit/s download and 5 Mbit/s upload. These action timings are aggregate page
scripting/layout work, not isolated note evaluation or production latency.

| Action                                      | New note requests | Transfer bytes (CDP) |   Newly parsed note modules | Rendered notes |
| ------------------------------------------- | ----------------: | -------------------: | --------------------------: | -------------: |
| Cold home boot, notes closed                |                 0 |                    0 |                           0 |              0 |
| Open About (8 rows, latest expanded)        |                 1 |                  920 |   1 (597 source characters) |              1 |
| Collapse latest                             |                 0 |                    0 |                           0 |              0 |
| Show all 95 collapsed rows                  |                 0 |                    0 |                           0 |              0 |
| Open oldest, v0.11.54                       |                 1 |                  927 | 1 (1,112 source characters) |              1 |
| Close/reopen oldest                         |                 0 |                    0 |                           0 |              1 |
| Leave About and return                      |                 0 |                    0 |                           0 |              1 |
| Open drawer for already loaded current note |                 0 |                    0 |                           0 |    1 in drawer |

About's first render used 139.4 ms aggregate scripting / 2.2 ms layout;
revealing the remaining headers used 68.9 / 2.7 ms and added 435 DOM elements.
Opening the oldest note used 10.5 / 3.1 ms. There were zero note sections or
feature items while all 95 rows were collapsed. V8CompileDuration was reported as
zero even when a module parsed, so it is not a useful per-note compile timer.
Cold boot counters were reset by browser navigation; no cold-boot timing claim.

The PWA comparison used production builds and fresh, separate localhost origins,
with the generated workers installed by a small probe page. A gzip server logged
the actual response body bytes delivered to Chrome (HTTP headers excluded).
This isolates worker behavior from login/bootstrap and is not hosted-app QA.
Worker requests used loopback; page-target throttles do not establish worker
throttling, so no worker installation timing is claimed.

| Worker install, without viewing notes | Baseline | Changed |
| ------------------------------------- | -------: | ------: |
| Release chunk requests                |       95 |       1 |
| Decoded release JavaScript bytes      |  121,856 |     458 |
| Transferred gzip body bytes           |   59,876 |     299 |
| Total precache entries                |      412 |     318 |
| Published note chunks                 |       95 |      95 |

All 95 emitted note payloads were byte-identical before/after; only their
directory changed. The reduction is 94 archive requests and 59,577 gzip bytes
per fresh install. This removes unnecessary network/cache work; it does not
claim faster note rendering, since runtime behavior was already lazy.

After activating the changed worker, opening v0.11.54 added exactly its chunk to
the runtime cache; the precache still held only v2.5.2.
With HTTP cache disabled and the network offline, a fresh page could import both
the current note and that visited historical note. Importing 21 additional
historical notes left exactly 20 runtime entries and evicted the oldest.

## Checks

- Focused Vitest suite: About, drawer/acknowledgement, offer selection, all 95
  note schemas, PWA update-consent contracts and build-cache policy.
- `bun run typecheck`, focused oxlint/oxfmt, production Vite build.
- Heavy automatic validation remains paused per AGENTS.md (DITTO-843). The
  GitHub Actions fast gate still runs on pull requests.
  Hosted preview, current-head Ditto Review and served-worker checks are
  recorded on the PR.
