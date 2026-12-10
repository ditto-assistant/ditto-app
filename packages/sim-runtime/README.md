# @heyditto/sim-runtime

The runtime half of a Ditto simulator: an app built in simulator mode answers
its own API calls in the page, from fixtures, so it can be tested, probed and
recorded without a backend, an account or real data.

The package has no runtime dependencies and imports nothing from any app, so
it can be installed or vendored as-is (copy `src/`). The app supplies only its
own seams, routes, fixtures and scenarios.

| Entry point                         | Runs in       | What it is                                                       |
| ----------------------------------- | ------------- | ---------------------------------------------------------------- |
| `@heyditto/sim-runtime`             | page          | Everything below, re-exported                                    |
| `@heyditto/sim-runtime/control`     | page          | `window.__dittoSim` control API (`installSimControl`)            |
| `@heyditto/sim-runtime/router`      | page          | Closed-world fetch router (`createRouter`, `installFetchRouter`) |
| `@heyditto/sim-runtime/overrides`   | page          | Forced responses (`createOverrideRegistry`)                      |
| `@heyditto/sim-runtime/flags`       | page          | Feature-flag overrides (`createFlagStore`)                       |
| `@heyditto/sim-runtime/latency`     | page          | `?simLatency=`, `?simSlow=`, request log                         |
| `@heyditto/sim-runtime/clock`       | page          | Controllable `Date` / `performance.now` (`createClock`)          |
| `@heyditto/sim-runtime/rng`         | page          | Seeded `Math.random` / `crypto.randomUUID` (`createRng`)         |
| `@heyditto/sim-runtime/determinism` | page          | `installDeterminism({ seed, clock })` in one call                |
| `@heyditto/sim-runtime/events`      | page          | Event bus behind `emit` and SSE routes                           |
| `@heyditto/sim-runtime/render`      | page / server | Third-party render routes (`renderRoute`, `renderResponse`)      |
| `@heyditto/sim-runtime/seams`       | config        | Seam map parsing and `simulatorAliases`                          |
| `@heyditto/sim-runtime/vite`        | config (Node) | Vite plugin `simRuntime()`                                       |
| `@heyditto/sim-runtime/next`        | config (Node) | Next.js helper `withSimRuntime()` (webpack + Turbopack)          |

## Control API: `window.__dittoSim`

This is the only interface a recorder or an agent drives the simulator
through. `version` changes only on a breaking change.

```ts
interface DittoSim {
  version: 1
  scenario(name: string): Promise<void> // reload into a named world
  setFlags(f: Record<string, boolean>): void | Promise<void> // registry flags only
  override(
    matcher: string | RegExp,
    o: {
      status?: number
      body?: unknown
      method?: string
      delayMs?: number
      times?: number
    }
  ): void
  clearOverrides(): void
  clock: {
    now(): string // ISO-8601
    set(iso: string | number): void
    advance(ms: number): void
    rate(x: number): void // 0 freezes, 1 is real time
  }
  latency(ms: number): void // simulated round trip for every routed request
  emit(event: string, payload?: unknown): void // push a server event (SSE/WebSocket)
  state(): unknown // serializable world state, for assertions
  ready(): Promise<void> // resolves when no simulated request is in flight
}
```

Install it once the app has booted:

```ts
import {
  createFlagStore,
  createOverrideRegistry,
  installSimControl,
} from "@heyditto/sim-runtime"

export const flags = createFlagStore({ registry: Object.keys(FLAGS) })
export const overrides = createOverrideRegistry()

installSimControl({
  flags,
  overrides,
  state: () => ({ invoices: world.invoices.length }),
})
```

Options (`InstallSimControlOptions`):

| Option                                 | Default                     | Meaning                                                                                             |
| -------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------- |
| `flags`                                | —                           | Flag store behind `setFlags` and `state().flags`                                                    |
| `setFlags`                             | `flags.set`                 | Custom implementation (e.g. set, then refetch the app's flag query)                                 |
| `overrides`                            | —                           | Registry behind `override` / `clearOverrides`                                                       |
| `clock`                                | `createClock()` (real time) | Clock behind `clock`                                                                                |
| `installClock`                         | `"lazy"`                    | Patch `Date`/`performance.now` on the first `set`/`advance`/`rate` (`"eager"`: now; `false`: never) |
| `events`                               | new bus                     | Bus behind `emit` (and the router's `req.sse()`)                                                    |
| `emit`, `latency`, `scenario`, `ready` | see below                   | Replace one standard member                                                                         |
| `scenarioParam`                        | `"scenario"`                | Query parameter the default `scenario(name)` sets before reloading                                  |
| `state`                                | —                           | Extra fields merged into `state()`                                                                  |
| `readyTimeoutMs`                       | `10000`                     | When the default `ready()` gives up and rejects                                                     |
| `extensions`                           | —                           | App-specific methods on the same object (standard members win a name clash)                         |
| `aliases`                              | `[]`                        | Extra global names for the same object (ditto-app keeps `__dittoSimulator`)                         |
| `target`                               | `window`                    | Object to install on                                                                                |

`state()` always includes `version`, `scenario`, `clock: { now, rate }`,
`latencyMs`, `flags`, `overrides` and `inFlight`. `installSimControl` returns
`{ api, clock, events, uninstall }`.

## Fetch router

`(method, path) -> handler(req, state) -> Response | stream`. A request no
route and no override handles **rejects** with `SimUnhandledRequestError`.
There is no fall-through to a real backend.

```ts
import {
  createRouter,
  installFetchRouter,
  sse,
} from "@heyditto/sim-runtime/router"

const router = createRouter({ state: world, overrides, events })
  .get("/api/invoices", (_req, state) => state.invoices) // JSON 200
  .get("/api/invoices/:id", (req, state) =>
    state.invoices.find((i) => i.id === req.params.id)
  )
  .post("/api/invoices", async (req, state) => {
    const invoice = {
      id: "inv_" + state.invoices.length,
      ...(await req.json()),
    }
    state.invoices.push(invoice)
    return new Response(JSON.stringify(invoice), { status: 201 })
  })
  .delete("/api/invoices/:id", () => undefined) // 204
  .get("/api/assistant/reply", () =>
    sse([
      { event: "token", data: "Hel" },
      { event: "token", data: "lo", delayMs: 40 },
    ])
  )
  .get("/api/live", (req) => req.sse(["invoice.paid"])) // streams __dittoSim.emit("invoice.paid", …)

const restore = installFetchRouter(router, {
  passthrough: (url) =>
    url.origin === location.origin && !url.pathname.startsWith("/api/"),
})
```

- Patterns: `/a/:param/b`, a trailing `/*` (captured as `params["*"]`), or a
  `RegExp` over the pathname (named groups become params). Method `"*"`
  matches any method. Routes match in registration order.
- Handler results: a `Response`; `undefined` (204); a `ReadableStream` or an
  async iterable of `{ event?, id?, data, delayMs? }` (SSE); anything else
  (JSON 200).
- `req`: `method`, `url`, `path`, `query`, `params`, `headers`, `signal`,
  `request`, `json()`, `text()`, `sse(events)`.
- Overrides are checked first, before route matching, and also answer paths no
  route handles.
- With `latency: true` (the default) every routed request waits the
  `?simLatency=` / `?simSlow=` delay and is logged on `window.__dittoSimRequests`.
- `router.routes()` lists routes and `router.unhandled()` lists misses, for
  coverage probes. `router.fetch` has `fetch`'s signature, for a seam that
  replaces an API client's `fetch` option (e.g. `openapi-fetch`'s
  `createClient({ fetch: router.fetch })`).

Prefer mocking at the app's own API seam (alias the API client module to one
built on `router.fetch`) over patching the global `fetch`. Keep the app's own
response schemas as the contract: fix the fixture, never loosen the schema.

## Overrides

```ts
overrides.set("/api/invoices", { status: 503, times: 1 }) // fail the next call once
overrides.set(/\/api\/invoices\/\w+$/, { status: 200, body: { … }, delayMs: 2000 })
overrides.match(path, method) // consumes one use; call once per request
```

The most recent override wins; setting a matcher again replaces it. `status`
defaults to 500. `createOverrideRegistry({ persistKey })` loads
`[{ matcher, override }]` from localStorage on first match, so a page can boot
with overrides in place.

## Flags

`createFlagStore({ storageKey, registry })`: every flag is on unless set off.
Overrides persist in sessionStorage so a reload keeps them. With `registry`,
setting a key that is not in the app's real flag registry throws.

## Latency and the request log

- `?simLatency=<ms>`: one simulated round trip for every request (max 10 s),
  kept in sessionStorage. `setSimulatorLatencyMs(ms)` sets it at runtime.
- `?simSlow=<substring>:<ms>[,…]`: extra delay for matching paths (a trailing
  `$` anchors to the end of the path). `setSimulatorSlowPaths(spec)`.
- `window.__dittoSimRequests`: `{ seq, path, method, start, end?, aborted? }`
  per request on the `performance.now()` clock. `simulatorInFlightRequests()`
  lists the unanswered ones. The log is complete by default; a long-lived page
  can opt in to a cap with `setSimulatorRequestLogLimit(n)`, which drops the
  oldest finished records. With a cap, read intervals by `seq`
  (`simulatorRequestCursor()` / `simulatorRequestsSince(seq)`) rather than by
  array index, and check `simulatorDroppedRequestCount()` before treating the
  log as a complete corpus.
- `?simWire=1` (plus `?simBytesPerSecond=`): opt-in benchmark transport that
  serializes bodies and models transfer time.

## Determinism: clock and RNG

```ts
import {
  installDeterminism,
  determinismFromURL,
} from "@heyditto/sim-runtime/determinism"

// First thing in the simulator entry (or a Playwright addInitScript):
installDeterminism({ seed: 118, clock: "2026-03-10T09:30:00-05:00", rate: 1 })
// or from ?simSeed=118&simClock=2026-03-10T14:30:00Z&simClockRate=0
installDeterminism(determinismFromURL())
```

- `createRng(seed)`: mulberry32. The same seed gives the same sequence of
  `next()`, `int()`, `pick()` and `uuid()` (RFC 4122 v4). `fork(label)` gives
  independent streams.
- `installSeededRandom(rng)` replaces `Math.random` and `crypto.randomUUID`
  (from separate forks, so a new UUID call never shifts `Math.random`).
- `createClock({ start, rate })`: virtual time runs at `rate` × real time from
  `start`. `set()` moves wall time only, so `performance.now` never runs
  backwards; `advance()` moves both. `install()` patches `Date` (no-argument
  constructor, `Date()`, `Date.now`) and `performance.now`.
- Timers (`setTimeout`, `requestAnimationFrame`) stay on real time. Time zone
  and locale come from the browser context (set them in the recorder).

## Third-party renders

When a flow leaves the app (a hosted checkout, a team-chat message, a pull
request, an email), the simulator serves a static, fictional-data render at
`/__ditto_sim/render/<kind>` and the recorder navigates to it like any page.
The templates live in `@heyditto/sim-renders`; this module builds the route
and serves whatever `RenderHandler` (`(kind, query) => html | undefined`) it
is given, so the runtime stays dependency-free.

```ts
import {
  renderMiddleware,
  renderResponse,
  renderRoute,
} from "@heyditto/sim-runtime/render"
import { handleRender } from "@heyditto/sim-renders"

renderRoute("stripe-checkout", { amount: "$1,280.00", state: "success" })
// "/__ditto_sim/render/stripe-checkout?amount=%241%2C280.00&state=success"

renderResponse(handleRender, request) // Response, or null for other paths
server.use(renderMiddleware(handleRender)) // connect-style (Express, Vite)
```

- In the query, a string, number or boolean is its own key; an array or
  object is JSON; `undefined` and `null` are left out.
- Responses carry `cache-control: no-store`, a
  `default-src 'none'` Content-Security-Policy and `x-ditto-sim-render`.
  An unknown kind is a 404; a handler that throws (bad parameters) is a 400.
- The Vite plugin's `renders` option mounts the middleware on the dev and
  preview servers in simulator mode only:
  `simRuntime({ seams, renders: handleRender })`.
- Next.js ignores `_`-prefixed app folders, so serve renders from the
  simulator's own `/__ditto_sim/*` handler (its proxy or control routes) with
  `renderResponse`.

See `packages/sim-renders/README.md` for the renders, their brand rules and
the pattern for generated simulators.

## Bundler seams

A seam map lists the modules to swap in simulator mode, and the `noop` seams
that keep the simulator out of every other build:

```json
{
  "seams": [
    {
      "find": "@/api/client",
      "replacement": ".ditto/simulator/runtime/client.ts"
    },
    {
      "find": "^@/lib/auth$",
      "replacement": ".ditto/simulator/auth.ts",
      "regex": true
    }
  ],
  "noop": [
    {
      "find": "@/simulator/install",
      "replacement": ".ditto/simulator/install.noop.ts"
    }
  ]
}
```

A bare array is the same as `{ "seams": [...] }`. Production builds must
resolve the simulator's entry point to a no-op module, so no mock, fixture or
route table is bundled into what users download.

### Vite

```ts
import { simRuntime } from "@heyditto/sim-runtime/vite"

export default defineConfig({
  plugins: [simRuntime({ seams: ".ditto/simulator/seams.json" })],
})
```

| Option    | Default                                           | Meaning                                                      |
| --------- | ------------------------------------------------- | ------------------------------------------------------------ |
| `seams`   | `[]`                                              | Array of `{ find, replacement }`, or a path to `seams.json`  |
| `noop`    | `[]`                                              | Extra seams for non-simulator builds                         |
| `enabled` | `VITE_SIMULATOR === "true"` or `--mode simulator` | Boolean, or `({ mode, command }) => boolean`                 |
| `root`    | Vite `root`, else `cwd`                           | Base for relative replacement paths                          |
| `renders` | —                                                 | `RenderHandler` served at `/__ditto_sim/render/*` (sim only) |

The plugin's aliases are placed ahead of the app's own, so they win over a
broad `@` alias. It also defines `import.meta.env.VITE_DITTO_SIM` (`"true"` or
`""`). To build the alias list yourself (ditto-app does, to keep its ordering
explicit), call `simulatorAliases(enabled, { seams, noop }, resolvePath)`.

### Next.js

```ts
// next.config.ts
import { withSimRuntime } from "@heyditto/sim-runtime/next"

export default withSimRuntime(
  { reactStrictMode: true },
  { seams: ".ditto/simulator/seams.json" }
)
```

| Option    | Default                            | Meaning                              |
| --------- | ---------------------------------- | ------------------------------------ |
| `seams`   | `[]`                               | Array, or a path to `seams.json`     |
| `noop`    | `[]`                               | Extra seams for non-simulator builds |
| `enabled` | `NEXT_PUBLIC_DITTO_SIM === "true"` | Whether this build is the simulator  |
| `root`    | `cwd`                              | Base for relative paths              |

It adds string seams to `turbopack.resolveAlias` (as `./`-relative paths) and
to webpack's `resolve.alias` (exact match, `find$`), keeps any `webpack`
function the config already has, and sets `env.NEXT_PUBLIC_DITTO_SIM`.
RegExp seams become webpack `NormalModuleReplacementPlugin`s; Turbopack cannot
express them, so use string `find` values for Turbopack builds.

## Tests

From the repository root: `bunx vitest run packages/sim-runtime`, and
`tsgo -p packages/sim-runtime` for types.
