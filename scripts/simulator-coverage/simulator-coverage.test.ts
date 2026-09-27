import { strict as assert } from "node:assert"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import { extractAppRequests, type ExtractResult } from "./extract"
import { type LayerDispatch, probeEndpoints } from "./probe"
import { buildReport, type CoverageAllowlist, emptyAllowlist } from "./report"

// A miniature app: the sanctioned fetch layer, a useDittoQuery-style wrapper,
// a URL-builder helper, API modules, and one component with naked requests.
const FIXTURE: Record<string, string> = {
  "src/lib/fetchDittoAPI.ts": `
    export async function fetchDittoAPI(url: string | ((userId: string) => string), schema: unknown, options: { method?: string } = {}) {
      return { url, schema, options }
    }
    export async function fetchDittoAPIOrThrow(url: string | ((userId: string) => string), schema: unknown, options: { method?: string } = {}) {
      return fetchDittoAPI(url, schema, options)
    }
  `,
  "src/lib/fetch.ts": `
    export async function fetchWithDittoHeaders(url: string | ((userId: string) => string), options: { method?: string } = {}) {
      return fetch(typeof url === "string" ? url : url("u"), options)
    }
  `,
  "src/lib/apiBase.ts": `
    export function getAPIBaseURL(): string {
      return localStorage.getItem("apiBase") ?? "https://api.example.test"
    }
  `,
  "src/lib/useDittoQuery.ts": `
    import { fetchDittoAPIOrThrow } from "./fetchDittoAPI"
    export function useDittoQuery(options: { queryKey: string; url: string | ((userId: string) => string) }) {
      const url = typeof options.url === "function" ? options.url("uid") : options.url
      return fetchDittoAPIOrThrow(url, null)
    }
  `,
  "src/api/things.ts": `
    import { fetchDittoAPI } from "../lib/fetchDittoAPI"
    import { fetchWithDittoHeaders } from "../lib/fetch"
    import { getAPIBaseURL } from "../lib/apiBase"
    const thingPath = (userId: string, thingId?: string) =>
      \`/api/v5/users/\${userId}/things\${thingId ? \`/\${encodeURIComponent(thingId)}\` : ""}\`
    export const listThings = () => fetchDittoAPI((userId) => thingPath(userId), null)
    export const deleteThing = (id: string) =>
      fetchDittoAPI((userId) => thingPath(userId, id), null, { method: "DELETE" })
    export const archiveThing = (id: string) =>
      fetchWithDittoHeaders(\`\${getAPIBaseURL()}/api/v5/things/\${id}/archive?force=1\`, { method: "POST" })
  `,
  "src/hooks/useWidgets.ts": `
    import { useDittoQuery } from "../lib/useDittoQuery"
    export const useWidgets = () => useDittoQuery({ queryKey: "widgets", url: "/api/v5/widgets" })
    export const useWidget = (id: string) =>
      useDittoQuery({ queryKey: "widget", url: (userId) => \`/api/v5/users/\${userId}/widgets/\${id}\` })
  `,
  "src/components/Naked.ts": `
    import { getAPIBaseURL } from "../lib/apiBase"
    export async function sneak(url: string) {
      await fetch(\`\${getAPIBaseURL()}/api/v5/sneaky\`)
      const socket = new WebSocket(url)
      return socket
    }
  `,
}

function writeFixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "simcov-"))
  for (const [rel, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), source)
  }
  return root
}

function extractFixture(files = FIXTURE): ExtractResult {
  const root = writeFixture(files)
  try {
    return extractAppRequests({
      rootDir: root,
      files: Object.keys(files).map((rel) => join(root, rel)),
      primitiveSinks: [
        {
          file: "src/lib/fetchDittoAPI.ts",
          name: "fetchDittoAPI",
          layer: "fetchDittoAPI",
          urlArg: 0,
          optionsArg: 2,
        },
        {
          file: "src/lib/fetchDittoAPI.ts",
          name: "fetchDittoAPIOrThrow",
          layer: "fetchDittoAPI",
          urlArg: 0,
          optionsArg: 2,
        },
        {
          file: "src/lib/fetch.ts",
          name: "fetchWithDittoHeaders",
          layer: "fetchWithDittoHeaders",
          urlArg: 0,
          optionsArg: 1,
        },
      ],
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const key = (e: { method: string; path: string }) => `${e.method} ${e.path}`

test("extracts endpoints through builders, wrappers and base URLs", () => {
  const result = extractFixture()
  const endpoints = result.endpoints.map(key).sort()
  assert.deepEqual(endpoints, [
    "DELETE /api/v5/users/:userId/things/:thingId",
    "GET /api/v5/sneaky",
    "GET /api/v5/users/:userId/things",
    "GET /api/v5/users/:userId/widgets/:id",
    "GET /api/v5/widgets",
    "POST /api/v5/things/:id/archive",
  ])
  // useDittoQuery was discovered as a wrapper, not hard-coded.
  assert.deepEqual(result.stats.wrappers, [
    "src/lib/useDittoQuery.ts:useDittoQuery",
  ])
  // Query strings are kept for the probe but dropped from the route.
  const archive = result.endpoints.find(
    (e) => e.path === "/api/v5/things/:id/archive"
  )
  assert.deepEqual(archive?.variants, ["/api/v5/things/sim-id/archive?force=1"])
  // The user id placeholder resolves to the simulator user.
  const things = result.endpoints.find(
    (e) => key(e) === "GET /api/v5/users/:userId/things"
  )
  assert.deepEqual(things?.variants, ["/api/v5/users/sim-user-001/things"])
  assert.equal(result.unresolved.length, 0)
})

test("flags naked requests outside the sanctioned fetch layer", () => {
  const result = extractFixture()
  assert.deepEqual(
    result.naked.map((n) => `${n.kind} ${n.file} ${n.path ?? n.target}`),
    [
      "fetch src/components/Naked.ts /api/v5/sneaky",
      "WebSocket src/components/Naked.ts url",
    ]
  )
  // fetch() inside src/lib/fetch.ts is the sanctioned layer itself.
  assert.ok(!result.naked.some((n) => n.file === "src/lib/fetch.ts"))
})

test("flags programmatic form posts, not other submit() methods", () => {
  const result = extractFixture({
    ...FIXTURE,
    "src/api/checkout.ts": `
      export function checkout(action: string) {
        const form = document.createElement("form")
        form.method = "POST"
        form.action = action
        document.body.appendChild(form)
        form.submit()
      }
      export function resubmit(el: HTMLFormElement) {
        el.requestSubmit()
      }
      export function notAForm(job: { submit(): void }) {
        job.submit()
      }
    `,
  })
  assert.deepEqual(
    result.naked
      .filter((n) => n.file === "src/api/checkout.ts")
      .map((n) => `${n.kind} ${n.target}`),
    ["formSubmit form", "formSubmit el"]
  )
})

/** A simulator that answers `handled` paths and lets everything else escape. */
const simulator =
  (handled: string[]): LayerDispatch =>
  async (path) => {
    if (handled.some((prefix) => path.startsWith(prefix))) return { ok: true }
    return fetch(`https://api.example.test${path}`)
  }

const allowNaked: CoverageAllowlist = {
  ...emptyAllowlist(),
  naked: [
    {
      file: "src/components/Naked.ts",
      kind: "WebSocket",
      target: "url",
      reason: "fixture socket that the simulator stubs elsewhere",
    },
  ],
}

async function verdict(handled: string[], allowlist: CoverageAllowlist) {
  const extract = extractFixture()
  const dispatch = simulator(handled)
  const probe = await probeEndpoints(extract.endpoints, {
    fetchDittoAPI: dispatch,
    fetchWithDittoHeaders: dispatch,
  })
  return buildReport(extract, probe, allowlist)
}

const EVERYTHING = [
  "/api/v5/users/sim-user-001/things",
  "/api/v5/users/sim-user-001/widgets/",
  "/api/v5/widgets",
  "/api/v5/things/",
]

test("negative control: a missing handler and a naked fetch fail the check", async () => {
  // Broken fixture: the widget detail route has no handler.
  const report = await verdict(
    EVERYTHING.filter((p) => !p.includes("/widgets/")),
    allowNaked
  )
  assert.equal(report.ok, false)
  assert.deepEqual(report.missing.map(key), [
    "GET /api/v5/sneaky",
    "GET /api/v5/users/:userId/widgets/:id",
  ])
  // The naked fetch is reported as naked AND as an unbacked endpoint.
  assert.deepEqual(
    report.nakedMissing.map((n) => n.kind),
    ["fetch"]
  )
  assert.equal(report.counts.endpoints, 6)
  assert.equal(report.counts.backed, 4)
})

test("passes once every endpoint is backed or allowlisted with a reason", async () => {
  const allowlist: CoverageAllowlist = {
    ...allowNaked,
    endpoints: [
      {
        method: "GET",
        path: "/api/v5/sneaky",
        reason: "fixture: the component is unreachable in the demo",
      },
    ],
    naked: [
      ...allowNaked.naked,
      {
        file: "src/components/Naked.ts",
        kind: "fetch",
        target: "`${getAPIBaseURL()}/api/v5/sneaky`",
        reason: "fixture: the component is unreachable in the demo",
      },
    ],
  }
  const report = await verdict(EVERYTHING, allowlist)
  assert.deepEqual(report.missing, [])
  assert.equal(report.ok, true, JSON.stringify(report.counts))
  assert.equal(report.counts.backed, 5)
  assert.equal(report.counts.allowlisted, 1)
})

test("allowlist entries need a reason and must not go stale", async () => {
  const report = await verdict(EVERYTHING, {
    ...allowNaked,
    endpoints: [
      { method: "GET", path: "/api/v5/widgets", reason: "already backed" },
      { method: "GET", path: "/api/v5/sneaky", reason: "" },
    ],
  })
  assert.equal(report.ok, false)
  assert.deepEqual(report.invalid, [
    "endpoint GET /api/v5/sneaky: missing reason",
  ])
  assert.deepEqual(report.stale, [
    "endpoint GET /api/v5/widgets is backed or no longer requested",
  ])
})

test("an empty inventory never passes", () => {
  const report = buildReport(
    {
      endpoints: [],
      naked: [],
      unresolved: [],
      stats: { files: 0, sinkCalls: 0, wrappers: [] },
    },
    [],
    emptyAllowlist()
  )
  assert.equal(report.ok, false)
})
